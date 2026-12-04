import {
  GoogleGenAI,
  ThinkingLevel,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';
import type { GroundingSource } from '../src/types.js';

export const FAST_MODEL = 'gemini-3.1-flash-lite';
export const DEEP_MODEL = 'gemini-4-hydrogen';
export const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
export const TTS_MODEL = 'gemini-3.8-flash-lite-tts';

let cachedClient: GoogleGenAI | null = null;
let cachedTtsClient: GoogleGenAI | null = null;
// Cache a short cooldown when Google Search / URL Context hits 429 quota
// so every subsequent request responds in ~1-2s instead of wasting round-trips.
let searchToolsBlockedUntil = 0;
const TOOL_COOLDOWN_MS = 5 * 60 * 1000;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '' || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiConfigError(
      'Gemini API key is not configured. Please verify your API key in Settings > Secrets.'
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export function getTtsGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '' || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiConfigError(
      'Gemini API key is not configured. Please verify your API key in Settings > Secrets.'
    );
  }
  if (!cachedTtsClient) {
    cachedTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsClient;
}

export class GeminiConfigError extends Error {
  statusCode = 500;
  constructor(message: string) {
    super(message);
    this.name = 'GeminiConfigError';
  }
}

function getErrorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).toLowerCase();
}

export function isQuotaOrRateLimitError(error: unknown): boolean {
  const msg = getErrorText(error);
  return (
    msg.includes('resource_exhausted') ||
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  );
}

export function isTransientUnavailableError(error: unknown): boolean {
  const msg = getErrorText(error);
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('deadline_exceeded') ||
    msg.includes('504')
  );
}

export function areSearchToolsAvailable(): boolean {
  return Date.now() >= searchToolsBlockedUntil;
}

export function markSearchToolsRateLimited(): void {
  searchToolsBlockedUntil = Date.now() + TOOL_COOLDOWN_MS;
}

export function isModelNotFoundError(error: unknown): boolean {
  const msg = getErrorText(error);
  return msg.includes('not_found') || msg.includes('404') || msg.includes('is not found');
}

export function isAuthKeyError(error: unknown): boolean {
  const msg = getErrorText(error);
  return msg.includes('api_key_invalid') || msg.includes('api key not valid');
}

const PUBLIC_FALLBACK_MODEL = 'gemini-2.5-flash';

export function adaptParamsForModel(
  params: GenerateContentParameters,
  model: string,
  stripTools: boolean
): GenerateContentParameters {
  const baseConfig = { ...(params.config || {}) };
  if (stripTools) {
    delete baseConfig.tools;
  }

  // Ensure thinkingConfig matches the target model capabilities
  if (model === PUBLIC_FALLBACK_MODEL) {
    delete baseConfig.thinkingConfig;
  } else {
    const requestedLevel = baseConfig.thinkingConfig?.thinkingLevel;
    if (model === FAST_MODEL && requestedLevel === ThinkingLevel.XHIGH) {
      baseConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.HIGH };
    }
    if (model === DEEP_MODEL && requestedLevel === ThinkingLevel.MINIMAL) {
      baseConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }
  }

  return {
    ...params,
    model,
    config: baseConfig,
  };
}

/**
 * Fast, resilient non-streaming generation:
 * - Respects search-tool cooldown to eliminate wasted 429 round-trips
 * - Immediately fails over on 503 overload spikes or unavailable model/tool errors
 */
export async function generateContentResilient(
  params: GenerateContentParameters
): Promise<{ response: GenerateContentResponse; degradedTools: boolean }> {
  const ai = getGeminiClient();
  const requestedModel = typeof params.model === 'string' ? params.model : FAST_MODEL;
  const fallbackModel = requestedModel === DEEP_MODEL ? FAST_MODEL : DEEP_MODEL;
  const hasTools = Array.isArray(params.config?.tools) && params.config.tools.length > 0;
  const shouldTryTools = hasTools && areSearchToolsAvailable();

  if (shouldTryTools) {
    try {
      const response = await ai.models.generateContent(
        adaptParamsForModel(params, requestedModel, false)
      );
      return { response, degradedTools: false };
    } catch (err) {
      if (isAuthKeyError(err)) {
        throw err;
      }
      if (isQuotaOrRateLimitError(err)) {
        markSearchToolsRateLimited();
      } else if (!isTransientUnavailableError(err) && !isModelNotFoundError(err)) {
        markSearchToolsRateLimited();
      }
    }
  }

  // Direct call without search tools (using live server-side HTTP page probe data when URLs exist)
  try {
    const response = await ai.models.generateContent(
      adaptParamsForModel(params, requestedModel, true)
    );
    return { response, degradedTools: hasTools };
  } catch (err) {
    if (isAuthKeyError(err)) {
      throw err;
    }
    if (isModelNotFoundError(err)) {
      const response = await ai.models.generateContent(
        adaptParamsForModel(params, PUBLIC_FALLBACK_MODEL, true)
      );
      return { response, degradedTools: hasTools };
    }
    if (!isQuotaOrRateLimitError(err) && !isTransientUnavailableError(err)) {
      throw err;
    }
    if (isTransientUnavailableError(err)) {
      await new Promise((resolve) => setTimeout(resolve, 900));
      try {
        const retryResponse = await ai.models.generateContent(
          adaptParamsForModel(params, requestedModel, true)
        );
        return { response: retryResponse, degradedTools: hasTools };
      } catch (retryErr) {
        if (!isQuotaOrRateLimitError(retryErr) && !isTransientUnavailableError(retryErr)) {
          throw retryErr;
        }
      }
    }
    try {
      const response = await ai.models.generateContent(
        adaptParamsForModel(params, fallbackModel, true)
      );
      return { response, degradedTools: hasTools };
    } catch (fallbackErr) {
      if (isModelNotFoundError(fallbackErr)) {
        const response = await ai.models.generateContent(
          adaptParamsForModel(params, PUBLIC_FALLBACK_MODEL, true)
        );
        return { response, degradedTools: hasTools };
      }
      throw fallbackErr;
    }
  }
}

/**
 * Streaming resilient helper for ultra-low time-to-first-token on Command Desk.
 */
export async function generateContentStreamResilient(
  params: GenerateContentParameters
): Promise<{
  stream: AsyncGenerator<GenerateContentResponse>;
  degradedTools: boolean;
}> {
  const ai = getGeminiClient();
  const requestedModel = typeof params.model === 'string' ? params.model : FAST_MODEL;
  const fallbackModel = requestedModel === DEEP_MODEL ? FAST_MODEL : DEEP_MODEL;
  const hasTools = Array.isArray(params.config?.tools) && params.config.tools.length > 0;
  const shouldTryTools = hasTools && areSearchToolsAvailable();

  if (shouldTryTools) {
    try {
      const stream = await ai.models.generateContentStream(
        adaptParamsForModel(params, requestedModel, false)
      );
      return { stream, degradedTools: false };
    } catch (err) {
      if (isAuthKeyError(err)) {
        throw err;
      }
      if (isQuotaOrRateLimitError(err)) {
        markSearchToolsRateLimited();
      } else if (!isTransientUnavailableError(err) && !isModelNotFoundError(err)) {
        markSearchToolsRateLimited();
      }
    }
  }

  try {
    const stream = await ai.models.generateContentStream(
      adaptParamsForModel(params, requestedModel, true)
    );
    return { stream, degradedTools: hasTools };
  } catch (err) {
    if (isAuthKeyError(err)) {
      throw err;
    }
    if (isModelNotFoundError(err)) {
      const stream = await ai.models.generateContentStream(
        adaptParamsForModel(params, PUBLIC_FALLBACK_MODEL, true)
      );
      return { stream, degradedTools: hasTools };
    }
    if (!isQuotaOrRateLimitError(err) && !isTransientUnavailableError(err)) {
      throw err;
    }
    try {
      const stream = await ai.models.generateContentStream(
        adaptParamsForModel(params, fallbackModel, true)
      );
      return { stream, degradedTools: hasTools };
    } catch (fallbackErr) {
      if (isModelNotFoundError(fallbackErr)) {
        const stream = await ai.models.generateContentStream(
          adaptParamsForModel(params, PUBLIC_FALLBACK_MODEL, true)
        );
        return { stream, degradedTools: hasTools };
      }
      throw fallbackErr;
    }
  }
}

export function extractGroundingSources(response: GenerateContentResponse): GroundingSource[] {
  const seen = new Set<string>();
  const sources: GroundingSource[] = [];

  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (Array.isArray(chunks)) {
    for (const chunk of chunks) {
      const uri = chunk.web?.uri;
      const title = chunk.web?.title || uri;
      if (uri && (uri.startsWith('https://') || uri.startsWith('http://')) && !seen.has(uri)) {
        seen.add(uri);
        sources.push({ title: title || uri, uri });
      }
    }
  }

  return sources;
}

export function extractUrlsFromText(input: string): string[] {
  const matches = input.match(/https?:\/\/[^\s<>"')\]}]+/gi) || [];
  const cleaned: string[] = [];
  const seen = new Set<string>();

  for (const raw of matches) {
    const trimmed = raw.replace(/[.,;:!?]+$/, '');
    try {
      const parsed = new URL(trimmed);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !seen.has(parsed.href)) {
        seen.add(parsed.href);
        cleaned.push(parsed.href);
      }
    } catch {
      // Ignore malformed URLs
    }
  }

  return cleaned.slice(0, 8);
}

export function selectModelAndThinking(depth: 'balanced' | 'max'): {
  model: string;
  thinkingLevel: ThinkingLevel;
} {
  if (depth === 'max') {
    return { model: DEEP_MODEL, thinkingLevel: ThinkingLevel.HIGH };
  }
  return { model: FAST_MODEL, thinkingLevel: ThinkingLevel.MINIMAL };
}

export function parseStructuredJson<T>(rawText: string): T | null {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        return null;
      }
    }
    const firstBracket = candidate.indexOf('[');
    const lastBracket = candidate.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      try {
        return JSON.parse(candidate.slice(firstBracket, lastBracket + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function formatGeminiError(error: unknown): { status: number; message: string } {
  console.error('[Achievers Ai API Error]', error instanceof Error ? error.message : error);

  if (error instanceof GeminiConfigError) {
    return { status: error.statusCode, message: error.message };
  }

  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();

  if (lower.includes('permission_denied') || lower.includes('api_key_invalid') || lower.includes('api key')) {
    return {
      status: 403,
      message: 'API key validation failed. Please check your Gemini API key in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message: 'API quota limit reached. Please retry shortly or configure a billing-enabled key in Settings > Secrets.',
    };
  }
  if (isTransientUnavailableError(error)) {
    return {
      status: 503,
      message: 'The AI service is temporarily experiencing high demand. Please retry in a few seconds.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 502,
      message: 'The requested AI model endpoint was unavailable. Please try again.',
    };
  }

  return {
    status: 500,
    message: 'Unable to complete the request right now. Please try again.',
  };
}
