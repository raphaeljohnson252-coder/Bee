import type { NextFunction, Request, Response } from 'express';
import type { AuthenticatedRequest } from './authMiddleware.js';

interface RateRule {
  bucket: string;
  perMinuteAuth: number;
  perDayAuth: number;
  perMinuteGuest: number;
  perDayGuest: number;
  label: string;
}

interface CounterState {
  minuteWindowStart: number;
  minuteCount: number;
  dayWindowStart: number;
  dayCount: number;
  lastSeen: number;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const buckets = new Map<string, CounterState>();

// Periodically evict stale rate-limit records so memory remains bounded
const cleanupTimer = setInterval(() => {
  const cutoff = Date.now() - DAY_MS;
  for (const [key, state] of buckets.entries()) {
    if (state.lastSeen < cutoff) {
      buckets.delete(key);
    }
  }
}, 15 * 60_000);
cleanupTimer.unref?.();

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return (req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

export function createFairRateLimiter(rule: RateRule) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const isGuest = req.workspace ? req.workspace.isGuest : true;
    const identity = req.workspace?.workspaceKey || `ip_${getClientIp(req)}`;
    const compositeKey = `${rule.bucket}:${identity}`;

    const maxPerMinute = isGuest ? rule.perMinuteGuest : rule.perMinuteAuth;
    const maxPerDay = isGuest ? rule.perDayGuest : rule.perDayAuth;

    let state = buckets.get(compositeKey);
    if (!state) {
      state = {
        minuteWindowStart: now,
        minuteCount: 0,
        dayWindowStart: now,
        dayCount: 0,
        lastSeen: now,
      };
      buckets.set(compositeKey, state);
    }

    if (now - state.minuteWindowStart >= MINUTE_MS) {
      state.minuteWindowStart = now;
      state.minuteCount = 0;
    }
    if (now - state.dayWindowStart >= DAY_MS) {
      state.dayWindowStart = now;
      state.dayCount = 0;
    }

    if (state.minuteCount >= maxPerMinute) {
      const retrySec = Math.max(1, Math.ceil((MINUTE_MS - (now - state.minuteWindowStart)) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: `You're sending ${rule.label} requests a little too quickly. Please wait ${retrySec}s so everyone can use Achievers Ai smoothly for free.`,
      });
      return;
    }

    if (state.dayCount >= maxPerDay) {
      const retrySec = Math.max(60, Math.ceil((DAY_MS - (now - state.dayWindowStart)) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: isGuest
          ? `You've reached the free local workspace daily limit for ${rule.label}. Sign in with Google for a higher daily allowance.`
          : `You've reached today's fair-use limit for ${rule.label} on the shared free tier. Your quota resets automatically tomorrow.`,
      });
      return;
    }

    state.minuteCount += 1;
    state.dayCount += 1;
    state.lastSeen = now;
    next();
  };
}

export const chatRateLimiter = createFairRateLimiter({
  bucket: 'chat',
  perMinuteAuth: 15,
  perDayAuth: 120,
  perMinuteGuest: 8,
  perDayGuest: 40,
  label: 'chat',
});

export const voiceRateLimiter = createFairRateLimiter({
  bucket: 'voice',
  perMinuteAuth: 12,
  perDayAuth: 80,
  perMinuteGuest: 6,
  perDayGuest: 25,
  label: 'voice',
});

export const mediaRateLimiter = createFairRateLimiter({
  bucket: 'media',
  perMinuteAuth: 6,
  perDayAuth: 30,
  perMinuteGuest: 3,
  perDayGuest: 12,
  label: 'image & video studio',
});

export const workspaceRateLimiter = createFairRateLimiter({
  bucket: 'workspace',
  perMinuteAuth: 100,
  perDayAuth: 3000,
  perMinuteGuest: 60,
  perDayGuest: 1000,
  label: 'workspace',
});

export const localSessionRateLimiter = createFairRateLimiter({
  bucket: 'local_session',
  perMinuteAuth: 10,
  perDayAuth: 60,
  perMinuteGuest: 10,
  perDayGuest: 60,
  label: 'session setup',
});
