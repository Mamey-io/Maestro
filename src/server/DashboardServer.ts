/**
 * Real-time Monitoring Dashboard Server
 * 
 * Provides web server and WebSocket for real-time workflow monitoring.
 */

import express, { Request, Response } from 'express';
import * as http from 'http';
import * as path from 'path';
import * as fs from 'fs';
import { WebSocketServer, WebSocket } from 'ws';
import { ExecutionResult } from '../workflow/EnhancedWorkflowExecutor';
import { WorkflowDefinition } from '../domain/WorkflowDefinition';
import { ReportingService } from '../services/ReportingService';
import { StateManager, MemoryStateStorage } from '../services/StateManager';
import { ActivityTracker } from '../services/ActivityTracker';
import { WorkflowManager } from '../services/WorkflowManager';
import { WorkflowCreator } from '../services/WorkflowCreator';

export interface DashboardMetrics {
  workflowName: string;
  startTime: Date;
  endTime?: Date;
  duration: number;
  totalSteps: number;
  completedSteps: number;
  failedSteps: number;
  successRate: number;
  currentStep?: string;
  currentActivity?: string; // What cursor-agent is currently doing
  status: 'running' | 'completed' | 'failed' | 'paused';
  cacheHits: number;
  cacheMisses: number;
  retryAttempts: number;
}

export interface DashboardMessage {
  type: 'metrics' | 'workflow-start' | 'workflow-end' | 'step-update' | 'activity-update' | 'error' | 'checkpoint';
  data: any;
  timestamp: Date;
}

/**
 * Dashboard Server
 */
export class DashboardServer {
  private app: express.Application;
  private server: http.Server;
  private wss: WebSocketServer;
  private port: number;
  private clients: Set<WebSocket> = new Set();
  private activeWorkflows: Map<string, DashboardMetrics> = new Map();
  private stepStates: Map<string, Map<string, 'running' | 'completed' | 'failed'>> = new Map(); // Track step states per workflow
  private reportingService: ReportingService;
  private stateManager: StateManager;
  private activityTracker: ActivityTracker;
  private workflowManager: WorkflowManager;
  private workflowCreator: WorkflowCreator;
  private maxWorkflows: number = 100; // Maximum workflows to keep in memory
  private maxWorkflowAge: number = 30 * 60 * 1000; // 30 minutes
  private cleanupInterval?: NodeJS.Timeout;
  private updateInterval?: NodeJS.Timeout; // For real-time duration updates

  constructor(port: number = 3000, repositoryRoot: string = process.cwd()) {
    this.port = port;
    this.app = express();
    this.server = http.createServer(this.app);
    this.wss = new WebSocketServer({ server: this.server });
    this.reportingService = new ReportingService(repositoryRoot);
    
    const stateStorage = new MemoryStateStorage(repositoryRoot);
    this.stateManager = new StateManager(stateStorage);
    this.activityTracker = new ActivityTracker();
    this.workflowManager = new WorkflowManager();
    this.workflowCreator = new WorkflowCreator();

    this.setupRoutes();
    this.setupApiRoutes();
    this.setupWebSocket();
    this.startCleanup();
    this.startRealTimeUpdates();
  }

  /**
   * Start periodic cleanup
   */
  private startCleanup(): void {
    // Cleanup every 5 minutes
    this.cleanupInterval = setInterval(() => {
      this.cleanupOldWorkflows();
      this.cleanupDisconnectedClients();
    }, 5 * 60 * 1000);
  }

  /**
   * Start real-time updates for running workflows
   */
  private startRealTimeUpdates(): void {
    // Update duration and metrics every second for running workflows
    this.updateInterval = setInterval(() => {
      const now = Date.now();
      for (const [name, metrics] of this.activeWorkflows.entries()) {
        if (metrics.status === 'running') {
          // Update duration in real-time
          const oldDuration = metrics.duration;
          metrics.duration = now - metrics.startTime.getTime();
          
          // Only broadcast if duration changed significantly (every second)
          if (Math.abs(metrics.duration - oldDuration) >= 1000) {
            this.broadcast({
              type: 'metrics',
              data: { workflow: name, metrics },
              timestamp: new Date(),
            });
          }
        }
      }
    }, 1000); // Update every second
  }

  /**
   * Cleanup old workflows
   */
  private cleanupOldWorkflows(): void {
    const now = Date.now();
    const toRemove: string[] = [];

    for (const [name, metrics] of this.activeWorkflows.entries()) {
      // Remove completed/failed workflows older than max age
      if ((metrics.status === 'completed' || metrics.status === 'failed') && metrics.endTime) {
        const age = now - metrics.endTime.getTime();
        if (age > this.maxWorkflowAge) {
          toRemove.push(name);
        }
      }
    }

    // Remove oldest workflows if over limit
    if (this.activeWorkflows.size > this.maxWorkflows) {
      const sorted = Array.from(this.activeWorkflows.entries())
        .sort((a, b) => {
          const aTime = a[1].endTime?.getTime() || a[1].startTime.getTime();
          const bTime = b[1].endTime?.getTime() || b[1].startTime.getTime();
          return aTime - bTime;
        });
      
      const toRemoveCount = this.activeWorkflows.size - this.maxWorkflows;
      for (let i = 0; i < toRemoveCount; i++) {
        toRemove.push(sorted[i][0]);
      }
    }

    for (const name of toRemove) {
      this.activeWorkflows.delete(name);
      this.stepStates.delete(name); // Also cleanup step states
    }

    if (toRemove.length > 0) {
      console.log(`🧹 Dashboard: Cleaned up ${toRemove.length} old workflow(s)`);
    }
  }

  /**
   * Cleanup disconnected WebSocket clients
   */
  private cleanupDisconnectedClients(): void {
    const toRemove: WebSocket[] = [];
    
    for (const client of this.clients) {
      if (client.readyState !== WebSocket.OPEN) {
        toRemove.push(client);
      }
    }

    for (const client of toRemove) {
      this.clients.delete(client);
      try {
        client.terminate();
      } catch (error) {
        // Ignore errors
      }
    }

    if (toRemove.length > 0) {
      console.log(`🧹 Dashboard: Cleaned up ${toRemove.length} disconnected client(s)`);
    }
  }

  /**
   * Setup Express routes
   */
  private setupRoutes(): void {
    // Serve static dashboard files
    const dashboardDir = path.join(__dirname, '..', '..', 'dashboard');
    if (fs.existsSync(dashboardDir)) {
      this.app.use(express.static(dashboardDir));
    }

    // Enable JSON body parsing
    this.app.use(express.json());
  }

  private setupApiRoutes(): void {
    // API routes
    this.app.get('/api/metrics', async (req: Request, res: Response) => {
      const workflows = Array.from(this.activeWorkflows.values());
      res.json({ workflows });
    });

    // Get current activity for a workflow
    this.app.get('/api/workflows/:name/activity', (req: Request, res: Response) => {
      const workflowName = decodeURIComponent(req.params.name);
      const current = this.activityTracker.getCurrentActivity(workflowName);
      const recent = this.activityTracker.getRecentActivities(workflowName, 20);
      res.json({ current, recent });
    });

    // Get all metrics (for MCP server)
    this.app.get('/api/metrics/all', async (req: Request, res: Response) => {
      const workflows = Array.from(this.activeWorkflows.values());
      res.json({ workflows });
    });

    // Workflow management endpoints
    this.app.get('/api/workflows/available', async (req: Request, res: Response) => {
      try {
        const workflows = await this.workflowManager.listWorkflows();
        res.json({ workflows });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    this.app.post('/api/workflows/start', async (req: Request, res: Response) => {
      try {
        const options = req.body;
        const executionId = await this.workflowManager.startWorkflow(options);
        res.json({ success: true, executionId });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    this.app.post('/api/workflows/:executionId/stop', async (req: Request, res: Response) => {
      try {
        const { executionId } = req.params;
        const stopped = await this.workflowManager.stopWorkflow(executionId);
        res.json({ success: stopped });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    this.app.get('/api/workflows/executions', (req: Request, res: Response) => {
      const executions = this.workflowManager.getActiveExecutions();
      res.json({ executions });
    });

    // MCP server management endpoints
    this.app.get('/api/mcp/status', (req: Request, res: Response) => {
      const status = this.workflowManager.getMcpServerStatus();
      res.json(status);
    });

    this.app.post('/api/mcp/start', async (req: Request, res: Response) => {
      try {
        const port = req.body.port || 3001;
        const started = await this.workflowManager.startMcpServer(port);
        res.json({ success: started, port });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    this.app.post('/api/mcp/stop', async (req: Request, res: Response) => {
      try {
        const stopped = await this.workflowManager.stopMcpServer();
        res.json({ success: stopped });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    // Workflow creation endpoints
    this.app.get('/api/workflows/roles', async (req: Request, res: Response) => {
      try {
        const roles = await this.workflowCreator.getAvailableRoles();
        res.json({ roles });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    this.app.post('/api/workflows/create', async (req: Request, res: Response) => {
      try {
        const result = await this.workflowCreator.createWorkflow(req.body);
        res.json(result);
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    this.app.put('/api/workflows/:name', async (req: Request, res: Response) => {
      try {
        const { name } = req.params;
        const result = await this.workflowCreator.updateWorkflow(name, req.body);
        res.json(result);
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    this.app.delete('/api/workflows/:name', async (req: Request, res: Response) => {
      try {
        const { name } = req.params;
        const result = await this.workflowCreator.deleteWorkflow(name);
        res.json(result);
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    // Health check endpoint
    this.app.get('/api/health', (req: Request, res: Response) => {
      res.json({ status: 'ok', timestamp: new Date().toISOString() });
    });

    // API endpoint to register workflow events from external processes
    this.app.post('/api/workflows/:name/start', async (req: Request, res: Response) => {
      const workflowName = req.params.name;
      const { totalSteps } = req.body;
      // Create a minimal workflow definition for dashboard
      const workflow: WorkflowDefinition = {
        name: workflowName,
        steps: Array(totalSteps || 0).fill(null).map((_, i) => ({
          name: `step-${i}`,
          agent: 'Architect',
          description: `Step ${i + 1}`,
        })),
      };
      this.recordWorkflowStart(workflow);
      res.json({ success: true });
    });

    this.app.post('/api/workflows/:name/step', async (req: Request, res: Response) => {
      const workflowName = req.params.name;
      const { stepName, status } = req.body;
      const dashboardStatus = status === 'completed' ? 'completed' :
        status === 'failed' ? 'failed' : 'running';
      this.recordStepUpdate(workflowName, stepName, dashboardStatus);
      res.json({ success: true });
    });

    this.app.post('/api/workflows/:name/end', async (req: Request, res: Response) => {
      const workflowName = req.params.name;
      const { success, completedTasks, failedTasks, duration } = req.body;
      const result: ExecutionResult = {
        success: success || false,
        completedTasks: completedTasks || [],
        failedTasks: failedTasks || [],
        nestedWorkflows: new Map(),
      };
      this.recordWorkflowEnd(workflowName, result, duration || 0);
      res.json({ success: true });
    });

    this.app.get('/api/workflows/:name', async (req: Request, res: Response) => {
      const workflowName = req.params.name;
      const metrics = this.activeWorkflows.get(workflowName);
      if (metrics) {
        res.json(metrics);
      } else {
        res.status(404).json({ error: 'Workflow not found' });
      }
    });

    this.app.get('/api/checkpoints', async (req: Request, res: Response) => {
      try {
        const checkpoints = await this.stateManager.list();
        res.json({ checkpoints });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    this.app.get('/api/reports', async (req: Request, res: Response) => {
      try {
        const reportsDir = path.join(process.cwd(), '.maestro', 'reports');
        const files = fs.existsSync(reportsDir)
          ? fs.readdirSync(reportsDir).filter(f => f.endsWith('.md') || f.endsWith('.json') || f.endsWith('.html'))
          : [];
        res.json({ reports: files });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    // Root route - serve dashboard
    this.app.get('/', (req: Request, res: Response) => {
      res.send(this.getDashboardHTML());
    });
  }

  /**
   * Setup WebSocket
   */
  private setupWebSocket(): void {
    this.wss.on('connection', (ws: WebSocket) => {
      this.clients.add(ws);
      console.log(`📊 Dashboard client connected (${this.clients.size} total)`);

      // Send current state
      this.broadcast({
        type: 'metrics',
        data: { workflows: Array.from(this.activeWorkflows.values()) },
        timestamp: new Date(),
      });

      ws.on('close', () => {
        this.clients.delete(ws);
        console.log(`📊 Dashboard client disconnected (${this.clients.size} total)`);
      });

      ws.on('error', (error) => {
        console.error('WebSocket error:', error);
      });
    });
  }

  /**
   * Broadcast message to all clients
   */
  private broadcast(message: DashboardMessage): void {
    const data = JSON.stringify(message);
    this.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    });
  }

  /**
   * Record workflow start
   */
  recordWorkflowStart(workflow: WorkflowDefinition): void {
    const metrics: DashboardMetrics = {
      workflowName: workflow.name,
      startTime: new Date(),
      duration: 0,
      totalSteps: workflow.steps.length,
      completedSteps: 0,
      failedSteps: 0,
      successRate: 0,
      status: 'running',
      cacheHits: 0,
      cacheMisses: 0,
      retryAttempts: 0,
    };

    this.activeWorkflows.set(workflow.name, metrics);
    // Initialize step states tracking for this workflow
    this.stepStates.set(workflow.name, new Map());

    this.broadcast({
      type: 'workflow-start',
      data: { workflow: workflow.name, metrics },
      timestamp: new Date(),
    });
  }

  /**
   * Record workflow end
   */
  recordWorkflowEnd(workflowName: string, result: ExecutionResult, duration: number): void {
    const metrics = this.activeWorkflows.get(workflowName);
    if (!metrics) {
      return;
    }

    metrics.endTime = new Date();
    metrics.duration = duration;
    
    // Use the actual counts from the execution result (source of truth)
    // This ensures accuracy even if step updates were missed or duplicated
    metrics.completedSteps = result.completedTasks.length;
    metrics.failedSteps = result.failedTasks.length;
    
    const totalProcessed = metrics.completedSteps + metrics.failedSteps;
    metrics.successRate = totalProcessed === 0 ? 0 :
      (metrics.completedSteps / totalProcessed) * 100;
    metrics.status = result.success ? 'completed' : 'failed';

    this.broadcast({
      type: 'workflow-end',
      data: { workflow: workflowName, metrics, result },
      timestamp: new Date(),
    });

    // Keep in active workflows for 5 minutes, then remove
    setTimeout(() => {
      this.activeWorkflows.delete(workflowName);
      this.stepStates.delete(workflowName); // Cleanup step states
    }, 5 * 60 * 1000);
  }

  /**
   * Record step update
   */
  recordStepUpdate(workflowName: string, stepName: string, status: 'running' | 'completed' | 'failed'): void {
    const metrics = this.activeWorkflows.get(workflowName);
    if (!metrics) {
      console.log(`⚠️  Dashboard: Workflow "${workflowName}" not found for step update "${stepName}"`);
      return;
    }

    // Get step states for this workflow
    const workflowStepStates = this.stepStates.get(workflowName);
    if (!workflowStepStates) {
      // Initialize if not exists (shouldn't happen, but be safe)
      this.stepStates.set(workflowName, new Map());
      return;
    }

    // Get previous state of this step
    const previousState = workflowStepStates.get(stepName);

    // Update current step
    metrics.currentStep = stepName;
    
    // Only count transitions from non-final states to final states
    // This prevents double-counting when the same step is reported multiple times
    if (status === 'completed' && previousState !== 'completed') {
      // Only increment if this step wasn't already completed
      if (previousState === 'failed') {
        // If it was previously failed, decrement failed count
        metrics.failedSteps = Math.max(0, metrics.failedSteps - 1);
      }
      metrics.completedSteps++;
      workflowStepStates.set(stepName, 'completed');
    } else if (status === 'failed' && previousState !== 'failed') {
      // Only increment if this step wasn't already failed
      if (previousState === 'completed') {
        // If it was previously completed, decrement completed count
        metrics.completedSteps = Math.max(0, metrics.completedSteps - 1);
      }
      metrics.failedSteps++;
      workflowStepStates.set(stepName, 'failed');
    } else if (status === 'running' && !previousState) {
      // Track that this step started running (first time only)
      workflowStepStates.set(stepName, 'running');
    }

    // Recalculate duration (real-time)
    metrics.duration = Date.now() - metrics.startTime.getTime();

    // Recalculate success rate (real-time)
    const totalProcessed = metrics.completedSteps + metrics.failedSteps;
    if (totalProcessed > 0) {
      metrics.successRate = (metrics.completedSteps / totalProcessed) * 100;
    } else {
      metrics.successRate = 0;
    }

    // Update current activity from activity tracker
    const currentActivity = this.activityTracker.getCurrentActivity(workflowName);
    if (currentActivity) {
      metrics.currentActivity = currentActivity.details;
    }

    console.log(`📊 Dashboard: Step update - ${workflowName} / ${stepName} / ${status} (${metrics.completedSteps + metrics.failedSteps}/${metrics.totalSteps})`);

    this.broadcast({
      type: 'step-update',
      data: { workflow: workflowName, step: stepName, status, metrics },
      timestamp: new Date(),
    });
  }

  /**
   * Update current activity
   */
  updateActivity(workflowName: string, stepName: string, activity: string, type: 'file_read' | 'file_write' | 'file_edit' | 'command' | 'thinking' | 'analysis' | 'completion' = 'analysis'): void {
    this.activityTracker.recordActivity(workflowName, stepName, type, activity);
    
    // Update metrics with current activity
    const metrics = this.activeWorkflows.get(workflowName);
    if (metrics) {
      metrics.currentActivity = activity;
      this.broadcast({
        type: 'activity-update' as const,
        data: { workflow: workflowName, activity, type },
        timestamp: new Date(),
      });
    }
  }

  /**
   * Update metrics
   */
  updateMetrics(workflowName: string, updates: Partial<DashboardMetrics>): void {
    const metrics = this.activeWorkflows.get(workflowName);
    if (!metrics) {
      return;
    }

    Object.assign(metrics, updates);

    this.broadcast({
      type: 'metrics',
      data: { workflow: workflowName, metrics },
      timestamp: new Date(),
    });
  }

  /**
   * Start server
   */
  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.on('error', (error: any) => {
        reject(error);
      });

      this.server.listen(this.port, () => {
        console.log(`\n📊 Dashboard server running at http://localhost:${this.port}`);
        console.log(`   WebSocket: ws://localhost:${this.port}`);
        console.log(`   API: http://localhost:${this.port}/api/metrics\n`);
        resolve();
      });
    });
  }

  /**
   * Stop server
   */
  stop(): Promise<void> {
    return new Promise((resolve) => {
      // Stop cleanup interval
      if (this.cleanupInterval) {
        clearInterval(this.cleanupInterval);
        this.cleanupInterval = undefined;
      }

      // Stop real-time updates
      if (this.updateInterval) {
        clearInterval(this.updateInterval);
        this.updateInterval = undefined;
      }

      // Close all WebSocket connections
      for (const client of this.clients) {
        try {
          client.terminate();
        } catch (error) {
          // Ignore errors
        }
      }
      this.clients.clear();

      // Clear workflows and step states
      this.activeWorkflows.clear();
      this.stepStates.clear();

      this.wss.close(() => {
        this.server.close(() => {
          console.log('📊 Dashboard server stopped');
          resolve();
        });
      });
    });
  }

  /**
   * Get dashboard HTML
   */
  private getDashboardHTML(): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Maestro Dashboard</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
      background: #0a0e27;
      color: #e0e0e0;
      padding: 20px;
    }
    .header {
      text-align: center;
      margin-bottom: 30px;
      padding: 20px;
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      border-radius: 10px;
    }
    .header h1 { color: white; margin-bottom: 10px; }
    .status { display: inline-block; padding: 5px 15px; background: rgba(255,255,255,0.2); border-radius: 20px; }
    .controls {
      background: #1a1f3a;
      border-radius: 10px;
      padding: 20px;
      margin-bottom: 30px;
      border: 1px solid #2a2f4a;
    }
    .controls h2 {
      margin-bottom: 15px;
      color: #667eea;
      font-size: 18px;
    }
    .control-group {
      display: flex;
      gap: 10px;
      align-items: center;
      margin-bottom: 15px;
      flex-wrap: wrap;
    }
    .control-group label {
      min-width: 120px;
      color: #aaa;
    }
    .control-group select, .control-group input {
      flex: 1;
      padding: 8px 12px;
      background: #0a0e27;
      border: 1px solid #2a2f4a;
      border-radius: 5px;
      color: #e0e0e0;
      min-width: 200px;
    }
    .btn {
      padding: 8px 16px;
      border: none;
      border-radius: 5px;
      cursor: pointer;
      font-weight: 500;
      transition: all 0.2s;
    }
    .btn-primary {
      background: #667eea;
      color: white;
    }
    .btn-primary:hover {
      background: #5568d3;
    }
    .btn-danger {
      background: #e53e3e;
      color: white;
    }
    .btn-danger:hover {
      background: #c53030;
    }
    .btn-success {
      background: #38a169;
      color: white;
    }
    .btn-success:hover {
      background: #2f855a;
    }
    .btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .status-badge {
      display: inline-block;
      padding: 4px 12px;
      border-radius: 12px;
      font-size: 12px;
      font-weight: 500;
    }
    .status-running { background: #667eea; color: white; }
    .status-stopped { background: #718096; color: white; }
    .modal {
      display: none;
      position: fixed;
      z-index: 1000;
      left: 0;
      top: 0;
      width: 100%;
      height: 100%;
      background-color: rgba(0,0,0,0.7);
    }
    .modal-content {
      background: #1a1f3a;
      margin: 5% auto;
      padding: 30px;
      border: 1px solid #2a2f4a;
      border-radius: 10px;
      width: 90%;
      max-width: 800px;
      max-height: 80vh;
      overflow-y: auto;
    }
    .modal-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 20px;
    }
    .modal-header h2 {
      color: #667eea;
      margin: 0;
    }
    .close {
      color: #aaa;
      font-size: 28px;
      font-weight: bold;
      cursor: pointer;
    }
    .close:hover {
      color: #fff;
    }
    .form-group {
      margin-bottom: 15px;
    }
    .form-group label {
      display: block;
      margin-bottom: 5px;
      color: #aaa;
      font-size: 14px;
    }
    .form-group input, .form-group textarea, .form-group select {
      width: 100%;
      padding: 8px 12px;
      background: #0a0e27;
      border: 1px solid #2a2f4a;
      border-radius: 5px;
      color: #e0e0e0;
      font-size: 14px;
    }
    .form-group textarea {
      min-height: 60px;
      resize: vertical;
    }
    .step-item {
      background: #0f1422;
      padding: 15px;
      border-radius: 5px;
      margin-bottom: 10px;
      border: 1px solid #2a2f4a;
    }
    .step-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 10px;
    }
    .step-number {
      font-weight: bold;
      color: #667eea;
    }
    .step-actions {
      display: flex;
      gap: 5px;
    }
    .btn-small {
      padding: 4px 8px;
      font-size: 12px;
    }
    .workflows {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(400px, 1fr));
      gap: 20px;
    }
    .workflow-card {
      background: #1a1f3a;
      border-radius: 10px;
      padding: 20px;
      border: 1px solid #2a2f4a;
    }
    .workflow-card h2 { color: #667eea; margin-bottom: 15px; }
    .metrics {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 10px;
      margin-top: 15px;
    }
    .metric {
      background: #0f1422;
      padding: 10px;
      border-radius: 5px;
    }
    .metric-label { font-size: 12px; color: #888; }
    .metric-value { font-size: 20px; font-weight: bold; color: #667eea; margin-top: 5px; }
    .status-badge {
      display: inline-block;
      padding: 5px 10px;
      border-radius: 5px;
      font-size: 12px;
      font-weight: bold;
      margin-top: 10px;
    }
    .status-running { background: #4CAF50; color: white; }
    .status-completed { background: #2196F3; color: white; }
    .status-failed { background: #f44336; color: white; }
    .status-paused { background: #ff9800; color: white; }
    .progress-bar {
      width: 100%;
      height: 8px;
      background: #0f1422;
      border-radius: 4px;
      overflow: hidden;
      margin-top: 10px;
    }
    .progress-fill {
      height: 100%;
      background: linear-gradient(90deg, #667eea, #764ba2);
      transition: width 0.3s;
    }
    .no-workflows {
      text-align: center;
      padding: 40px;
      color: #888;
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>🎼 Maestro Dashboard</h1>
    <div class="status" id="connectionStatus">Connecting...</div>
  </div>
  
    <div class="controls">
      <h2>Workflow Management</h2>
      <div class="control-group">
        <label>Workflow:</label>
        <select id="workflow-select">
          <option value="">Select a workflow...</option>
        </select>
        <button class="btn btn-primary" id="start-workflow-btn" onclick="startWorkflow()">Start Workflow</button>
        <button class="btn btn-danger" id="stop-workflow-btn" onclick="stopWorkflow()" disabled>Stop Workflow</button>
        <button class="btn btn-success" id="create-workflow-btn" onclick="showCreateWorkflowModal()">Create Workflow</button>
      </div>
      <div class="control-group">
        <label>Runner:</label>
        <select id="runner-select">
          <option value="cursor">Cursor CLI</option>
          <option value="dummy">Dummy</option>
        </select>
        <label style="margin-left: 20px; min-width: auto;">
          <input type="checkbox" id="verbose-checkbox"> Verbose Mode
        </label>
      </div>
      <div class="control-group">
        <label>Model:</label>
        <select id="model-select">
          <option value="">Default (claude-3-5-sonnet-20241022)</option>
          <option value="claude-3-5-sonnet-20241022">Claude 3.5 Sonnet</option>
          <option value="claude-3-opus-20240229">Claude 3 Opus</option>
          <option value="claude-3-sonnet-20240229">Claude 3 Sonnet</option>
          <option value="claude-3-haiku-20240307">Claude 3 Haiku</option>
          <option value="claude-3-5-haiku-20241022">Claude 3.5 Haiku</option>
        </select>
      </div>
      <div id="active-executions" style="margin-top: 15px; padding-top: 15px; border-top: 1px solid #2a2f4a;">
        <div style="font-size: 12px; color: #888;">Active Executions: <span id="execution-count">0</span></div>
      </div>
    </div>

  <div class="controls">
    <h2>MCP Server</h2>
    <div class="control-group">
      <label>Status:</label>
      <span id="mcp-status" class="status-badge status-stopped">Stopped</span>
      <button class="btn btn-success" id="start-mcp-btn" onclick="startMcpServer()">Start MCP Server</button>
      <button class="btn btn-danger" id="stop-mcp-btn" onclick="stopMcpServer()" disabled>Stop MCP Server</button>
      <span id="mcp-port" style="color: #888; margin-left: 10px;"></span>
    </div>
  </div>
  
  <div class="workflows" id="workflows">
    <div class="no-workflows">No active workflows</div>
  </div>

  <!-- Create Workflow Modal -->
  <div id="create-workflow-modal" class="modal">
    <div class="modal-content">
      <div class="modal-header">
        <h2>Create New Workflow</h2>
        <span class="close" onclick="closeCreateWorkflowModal()">&times;</span>
      </div>
      <form id="create-workflow-form">
        <div class="form-group">
          <label>Workflow Name *</label>
          <input type="text" id="workflow-name-input" required placeholder="e.g., my-workflow">
        </div>
        <div class="form-group">
          <label>Description</label>
          <textarea id="workflow-description-input" placeholder="Describe what this workflow does..."></textarea>
        </div>
        <div class="form-group">
          <label>Steps</label>
          <div id="workflow-steps-container"></div>
          <button type="button" class="btn btn-primary btn-small" onclick="addWorkflowStep()">+ Add Step</button>
        </div>
        <div style="display: flex; gap: 10px; margin-top: 20px;">
          <button type="submit" class="btn btn-primary">Create Workflow</button>
          <button type="button" class="btn btn-danger" onclick="closeCreateWorkflowModal()">Cancel</button>
        </div>
      </form>
    </div>
  </div>

  <script>
    // Load available workflows
    async function loadWorkflows() {
      try {
        const response = await fetch('/api/workflows/available');
        const data = await response.json();
        const select = document.getElementById('workflow-select');
        if (select && data.workflows) {
          select.innerHTML = '<option value="">Select a workflow...</option>';
          data.workflows.forEach(w => {
            const option = document.createElement('option');
            option.value = w.name;
            option.textContent = \`\${w.name} (\${w.steps} steps)\`;
            select.appendChild(option);
          });
        }
      } catch (error) {
        console.error('Failed to load workflows:', error);
      }
    }

    // Load MCP server status
    async function loadMcpStatus() {
      try {
        const response = await fetch('/api/mcp/status');
        const data = await response.json();
        const statusBadge = document.getElementById('mcp-status');
        const startBtn = document.getElementById('start-mcp-btn');
        const stopBtn = document.getElementById('stop-mcp-btn');
        const portSpan = document.getElementById('mcp-port');
        
        if (statusBadge) {
          if (data.running) {
            statusBadge.textContent = 'Running';
            statusBadge.className = 'status-badge status-running';
            if (startBtn) startBtn.disabled = true;
            if (stopBtn) stopBtn.disabled = false;
            if (portSpan) portSpan.textContent = \`Port: \${data.port}\`;
          } else {
            statusBadge.textContent = 'Stopped';
            statusBadge.className = 'status-badge status-stopped';
            if (startBtn) startBtn.disabled = false;
            if (stopBtn) stopBtn.disabled = true;
            if (portSpan) portSpan.textContent = '';
          }
        }
      } catch (error) {
        console.error('Failed to load MCP status:', error);
      }
    }

    // Load active executions
    async function loadExecutions() {
      try {
        const response = await fetch('/api/workflows/executions');
        const data = await response.json();
        const countSpan = document.getElementById('execution-count');
        if (countSpan) {
          countSpan.textContent = data.executions ? data.executions.length : 0;
        }
      } catch (error) {
        console.error('Failed to load executions:', error);
      }
    }

    // Load available roles
    let availableRoles = [];
    async function loadRoles() {
      try {
        const response = await fetch('/api/workflows/roles');
        const data = await response.json();
        availableRoles = data.roles || [];
      } catch (error) {
        console.error('Failed to load roles:', error);
      }
    }

    // Start workflow
    window.startWorkflow = async function() {
      const select = document.getElementById('workflow-select');
      const runnerSelect = document.getElementById('runner-select');
      const modelSelect = document.getElementById('model-select');
      const verboseCheckbox = document.getElementById('verbose-checkbox');
      
      if (!select || select.value === '') {
        alert('Please select a workflow');
        return;
      }

      const options = {
        flow: select.value,
        runner: runnerSelect ? runnerSelect.value : 'cursor',
        model: modelSelect && modelSelect.value ? modelSelect.value : undefined,
        verbose: verboseCheckbox ? verboseCheckbox.checked : false,
      };

      try {
        const response = await fetch('/api/workflows/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(options),
        });
        const data = await response.json();
        if (data.success) {
          alert(\`Workflow started! Execution ID: \${data.executionId}\`);
          loadExecutions();
        } else {
          alert('Failed to start workflow: ' + (data.error || 'Unknown error'));
        }
      } catch (error) {
        alert('Error starting workflow: ' + error);
      }
    };

    // Stop workflow
    window.stopWorkflow = async function() {
      const executions = await fetch('/api/workflows/executions').then(r => r.json());
      if (!executions.executions || executions.executions.length === 0) {
        alert('No active workflows to stop');
        return;
      }

      // For now, stop the first one (could be enhanced to show a list)
      const executionId = executions.executions[0].id;
      try {
        const response = await fetch(\`/api/workflows/\${executionId}/stop\`, {
          method: 'POST',
        });
        const data = await response.json();
        if (data.success) {
          alert('Workflow stopped');
          loadExecutions();
        } else {
          alert('Failed to stop workflow');
        }
      } catch (error) {
        alert('Error stopping workflow: ' + error);
      }
    };

    // Start MCP server
    window.startMcpServer = async function() {
      try {
        const response = await fetch('/api/mcp/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ port: 3001 }),
        });
        const data = await response.json();
        if (data.success) {
          alert(\`MCP Server started on port \${data.port}\`);
          setTimeout(loadMcpStatus, 1000); // Refresh status after a second
        } else {
          alert('Failed to start MCP server: ' + (data.error || 'Unknown error'));
        }
      } catch (error) {
        alert('Error starting MCP server: ' + error);
      }
    };

    // Stop MCP server
    window.stopMcpServer = async function() {
      try {
        const response = await fetch('/api/mcp/stop', {
          method: 'POST',
        });
        const data = await response.json();
        if (data.success) {
          alert('MCP Server stopped');
          loadMcpStatus();
        } else {
          alert('Failed to stop MCP server');
        }
      } catch (error) {
        alert('Error stopping MCP server: ' + error);
      }
    };

    // Workflow creation functions
    let stepCounter = 0;
    window.addWorkflowStep = function() {
      stepCounter++;
      const container = document.getElementById('workflow-steps-container');
      if (!container) return;

      const stepDiv = document.createElement('div');
      stepDiv.className = 'step-item';
      stepDiv.id = \`step-\${stepCounter}\`;
      
      const stepSelect = availableRoles.map(r => 
        \`<option value="\${r.name}">\${r.name} - \${r.description}</option>\`
      ).join('');

      stepDiv.innerHTML = \`
        <div class="step-header">
          <span class="step-number">Step \${stepCounter}</span>
          <div class="step-actions">
            <button type="button" class="btn btn-danger btn-small" onclick="removeWorkflowStep(\${stepCounter})">Remove</button>
          </div>
        </div>
        <div class="form-group">
          <label>Step Name *</label>
          <input type="text" name="step-name-\${stepCounter}" required placeholder="e.g., analyze_code">
        </div>
        <div class="form-group">
          <label>Agent Role *</label>
          <select name="step-agent-\${stepCounter}" required>
            <option value="">Select an agent...</option>
            \${stepSelect}
          </select>
        </div>
        <div class="form-group">
          <label>Description *</label>
          <textarea name="step-description-\${stepCounter}" required placeholder="What does this step do?"></textarea>
        </div>
        <div class="form-group">
          <label>Depends On (comma-separated step names)</label>
          <input type="text" name="step-depends-\${stepCounter}" placeholder="step1, step2">
        </div>
      \`;
      
      container.appendChild(stepDiv);
    };

    window.removeWorkflowStep = function(stepId) {
      const stepDiv = document.getElementById(\`step-\${stepId}\`);
      if (stepDiv) {
        stepDiv.remove();
      }
    };

    window.showCreateWorkflowModal = function() {
      const modal = document.getElementById('create-workflow-modal');
      if (modal) {
        modal.style.display = 'block';
        stepCounter = 0;
        document.getElementById('workflow-steps-container').innerHTML = '';
        document.getElementById('create-workflow-form').reset();
        // Add first step by default
        addWorkflowStep();
      }
    };

    window.closeCreateWorkflowModal = function() {
      const modal = document.getElementById('create-workflow-modal');
      if (modal) {
        modal.style.display = 'none';
      }
    };

    // Handle workflow creation form submission
    document.getElementById('create-workflow-form').addEventListener('submit', async function(e) {
      e.preventDefault();
      
      const name = document.getElementById('workflow-name-input').value.trim();
      const description = document.getElementById('workflow-description-input').value.trim();
      
      // Collect steps
      const steps = [];
      const stepItems = document.querySelectorAll('.step-item');
      stepItems.forEach((item) => {
        // Extract step ID from the item's ID (e.g., "step-1" -> 1)
        const stepIdMatch = item.id.match(/step-(\d+)/);
        if (!stepIdMatch) return;
        const stepId = stepIdMatch[1];
        
        const stepName = item.querySelector(\`[name="step-name-\${stepId}"]\`)?.value?.trim();
        const stepAgent = item.querySelector(\`[name="step-agent-\${stepId}"]\`)?.value;
        const stepDescription = item.querySelector(\`[name="step-description-\${stepId}"]\`)?.value?.trim();
        const stepDepends = item.querySelector(\`[name="step-depends-\${stepId}"]\`)?.value?.trim();
        
        if (stepName && stepAgent && stepDescription) {
          steps.push({
            name: stepName,
            agent: stepAgent,
            description: stepDescription,
            dependsOn: stepDepends ? stepDepends.split(',').map(d => d.trim()).filter(d => d) : [],
          });
        }
      });

      if (steps.length === 0) {
        alert('Please add at least one step');
        return;
      }

      try {
        const response = await fetch('/api/workflows/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            description: description || undefined,
            steps,
          }),
        });
        
        const data = await response.json();
        if (data.success) {
          alert(\`Workflow "\${name}" created successfully!\`);
          closeCreateWorkflowModal();
          loadWorkflows(); // Refresh workflow list
        } else {
          alert('Failed to create workflow: ' + (data.error || 'Unknown error'));
        }
      } catch (error) {
        alert('Error creating workflow: ' + error);
      }
    });

    // Close modal when clicking outside
    window.onclick = function(event) {
      const modal = document.getElementById('create-workflow-modal');
      if (event.target === modal) {
        closeCreateWorkflowModal();
      }
    };

    // Initial load
    loadRoles();
    loadWorkflows();
    loadMcpStatus();
    loadExecutions();
    setInterval(loadMcpStatus, 5000); // Refresh MCP status every 5 seconds
    setInterval(loadExecutions, 5000); // Refresh executions every 5 seconds

    const ws = new WebSocket(\`ws://\${window.location.host}\`);
    const workflowsDiv = document.getElementById('workflows');
    const statusDiv = document.getElementById('connectionStatus');
    const workflows = new Map();

    ws.onopen = () => {
      statusDiv.textContent = 'Connected';
      statusDiv.style.background = 'rgba(76, 175, 80, 0.3)';
    };

    ws.onclose = () => {
      statusDiv.textContent = 'Disconnected';
      statusDiv.style.background = 'rgba(244, 67, 54, 0.3)';
    };

    ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        console.log('📊 Dashboard: Received message', message.type);
        handleMessage(message);
      } catch (error) {
        console.error('📊 Dashboard: Error parsing message', error);
      }
    };

    function handleMessage(message) {
      console.log('📊 Dashboard: Handling message', message.type, message.data);
      if (message.type === 'metrics' || message.type === 'workflow-start' || message.type === 'step-update' || message.type === 'workflow-end' || message.type === 'activity-update') {
        const data = message.data;
        if (data.workflow) {
          // For step-update and metrics, use the metrics from the message
          const metrics = (message.type === 'step-update' || message.type === 'metrics') ? data.metrics : (data.metrics || data);
          
          // Handle activity updates
          if (message.type === 'activity-update') {
            const workflow = workflows.get(data.workflow);
            if (workflow) {
              workflow.currentActivity = data.activity;
              updateWorkflow(data.workflow, workflow);
              // Refresh activity history when activity updates
              updateActivityHistory(data.workflow);
            }
          } else {
            console.log('📊 Dashboard: Updating workflow', data.workflow, 'with metrics', metrics);
            updateWorkflow(data.workflow, metrics);
            // Refresh activity history on step updates
            if (message.type === 'step-update') {
              updateActivityHistory(data.workflow);
            }
          }
        } else if (data.workflows) {
          data.workflows.forEach(w => updateWorkflow(w.workflowName, w));
        }
      }
    }

    function updateWorkflow(name, metrics) {
      console.log('📊 Dashboard: updateWorkflow called', name, 'duration:', metrics.duration, 'successRate:', metrics.successRate, 'currentStep:', metrics.currentStep);
      workflows.set(name, metrics);
      renderWorkflows();
      // Update activity history
      updateActivityHistory(name);
    }

    async function updateActivityHistory(workflowName) {
      try {
        const response = await fetch(\`/api/workflows/\${encodeURIComponent(workflowName)}/activity\`);
        const data = await response.json();
        const historyDiv = document.getElementById(\`activity-history-\${workflowName}\`);
        if (historyDiv && data.recent) {
          const activities = data.recent.slice(-10).reverse(); // Show last 10, most recent first
          if (activities.length === 0) {
            historyDiv.innerHTML = '<div style="padding: 2px 0; color: #999;">No activity yet</div>';
          } else {
            historyDiv.innerHTML = activities.map(a => \`
              <div style="padding: 2px 0; border-left: 2px solid #667eea; padding-left: 8px; margin-bottom: 4px;">
                <span style="color: #888; font-size: 9px;">\${new Date(a.timestamp).toLocaleTimeString()}</span>
                <div style="margin-top: 2px;">\${a.details.substring(0, 100)}\${a.details.length > 100 ? '...' : ''}</div>
              </div>
            \`).join('');
          }
        }
      } catch (error) {
        console.error('Failed to fetch activity history:', error);
      }
    }

    function renderWorkflows() {
      if (workflows.size === 0) {
        workflowsDiv.innerHTML = '<div class="no-workflows">No active workflows</div>';
        return;
      }

      workflowsDiv.innerHTML = '';
      workflows.forEach((metrics, name) => {
        const card = document.createElement('div');
        card.className = 'workflow-card';
        
        const progress = metrics.totalSteps > 0 
          ? ((metrics.completedSteps + metrics.failedSteps) / metrics.totalSteps * 100).toFixed(1)
          : 0;

        card.innerHTML = \`
          <h2>\${name}</h2>
          <div class="status-badge status-\${metrics.status}">\${metrics.status.toUpperCase()}</div>
          <div class="progress-bar">
            <div class="progress-fill" style="width: \${progress}%"></div>
          </div>
          <div class="metrics">
            <div class="metric">
              <div class="metric-label">Steps</div>
              <div class="metric-value">\${metrics.completedSteps + metrics.failedSteps} / \${metrics.totalSteps}</div>
            </div>
            <div class="metric">
              <div class="metric-label">Success Rate</div>
              <div class="metric-value">\${metrics.successRate.toFixed(1)}%</div>
            </div>
            <div class="metric">
              <div class="metric-label">Duration</div>
              <div class="metric-value">\${formatDuration(metrics.duration)}</div>
            </div>
            <div class="metric">
              <div class="metric-label">Current Step</div>
              <div class="metric-value" style="font-size: 14px; word-break: break-word;">\${metrics.currentStep || 'N/A'}</div>
            </div>
            <div class="metric" style="grid-column: 1 / -1;">
              <div class="metric-label">Current Activity</div>
              <div class="metric-value" style="font-size: 12px; word-break: break-word; color: #888; min-height: 20px;">
                \${metrics.currentActivity || 'Processing...'}
              </div>
            </div>
            <div class="metric" style="grid-column: 1 / -1; margin-top: 10px;">
              <div class="metric-label" style="font-size: 11px; color: #666;">Activity History</div>
              <div id="activity-history-\${name}" style="font-size: 10px; color: #999; max-height: 100px; overflow-y: auto;">
                <div style="padding: 2px 0;">Loading...</div>
              </div>
            </div>
            <div class="metric" style="grid-column: 1 / -1;">
              <div class="metric-label">Step Progress</div>
              <div class="metric-value" style="font-size: 12px;">
                Completed: \${metrics.completedSteps} | Failed: \${metrics.failedSteps} | Total: \${metrics.totalSteps}
              </div>
            </div>
          </div>
        \`;
        workflowsDiv.appendChild(card);
      });
    }

    function formatDuration(ms) {
      if (ms < 1000) return ms + 'ms';
      if (ms < 60000) return (ms / 1000).toFixed(1) + 's';
      return (ms / 60000).toFixed(1) + 'm';
    }
  </script>
</body>
</html>`;
  }
}
