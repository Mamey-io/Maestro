/**
 * MCP (Model Context Protocol) Server
 * 
 * Exposes orchestrator state and operations via MCP protocol
 */

import * as http from 'http';
import express, { Request, Response } from 'express';
import { DashboardServer } from './DashboardServer';
import { ActivityTracker } from '../services/ActivityTracker';

export interface McpResource {
  uri: string;
  name: string;
  description: string;
  mimeType?: string;
}

export interface McpTool {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
  };
}

export class McpServer {
  private app: express.Application;
  private server: http.Server;
  private port: number;
  private dashboardServer: DashboardServer;
  private activityTracker: ActivityTracker;

  constructor(port: number = 3001, dashboardServer: DashboardServer) {
    this.port = port;
    this.dashboardServer = dashboardServer;
    this.activityTracker = (dashboardServer as any).activityTracker;
    this.app = express();
    this.server = http.createServer(this.app);
    
    this.setupRoutes();
  }

  private setupRoutes(): void {
    this.app.use(express.json());
    
    // MCP Protocol endpoints
    this.app.get('/mcp/resources', (req, res) => {
      const resources: McpResource[] = [
        {
          uri: 'orchestrator://workflows/active',
          name: 'Active Workflows',
          description: 'List of currently running workflows',
          mimeType: 'application/json',
        },
        {
          uri: 'orchestrator://workflows/:name/status',
          name: 'Workflow Status',
          description: 'Current status of a specific workflow',
          mimeType: 'application/json',
        },
        {
          uri: 'orchestrator://workflows/:name/activity',
          name: 'Workflow Activity',
          description: 'Real-time activity feed for a workflow',
          mimeType: 'application/json',
        },
        {
          uri: 'orchestrator://workflows/:name/steps',
          name: 'Workflow Steps',
          description: 'List of steps in a workflow',
          mimeType: 'application/json',
        },
      ];
      res.json({ resources });
    });

    // Get active workflows
    this.app.get('/mcp/resources/orchestrator://workflows/active', async (req, res) => {
      try {
        const metrics = await (this.dashboardServer as any).getMetrics();
        const active = metrics.workflows.filter((w: any) => w.status === 'running');
        res.json({
          contents: active.map((w: any) => ({
            uri: `orchestrator://workflows/${encodeURIComponent(w.workflowName)}/status`,
            mimeType: 'application/json',
            text: JSON.stringify(w, null, 2),
          })),
        });
      } catch (error) {
        res.status(500).json({ error: String(error) });
      }
    });

    // Get workflow status
    this.app.get('/mcp/resources/orchestrator://workflows/:name/status', async (req, res) => {
      try {
        const workflowName = decodeURIComponent(req.params.name);
        const metrics = await (this.dashboardServer as any).getMetrics();
        const workflow = metrics.workflows.find((w: any) => w.workflowName === workflowName);
        
        if (!workflow) {
          res.status(404).json({ error: 'Workflow not found' });
          return;
        }

        res.json({
          contents: [{
            uri: `orchestrator://workflows/${encodeURIComponent(workflowName)}/status`,
            mimeType: 'application/json',
            text: JSON.stringify(workflow, null, 2),
          }],
        });
      } catch (error) {
        res.status(500).json({ error: String(error) });
      }
    });

    // Get workflow activity
    this.app.get('/mcp/resources/orchestrator://workflows/:name/activity', async (req, res) => {
      try {
        const workflowName = decodeURIComponent(req.params.name);
        const current = this.activityTracker.getCurrentActivity(workflowName);
        const recent = this.activityTracker.getRecentActivities(workflowName, 50);
        
        res.json({
          contents: [{
            uri: `orchestrator://workflows/${encodeURIComponent(workflowName)}/activity`,
            mimeType: 'application/json',
            text: JSON.stringify({ current, recent }, null, 2),
          }],
        });
      } catch (error) {
        res.status(500).json({ error: String(error) });
      }
    });

    // MCP Tools
    this.app.get('/mcp/tools', (req, res) => {
      const tools: McpTool[] = [
        {
          name: 'get_workflow_status',
          description: 'Get the current status of a workflow',
          inputSchema: {
            type: 'object',
            properties: {
              workflowName: {
                type: 'string',
                description: 'Name of the workflow',
              },
            },
            required: ['workflowName'],
          },
        },
        {
          name: 'get_workflow_activity',
          description: 'Get the current activity for a workflow',
          inputSchema: {
            type: 'object',
            properties: {
              workflowName: {
                type: 'string',
                description: 'Name of the workflow',
              },
            },
            required: ['workflowName'],
          },
        },
        {
          name: 'list_active_workflows',
          description: 'List all currently active workflows',
          inputSchema: {
            type: 'object',
            properties: {},
          },
        },
      ];
      res.json({ tools });
    });

    // Execute MCP tool
    this.app.post('/mcp/tools/:toolName', async (req, res) => {
      const toolName = req.params.toolName;
      const args = req.body.arguments || {};

      try {
        let result: any;

        switch (toolName) {
          case 'get_workflow_status':
            const metrics = await (this.dashboardServer as any).getMetrics();
            const workflow = metrics.workflows.find((w: any) => w.workflowName === args.workflowName);
            result = workflow || { error: 'Workflow not found' };
            break;

          case 'get_workflow_activity':
            const current = this.activityTracker.getCurrentActivity(args.workflowName);
            const recent = this.activityTracker.getRecentActivities(args.workflowName, 20);
            result = { current, recent };
            break;

          case 'list_active_workflows':
            const allMetrics = await (this.dashboardServer as any).getMetrics();
            result = {
              workflows: allMetrics.workflows.filter((w: any) => w.status === 'running'),
            };
            break;

          default:
            res.status(404).json({ error: `Tool "${toolName}" not found` });
            return;
        }

        res.json({
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
        });
      } catch (error) {
        res.status(500).json({
          error: String(error),
          content: [
            {
              type: 'text',
              text: `Error: ${error}`,
            },
          ],
        });
      }
    });

    // Health check
    this.app.get('/health', (req, res) => {
      res.json({ status: 'ok', service: 'mcp-server' });
    });
  }

  async start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.listen(this.port, () => {
        console.log(`🔌 MCP Server started on http://localhost:${this.port}`);
        console.log(`   Resources: http://localhost:${this.port}/mcp/resources`);
        console.log(`   Tools: http://localhost:${this.port}/mcp/tools`);
        resolve();
      });

      this.server.on('error', (error: any) => {
        if (error.code === 'EADDRINUSE') {
          console.error(`❌ Port ${this.port} is already in use. Try a different port with --port`);
          reject(error);
        } else {
          reject(error);
        }
      });
    });
  }

  async stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => {
        console.log('🔌 MCP Server stopped');
        resolve();
      });
    });
  }
}
