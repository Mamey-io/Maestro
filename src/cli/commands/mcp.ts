/**
 * MCP Server Command
 */

import { McpServer } from '../../server/McpServer';
import { getDashboardServer } from './dashboard';

let mcpServerInstance: McpServer | null = null;

export async function startMcpServer(port: number = 3001): Promise<void> {
  const dashboardServer = getDashboardServer();
  
  if (!dashboardServer) {
    console.error('❌ Dashboard server must be running. Start it with: npm run dev dashboard');
    process.exit(1);
  }

  mcpServerInstance = new McpServer(port, dashboardServer);
  
  try {
    await mcpServerInstance.start();
    
    // Keep process alive
    process.on('SIGINT', async () => {
      console.log('\n⚠️  SIGINT received. Stopping MCP server...');
      if (mcpServerInstance) {
        await mcpServerInstance.stop();
      }
      process.exit(0);
    });

    process.on('SIGTERM', async () => {
      console.log('\n⚠️  SIGTERM received. Stopping MCP server...');
      if (mcpServerInstance) {
        await mcpServerInstance.stop();
      }
      process.exit(0);
    });

    // Keep process alive
    await new Promise(() => {});
  } catch (error: any) {
    if (error.code === 'EADDRINUSE') {
      console.error(`❌ Port ${port} is already in use. Try a different port with --port`);
    } else {
      console.error('❌ Failed to start MCP server:', error);
    }
    process.exit(1);
  }
}

export async function stopMcpServer(): Promise<void> {
  if (mcpServerInstance) {
    await mcpServerInstance.stop();
    mcpServerInstance = null;
  }
}
