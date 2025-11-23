/**
 * Disable command - Stop the orchestrator dashboard
 */

import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { findRepoRoot } from '../utils';

const PID_FILE = '.maestro/dashboard.pid';

export async function disableOrchestrator(): Promise<void> {
  const repoRoot = findRepoRoot();
  const pidFile = path.join(repoRoot, PID_FILE);

  console.log('🛑 Disabling Maestro Orchestrator...');

  // Check if PID file exists
  if (!fs.existsSync(pidFile)) {
    console.log('ℹ️  Dashboard is not running (no PID file found)');
    
    // Try to find and kill by port
    const port = 3000;
    try {
      await killByPort(port);
      console.log(`✅ Stopped process on port ${port}`);
    } catch (error) {
      console.log('ℹ️  No dashboard process found');
    }
    return;
  }

  try {
    const pid = parseInt(fs.readFileSync(pidFile, 'utf-8').trim(), 10);
    
    if (isNaN(pid)) {
      console.error('❌ Invalid PID file');
      fs.unlinkSync(pidFile);
      return;
    }

    // Check if process exists
    try {
      process.kill(pid, 0); // Signal 0 checks if process exists
      process.kill(pid, 'SIGTERM');
      console.log(`✅ Stopped dashboard (PID: ${pid})`);
      
      // Wait a bit, then force kill if still running
      setTimeout(() => {
        try {
          process.kill(pid, 0);
          process.kill(pid, 'SIGKILL');
          console.log(`⚠️  Force killed dashboard (PID: ${pid})`);
        } catch {
          // Process already dead
        }
      }, 2000);
    } catch (error: any) {
      if (error.code === 'ESRCH') {
        console.log('ℹ️  Process not found (may have already stopped)');
      } else {
        throw error;
      }
    } finally {
      // Clean up PID file
      if (fs.existsSync(pidFile)) {
        fs.unlinkSync(pidFile);
      }
    }
  } catch (error: any) {
    console.error('❌ Failed to disable orchestrator:', error.message);
    
    // Try to kill by port as fallback
    try {
      await killByPort(3000);
      console.log('✅ Stopped dashboard by port');
    } catch {
      // Ignore
    }
  }
}

async function killByPort(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    // Try to connect to see if port is in use
    const testReq = http.request(
      { host: 'localhost', port, method: 'HEAD', timeout: 1000 },
      () => {
        // Port is in use - try to find PID using lsof (macOS/Linux) or netstat (Windows)
        const { exec } = require('child_process');
        const platform = process.platform;
        
        let command: string;
        if (platform === 'win32') {
          command = `netstat -ano | findstr :${port}`;
        } else {
          command = `lsof -ti:${port}`;
        }
        
        exec(command, (error: any, stdout: string) => {
          if (error || !stdout.trim()) {
            reject(new Error('Port in use but cannot determine PID'));
            return;
          }
          
          const pids = stdout.trim().split('\n').map(line => {
            if (platform === 'win32') {
              const parts = line.trim().split(/\s+/);
              return parts[parts.length - 1];
            }
            return line.trim();
          }).filter(pid => pid && !isNaN(parseInt(pid, 10)));
          
          if (pids.length === 0) {
            reject(new Error('No valid PID found'));
            return;
          }
          
          // Kill all processes on this port
          pids.forEach(pid => {
            try {
              if (platform === 'win32') {
                exec(`taskkill /PID ${pid} /F`);
              } else {
                process.kill(parseInt(pid, 10), 'SIGTERM');
              }
            } catch (e) {
              // Ignore errors
            }
          });
          
          resolve();
        });
      }
    );
    
    testReq.on('error', () => {
      // Port not in use
      reject(new Error('Port not in use'));
    });
    
    testReq.on('timeout', () => {
      testReq.destroy();
      reject(new Error('Timeout checking port'));
    });
    
    testReq.end();
  });
}
