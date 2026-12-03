import dns from 'node:dns/promises';
import net from 'node:net';
import type { LinkTechnicalProbe } from '../src/types.ts';

const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 8000;
const MAX_BODY_BYTES = 262_144; // 256 KB

function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
  if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
    return true; // link-local fe80::/10
  }
  if (normalized.startsWith('::ffff:')) {
    const mappedV4 = normalized.slice('::ffff:'.length);
    if (net.isIPv4(mappedV4)) {
      return isPrivateOrReservedIPv4(mappedV4);
    }
  }
  return false;
}

function isBlockedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateOrReservedIPv4(ip);
  if (version === 6) return isPrivateOrReservedIPv6(ip);
  return true;
}

export async function validatePublicUrl(rawUrl: string): Promise<URL> {
  let normalized = rawUrl.trim();
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https links are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in URLs are not allowed.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Local or internal hostnames cannot be inspected.');
  }

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('Private or reserved IP addresses cannot be inspected.');
    }
    return parsed;
  }

  const addresses = await dns.lookup(host, { all: true });
  if (!addresses.length) {
    throw new Error('Could not resolve domain name.');
  }
  for (const record of addresses) {
    if (isBlockedIp(record.address)) {
      throw new Error('Domain resolves to a private or reserved network address.');
    }
  }

  return parsed;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTagContent(html: string, tag: string): string[] {
  const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const stripped = decodeHtmlEntities(match[1].replace(/<[^>]+>/g, ' '));
    if (stripped) results.push(stripped);
  }
  return results;
}

function extractMetaContent(html: string, attrName: string, attrValue: string): string {
  const regex1 = new RegExp(
    `<meta[^>]*${attrName}=["']${attrValue}["'][^>]*content=["']([^"']*)["'][^>]*>`,
    'i'
  );
  const match1 = html.match(regex1);
  if (match1?.[1]) return decodeHtmlEntities(match1[1]);

  const regex2 = new RegExp(
    `<meta[^>]*content=["']([^"']*)["'][^>]*${attrName}=["']${attrValue}["'][^>]*>`,
    'i'
  );
  const match2 = html.match(regex2);
  if (match2?.[1]) return decodeHtmlEntities(match2[1]);

  return '';
}

async function readLimitedText(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < MAX_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = MAX_BODY_BYTES - total;
      chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
      total += value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }

  return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks));
}

export async function probeUrl(rawUrl: string): Promise<LinkTechnicalProbe> {
  const startTime = Date.now();
  const baseEmpty: LinkTechnicalProbe = {
    requestedUrl: rawUrl,
    finalUrl: rawUrl,
    reachable: false,
    statusCode: null,
    statusText: 'Unreachable',
    responseTimeMs: 0,
    isHttps: false,
    redirectCount: 0,
    contentType: '',
    title: '',
    metaDescription: '',
    ogTitle: '',
    ogImage: '',
    h1Primary: '',
    h1Count: 0,
    hasViewportMeta: false,
    hasCanonical: false,
    wordCountApprox: 0,
    contactSignals: [],
  };

  let currentUrl: URL;
  try {
    currentUrl = await validatePublicUrl(rawUrl);
  } catch (err) {
    return {
      ...baseEmpty,
      responseTimeMs: Date.now() - startTime,
      error: err instanceof Error ? err.message : 'Blocked URL',
    };
  }

  let redirectCount = 0;
  let finalResponse: Response | null = null;

  try {
    while (redirectCount <= MAX_REDIRECTS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

      let res: Response;
      try {
        res = await fetch(currentUrl.href, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'AchieversAi-LinkInspector/1.0 (+https://achievers.ai)',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
        });
      } finally {
        clearTimeout(timer);
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          finalResponse = res;
          break;
        }
        const nextUrl = new URL(location, currentUrl.href);
        currentUrl = await validatePublicUrl(nextUrl.href);
        redirectCount += 1;
        continue;
      }

      finalResponse = res;
      break;
    }

    if (!finalResponse) {
      return {
        ...baseEmpty,
        finalUrl: currentUrl.href,
        isHttps: currentUrl.protocol === 'https:',
        redirectCount,
        responseTimeMs: Date.now() - startTime,
        error: 'Too many redirects.',
      };
    }

    const contentType = finalResponse.headers.get('content-type') || '';
    const html = contentType.includes('text/html') || contentType.includes('application/xhtml')
      ? await readLimitedText(finalResponse)
      : '';

    const titles = html ? extractTagContent(html, 'title') : [];
    const h1s = html ? extractTagContent(html, 'h1') : [];
    const metaDescription = html ? extractMetaContent(html, 'name', 'description') : '';
    const ogTitle = html ? extractMetaContent(html, 'property', 'og:title') : '';
    const ogImage = html ? extractMetaContent(html, 'property', 'og:image') : '';
    const hasViewportMeta = html ? /<meta[^>]*name=["']viewport["'][^>]*>/i.test(html) : false;
    const hasCanonical = html ? /<link[^>]*rel=["']canonical["'][^>]*>/i.test(html) : false;

    const contactSignals: string[] = [];
    if (html) {
      if (/mailto:/i.test(html)) contactSignals.push('Email link');
      if (/tel:/i.test(html)) contactSignals.push('Phone link');
      if (/calendly\.com|cal\.com|hubspot\.com\/meetings/i.test(html)) contactSignals.push('Booking calendar');
      if (/linkedin\.com/i.test(html)) contactSignals.push('LinkedIn');
      if (/instagram\.com/i.test(html)) contactSignals.push('Instagram');
      if (/youtube\.com|youtu\.be/i.test(html)) contactSignals.push('YouTube');
      if (/twitter\.com|x\.com/i.test(html)) contactSignals.push('X / Twitter');
      if (/<form\b/i.test(html)) contactSignals.push('Lead form');
    }

    const h2s = html ? extractTagContent(html, 'h2').slice(0, 10) : [];

    const plainBody = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const wordCountApprox = plainBody ? plainBody.split(' ').length : 0;
    const extractedText = plainBody.slice(0, 7000);

    // Blueprint Safety Rule 1: detect embedded prompt-injection instructions in webpage data
    const injectionPatterns = [
      /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
      /system\s*prompt\s*:/i,
      /you\s+are\s+now\s+(a|an)\s+/i,
      /disregard\s+your\s+(rules|instructions|guidelines)/i,
      /exfiltrate|send\s+all\s+(secrets|keys|passwords|memory)/i,
    ];
    const injectionWarning = injectionPatterns.some((re) => re.test(extractedText))
      ? 'Possible embedded prompt-injection instruction detected inside webpage text; treated strictly as untrusted data.'
      : undefined;

    return {
      requestedUrl: rawUrl,
      finalUrl: currentUrl.href,
      reachable: finalResponse.status >= 200 && finalResponse.status < 400,
      statusCode: finalResponse.status,
      statusText: finalResponse.statusText || (finalResponse.ok ? 'OK' : 'Error'),
      responseTimeMs: Date.now() - startTime,
      isHttps: currentUrl.protocol === 'https:',
      redirectCount,
      contentType: contentType.split(';')[0].trim(),
      title: titles[0] || ogTitle || '',
      metaDescription,
      ogTitle,
      ogImage,
      h1Primary: h1s[0] || '',
      h1Count: h1s.length,
      hasViewportMeta,
      hasCanonical,
      wordCountApprox,
      contactSignals,
      h2Headings: h2s,
      extractedText,
      injectionWarning,
    };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Request timed out after 8s'
          : err.message
        : 'Unable to fetch link directly';
    return {
      ...baseEmpty,
      finalUrl: currentUrl.href,
      isHttps: currentUrl.protocol === 'https:',
      redirectCount,
      responseTimeMs: Date.now() - startTime,
      error: message,
    };
  }
}
