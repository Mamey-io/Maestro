/**
 * Status command - Check orchestrator status
 */

import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { findRepoRoot } from '../utils';

const PID_FILE = '.maestro/dashboard.pid';
const DEFAULT_PORT = 3000;

export async function checkStatus(): Promise<void> {
  const repoRoot = findRepoRoot();
  const pidFile = path.join(repoRoot, PID_FILE);

  console.log('📊 Maestro Orchestrator Status\n');

  // Check PID file
  let pid: number | null = null;
  if (fs.existsSync(pidFile)) {
    try {
      pid = parseInt(fs.readFileSync(pidFile, 'utf-8').trim(), 10);
      if (isNaN(pid)) {
        pid = null;
      }
    } catch {
      // Ignore
    }
  }

  // Check if dashboard is responding
  const dashboardRunning = await checkDashboardHealth(DEFAULT_PORT);

  if (dashboardRunning) {
    console.log('✅ Status: ENABLED');
    console.log(`📊 Dashboard: http://localhost:${DEFAULT_PORT}`);
    if (pid) {
      console.log(`🆔 PID: ${pid}`);
    }
    console.log('\n💡 To disable: maestro disable');
  } else {
    console.log('❌ Status: DISABLED');
    console.log('📊 Dashboard: Not running');
    console.log('\n💡 To enable: maestro enable');
  }

  // Check MCP server
  const mcpRunning = await checkMcpHealth(3001);
  if (mcpRunning) {
    console.log(`\n🔌 MCP Server: Running on port 3001`);
  } else {
    console.log(`\n🔌 MCP Server: Not running`);
  }
}

async function checkDashboardHealth(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: 'localhost',
        port,
        path: '/api/health',
        method: 'GET',
        timeout: 1000,
      },
      (res) => {
        resolve(res.statusCode === 200 || res.statusCode === 404); // 404 is OK, means server is up
      }
    );

    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });

    req.end();
  });
}

async function checkMcpHealth(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: 'localhost',
        port,
        path: '/mcp/health',
        method: 'GET',
        timeout: 1000,
      },
      (res) => {
        resolve(res.statusCode === 200 || res.statusCode === 404);
      }
    );

    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });

    req.end();
  });
}
