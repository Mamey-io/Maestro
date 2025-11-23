/**
 * Dashboard Command
 * 
 * Start/stop the real-time monitoring dashboard server.
 */

import { DashboardServer } from '../../server/DashboardServer';
import { findRepoRoot } from '../utils';
import * as fs from 'fs';
import * as path from 'path';

const PID_FILE = '.maestro/dashboard.pid';

let dashboardServer: DashboardServer | null = null;

export interface DashboardOptions {
  port?: number;
  start?: boolean;
  stop?: boolean;
}

export async function startDashboard(options: DashboardOptions): Promise<void> {
  try {
    const repoRoot = findRepoRoot();
    const port = options.port || 3000;

    if (dashboardServer) {
      console.log('⚠️  Dashboard server is already running in this process');
      return;
    }

    dashboardServer = new DashboardServer(port, repoRoot);
    
    // Save PID file
    const pidFile = path.join(repoRoot, PID_FILE);
    const pidDir = path.dirname(pidFile);
    if (!fs.existsSync(pidDir)) {
      fs.mkdirSync(pidDir, { recursive: true });
    }
    fs.writeFileSync(pidFile, String(process.pid), 'utf-8');
    
    // Clean up PID file on exit
    const cleanup = () => {
      if (fs.existsSync(pidFile)) {
        try {
          fs.unlinkSync(pidFile);
        } catch {
          // Ignore errors during cleanup
        }
      }
    };
    process.on('SIGINT', cleanup);
    process.on('SIGTERM', cleanup);
    process.on('exit', cleanup);
    
    await dashboardServer.start();

    console.log('\n💡 Press Ctrl+C to stop the dashboard server\n');

    // Handle graceful shutdown
    process.on('SIGINT', async () => {
      await stopDashboard();
      process.exit(0);
    });

    process.on('SIGTERM', async () => {
      await stopDashboard();
      process.exit(0);
    });

    // Keep process alive
    await new Promise(() => {}); // Never resolves, keeps process running

  } catch (error: any) {
    const port = options.port || 3000;
    if (error.code === 'EADDRINUSE') {
      console.error(`❌ Port ${port} is already in use.`);
      console.error(`   Try using a different port: npm run dev dashboard -- --port 3001`);
      console.error(`   Or stop the existing server on port ${port}`);
    } else {
      console.error('❌ Failed to start dashboard:', error.message);
    }
    process.exit(1);
  }
}

export async function stopDashboard(): Promise<void> {
  if (dashboardServer) {
    await dashboardServer.stop();
    dashboardServer = null;
  }
}

export function getDashboardServer(): DashboardServer | null {
  return dashboardServer;
}
