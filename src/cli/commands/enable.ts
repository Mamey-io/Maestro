/**
 * Enable command - Start the orchestrator dashboard
 */

import { startDashboard } from './dashboard';

export async function enableOrchestrator(options: { port?: number }): Promise<void> {
  const port = options.port || 3000;

  console.log('🚀 Enabling Maestro Orchestrator...');
  console.log(`📊 Dashboard will be available at http://localhost:${port}`);

  try {
    await startDashboard({ port });
  } catch (error: any) {
    if (error.code === 'EADDRINUSE') {
      console.error(`❌ Port ${port} is already in use. The dashboard may already be running.`);
      console.log(`💡 Try: maestro status`);
      console.log(`💡 Or stop it with: maestro disable`);
      process.exit(1);
    } else {
      console.error('❌ Failed to enable orchestrator:', error.message);
      process.exit(1);
    }
  }
}
