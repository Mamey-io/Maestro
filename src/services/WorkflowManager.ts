/**
 * Workflow Manager Service
 * 
 * Manages workflow execution from the dashboard
 */

import { spawn, ChildProcess } from 'child_process';
import * as path from 'path';
import { findRepoRoot } from '../cli/utils';
import { RunOptions } from '../cli/commands/run';

export interface WorkflowExecution {
  id: string;
  workflowName: string;
  process: ChildProcess;
  startTime: Date;
  options: RunOptions;
}

export class WorkflowManager {
  private executions: Map<string, WorkflowExecution> = new Map();
  private mcpServerProcess: ChildProcess | null = null;
  private mcpServerPort: number = 3001;

  /**
   * List available workflows
   */
  async listWorkflows(): Promise<Array<{ name: string; description?: string; steps: number }>> {
    try {
      const { ConfigLoader } = await import('../config/ConfigLoader');
      const loader = new ConfigLoader();
      const config = loader.loadConfig();
      
      return Object.entries(config.flows).map(([name, flow]) => ({
        name,
        description: flow.description,
        steps: flow.steps.length,
      }));
    } catch (error) {
      console.error('Error listing workflows:', error);
      return [];
    }
  }

  /**
   * Start a workflow execution
   */
  async startWorkflow(options: RunOptions): Promise<string> {
    const executionId = `exec-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const repoRoot = findRepoRoot();
    
    // Build command
    const args = [
      'run',
      '--flow', options.flow,
      '--runner', options.runner || 'cursor',
    ];
    
    if (options.verbose) args.push('--verbose');
    if (options.model) args.push('--model', options.model);
    if (options.maxConcurrency) args.push('--max-concurrency', String(options.maxConcurrency));
    if (options.enableCache !== undefined) args.push(options.enableCache ? '--enable-cache' : '--no-enable-cache');
    if (options.enableRetry !== undefined) args.push(options.enableRetry ? '--enable-retry' : '--no-enable-retry');
    
    const scriptPath = path.join(repoRoot, '.maestro', 'dist', 'cli', 'index.js');
    
    const childProcess = spawn('node', [scriptPath, ...args], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    // Store execution
    const execution: WorkflowExecution = {
      id: executionId,
      workflowName: options.flow,
      process: childProcess,
      startTime: new Date(),
      options,
    };
    
    this.executions.set(executionId, execution);

    // Handle process exit
    childProcess.on('exit', (code: number | null) => {
      console.log(`Workflow ${executionId} exited with code ${code}`);
      this.executions.delete(executionId);
    });

    // Log output (optional, can be sent to dashboard)
    childProcess.stdout?.on('data', (data: Buffer) => {
      // Could send to dashboard via WebSocket
    });

    childProcess.stderr?.on('data', (data: Buffer) => {
      // Could send to dashboard via WebSocket
    });

    return executionId;
  }

  /**
   * Stop a workflow execution
   */
  async stopWorkflow(executionId: string): Promise<boolean> {
    const execution = this.executions.get(executionId);
    if (!execution) {
      return false;
    }

    try {
      execution.process.kill('SIGTERM');
      this.executions.delete(executionId);
      return true;
    } catch (error) {
      console.error('Error stopping workflow:', error);
      return false;
    }
  }

  /**
   * Get all active executions
   */
  getActiveExecutions(): Array<{ id: string; workflowName: string; startTime: Date }> {
    return Array.from(this.executions.values()).map(exec => ({
      id: exec.id,
      workflowName: exec.workflowName,
      startTime: exec.startTime,
    }));
  }

  /**
   * Start MCP server
   */
  async startMcpServer(port: number = 3001): Promise<boolean> {
    if (this.mcpServerProcess) {
      return false; // Already running
    }

    const repoRoot = findRepoRoot();
    const scriptPath = path.join(repoRoot, '.maestro', 'dist', 'cli', 'index.js');
    
    this.mcpServerProcess = spawn('node', [scriptPath, 'mcp', '--port', String(port)], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    this.mcpServerPort = port;

    this.mcpServerProcess.on('exit', () => {
      this.mcpServerProcess = null;
    });

    return true;
  }

  /**
   * Stop MCP server
   */
  async stopMcpServer(): Promise<boolean> {
    if (!this.mcpServerProcess) {
      return false;
    }

    try {
      this.mcpServerProcess.kill('SIGTERM');
      this.mcpServerProcess = null;
      return true;
    } catch (error) {
      console.error('Error stopping MCP server:', error);
      return false;
    }
  }

  /**
   * Get MCP server status
   */
  getMcpServerStatus(): { running: boolean; port?: number } {
    return {
      running: this.mcpServerProcess !== null,
      port: this.mcpServerProcess ? this.mcpServerPort : undefined,
    };
  }
}
