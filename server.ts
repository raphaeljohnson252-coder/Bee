import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, executeScheduledJob } from './server/createApp.js';
import { readSchedules } from './server/agentStore.js';
import { listExistingWorkspaceKeys, runWithWorkspaceScope } from './server/workspaceScope.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = createApp();

// Background proactive scheduler ticker (runs due enabled jobs per signed-in user workspace)
function startBackgroundScheduler() {
  setInterval(async () => {
    try {
      const workspaceKeys = await listExistingWorkspaceKeys();
      const now = Date.now();
      for (const workspaceKey of workspaceKeys) {
        // Only execute background cron runs for signed-in Google accounts (skip ephemeral guest sessions)
        if (!workspaceKey.startsWith('u_')) continue;
        const uid = workspaceKey.slice(2);
        await runWithWorkspaceScope({ workspaceKey, uid, isGuest: false }, async () => {
          const schedules = await readSchedules();
          for (const job of schedules) {
            if (!job.enabled || now < job.nextRunAt) continue;
            const bucket = Math.floor(now / Math.max(60_000, job.intervalMinutes * 60_000));
            const idempotencyKey = `cron_${job.id}_${bucket}`;
            if (job.lastRunIdempotencyKey === idempotencyKey) continue;
            await executeScheduledJob(job, idempotencyKey);
          }
        });
      }
    } catch (err) {
      console.warn('[Achievers Ai Scheduler]', err instanceof Error ? err.message : err);
    }
  }, 30_000);
}

async function startServer() {
  startBackgroundScheduler();

  const port = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Achievers Ai server running on http://0.0.0.0:${port}`);
  });
}

if (!process.env.VERCEL) {
  startServer();
}

export { app };
export default app;
