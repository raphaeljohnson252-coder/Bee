import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './createApp.js';

let cachedApp: ReturnType<typeof createApp> | null = null;

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  try {
    if (!cachedApp) {
      cachedApp = createApp();
    }
    cachedApp(req as Parameters<ReturnType<typeof createApp>>[0], res as Parameters<ReturnType<typeof createApp>>[1]);
  } catch (err) {
    console.error('[Achievers Ai API Boot Error]', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'Server initialization error. Please try again shortly.',
        })
      );
    }
  }
}
