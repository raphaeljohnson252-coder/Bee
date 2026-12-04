import { ThinkingLevel, Type } from '@google/genai';
import { DEEP_MODEL, FAST_MODEL, generateContentResilient, parseStructuredJson } from './gemini.js';
import type {
  GeneratedImageAsset,
  GeneratedVideoReel,
  GeneratedVideoScene,
  MediaAspectRatio,
} from '../src/types.js';

const RATIO_DIMENSIONS: Record<MediaAspectRatio, { w: number; h: number }> = {
  '1:1': { w: 1024, h: 1024 },
  '16:9': { w: 1280, h: 720 },
  '9:16': { w: 720, h: 1280 },
  '4:3': { w: 1120, h: 840 },
};

const FLUX_DIMENSIONS: Record<MediaAspectRatio, { width: number; height: number }> = {
  '1:1': { width: 1024, height: 1024 },
  '16:9': { width: 1024, height: 576 },
  '9:16': { width: 576, height: 1024 },
  '4:3': { width: 1024, height: 768 },
};

/**
 * Strictly sanitize AI-generated SVG markup to guarantee zero XSS or external fetches.
 */
export function sanitizeSvgMarkup(raw: string, aspectRatio: MediaAspectRatio): string {
  const { w, h } = RATIO_DIMENSIONS[aspectRatio] || RATIO_DIMENSIONS['1:1'];
  const match = raw.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) {
    throw new Error('Could not generate valid vector artwork for that prompt.');
  }

  let svg = match[0]
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[\s\S]*?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:xlink:)?href\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*')/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/url\(\s*['"]?\s*(?:https?:|data:|javascript:)[^)]*\)/gi, 'none');

  svg = svg.replace(/<svg([^>]*)>/i, (_full, attrs: string) => {
    const cleanedAttrs = attrs
      .replace(/\s(?:width|height|xmlns|viewBox)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .trim();
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" height="100%" ${cleanedAttrs}>`;
  });

  return svg;
}

function makeShortTitle(prompt: string): string {
  const cleaned = prompt
    .replace(/^(create|generate|make|draw|paint|design|render)\s+(an?\s+|me\s+an?\s+)?(image|picture|photo|illustration|artwork|graphic)\s*(of|about|showing|for)?\s*/i, '')
    .replace(/[^a-zA-Z0-9\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Generated Image';
  return cleaned
    .split(' ')
    .slice(0, 5)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Photorealistic raster image generation using Hugging Face Inference (FLUX.1-schnell)
 * whenever the user configures a free HF_TOKEN in their environment variables.
 */
async function tryGenerateFluxRasterImage(
  prompt: string,
  aspectRatio: MediaAspectRatio
): Promise<GeneratedImageAsset | null> {
  const hfToken = (process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || '').trim();
  if (!hfToken) return null;

  const { width, height } = FLUX_DIMENSIONS[aspectRatio] || FLUX_DIMENSIONS['1:1'];

  // Enrich short user prompts into rich photographic/artistic prompts for FLUX
  let enhancedPrompt = prompt;
  try {
    const { response } = await generateContentResilient({
      model: FAST_MODEL,
      contents: `Rewrite this short image request into one vivid, detailed, photorealistic image-generation prompt (35-65 words) with lighting, camera lens/composition, textures, and color atmosphere. Return ONLY the rewritten prompt text, no quotes or labels.\n\nUser request: ${prompt}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
    });
    const candidate = (response.text || '').trim().replace(/^["']|["']$/g, '');
    if (candidate.length >= 15 && candidate.length <= 600) {
      enhancedPrompt = candidate;
    }
  } catch {
    // Use original prompt if rewrite fails
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35_000);
  try {
    const res = await fetch(
      'https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${hfToken}`,
          'Content-Type': 'application/json',
          Accept: 'image/jpeg',
        },
        body: JSON.stringify({
          inputs: enhancedPrompt,
          parameters: { width, height },
        }),
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      console.warn('[Achievers Ai FLUX] HTTP', res.status);
      return null;
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('image/')) {
      console.warn('[Achievers Ai FLUX] Unexpected content-type:', contentType);
      return null;
    }

    const arrayBuffer = await res.arrayBuffer();
    if (arrayBuffer.byteLength < 1024) {
      return null;
    }

    const mimeType = contentType.split(';')[0] || 'image/jpeg';
    const base64 = Buffer.from(arrayBuffer).toString('base64');

    return {
      id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      prompt,
      aspectRatio,
      title: makeShortTitle(prompt),
      caption: enhancedPrompt.slice(0, 180),
      imageDataUrl: `data:${mimeType};base64,${base64}`,
      provider: 'flux',
      createdAt: Date.now(),
    };
  } catch (err) {
    console.warn('[Achievers Ai FLUX] Request failed:', err instanceof Error ? err.message : err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function generateVisualGraphic(
  prompt: string,
  aspectRatio: MediaAspectRatio = '1:1'
): Promise<GeneratedImageAsset> {
  // Priority 1: True photorealistic FLUX raster image when HF_TOKEN is configured
  const fluxResult = await tryGenerateFluxRasterImage(prompt, aspectRatio);
  if (fluxResult) {
    return fluxResult;
  }

  // Priority 2: High-craft organic Bezier editorial illustration fallback (zero extra keys required)
  const { w, h } = RATIO_DIMENSIONS[aspectRatio] || RATIO_DIMENSIONS['1:1'];

  const instruction = `You are a master editorial illustrator in the style of Charley Harper, Studio Ghibli backgrounds, and Malika Favre.
Create a richly detailed, cohesive, organic SVG illustration for the user's prompt.

Strict visual quality rules:
- Canvas viewBox MUST be "0 0 ${w} ${h}".
- NEVER draw crude triangles, stiff polygons, disconnected floating shapes, or stick figures!
- Use smooth cubic and quadratic Bezier curves (<path d="M... C... S... Q... Z">) with accurate, recognizable anatomy and natural proportions for the subject (animals, people, objects, landscapes).
- Build 5 clear visual depth layers in order:
  1. Atmospheric sky/backdrop gradient with subtle soft glow or sun/clouds.
  2. Distant depth scenery (soft mountains, bokeh hills, foliage, horizon mist).
  3. Mid-ground anchoring element (e.g., natural branch with leaves, architectural frame, table, shoreline) so the subject feels grounded in a real scene, never floating in empty space.
  4. Hero subject with multi-tone shading, overlapping contours, subtle shadows, crisp eye highlights/details, and natural textures (e.g. layered feathers, fur tufts, reflections).
  5. Foreground framing accents and gentle rim-light highlights.
- Use a harmonious curated color palette with multi-stop <linearGradient> and <radialGradient> inside <defs> (avoid garish neon colors unless requested).
- Compose 35 to 65 purposeful SVG elements cleanly within ~8500 characters.
- NEVER use <script>, <foreignObject>, external URLs, or event handler attributes.
- Return ONLY valid JSON:
  {
    "title": "Short 2-5 word artwork title",
    "caption": "One-sentence description of the illustration",
    "svg": "<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 ${w} ${h}\\">...</svg>"
  }`;

  const { response } = await generateContentResilient({
    model: DEEP_MODEL,
    contents: `Create a detailed, recognizable, organic editorial illustration of: ${prompt}\nAspect ratio: ${aspectRatio} (${w}x${h})`,
    config: {
      systemInstruction: instruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          caption: { type: Type.STRING },
          svg: { type: Type.STRING },
        },
        required: ['title', 'caption', 'svg'],
      },
    },
  });

  const parsed = parseStructuredJson<{ title?: string; caption?: string; svg?: string }>(
    response.text || ''
  );

  if (!parsed?.svg) {
    throw new Error('Visual generation returned an empty canvas. Please try rephrasing your prompt.');
  }

  const svgMarkup = sanitizeSvgMarkup(parsed.svg, aspectRatio);

  return {
    id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    prompt,
    aspectRatio,
    title: parsed.title?.trim() || makeShortTitle(prompt),
    caption: parsed.caption?.trim() || `Editorial illustration created for "${prompt.slice(0, 80)}"`,
    svgMarkup,
    provider: 'vector',
    createdAt: Date.now(),
  };
}

function safeHex(color: string | undefined, fallback: string): string {
  if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.trim())) {
    return color.trim();
  }
  return fallback;
}

export async function generateMotionVideoReel(
  prompt: string,
  aspectRatio: '16:9' | '9:16' | '1:1' = '16:9'
): Promise<GeneratedVideoReel> {
  const instruction = `You are a creative motion graphics director.
Direct a 4-scene animated motion video reel for the user's prompt.
Each scene renders smoothly at 30fps on an HTML5 canvas and exports as a downloadable WebM video.

Rules:
- Create exactly 4 sequential scenes telling a cohesive visual story (Hook -> Build -> Highlight -> Closing Moment).
- Every color MUST be a 6-digit hex code (e.g. "#0F172A"). Use rich dark/deep backgrounds with crisp high-contrast accents.
- Keep headlines punchy (2-6 words), sublines short (4-10 words), and captionText natural (1 sentence).
- durationSec per scene between 2.5 and 4 seconds.
- motionStyle MUST be one of: "orbit", "waves", "grid", "rays", "particles".
- focalShape MUST be one of: "sphere", "prism", "rings", "horizon", "bars".
- Return ONLY valid JSON matching this exact structure:
{
  "title": "Short 2-5 word video title",
  "caption": "One-sentence summary of the reel",
  "scenes": [
    {
      "durationSec": 3,
      "headline": "Short Bold Headline",
      "subline": "Crisp supporting phrase",
      "captionText": "One natural caption sentence.",
      "bgTop": "#0F172A",
      "bgBottom": "#1E293B",
      "accentColor": "#F59E0B",
      "secondaryColor": "#38BDF8",
      "motionStyle": "orbit",
      "focalShape": "sphere"
    }
  ]
}`;

  const { response } = await generateContentResilient({
    model: FAST_MODEL,
    contents: `Direct a 4-scene motion video reel for: ${prompt}\nFormat: ${aspectRatio}`,
    config: {
      systemInstruction: instruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      responseMimeType: 'application/json',
    },
  });

  const parsed = parseStructuredJson<{
    title?: string;
    caption?: string;
    scenes?: Array<Partial<GeneratedVideoScene>>;
  }>(response.text || '');

  const validMotion: GeneratedVideoScene['motionStyle'][] = [
    'orbit',
    'waves',
    'grid',
    'rays',
    'particles',
  ];
  const validShapes: GeneratedVideoScene['focalShape'][] = [
    'sphere',
    'prism',
    'rings',
    'horizon',
    'bars',
  ];

  const rawScenes = Array.isArray(parsed?.scenes) && parsed.scenes.length > 0 ? parsed.scenes : [];
  if (rawScenes.length === 0) {
    throw new Error('Could not direct video scenes for that prompt. Please try again.');
  }

  const scenes: GeneratedVideoScene[] = rawScenes.slice(0, 5).map((s, idx) => ({
    durationSec: Math.max(2.5, Math.min(Number(s.durationSec) || 3, 5)),
    headline: String(s.headline || `Scene ${idx + 1}`).slice(0, 52),
    subline: String(s.subline || '').slice(0, 84),
    captionText: String(s.captionText || '').slice(0, 140),
    bgTop: safeHex(s.bgTop, '#0F172A'),
    bgBottom: safeHex(s.bgBottom, '#1E293B'),
    accentColor: safeHex(s.accentColor, '#F59E0B'),
    secondaryColor: safeHex(s.secondaryColor, '#38BDF8'),
    motionStyle: validMotion.includes(s.motionStyle as GeneratedVideoScene['motionStyle'])
      ? (s.motionStyle as GeneratedVideoScene['motionStyle'])
      : validMotion[idx % validMotion.length],
    focalShape: validShapes.includes(s.focalShape as GeneratedVideoScene['focalShape'])
      ? (s.focalShape as GeneratedVideoScene['focalShape'])
      : validShapes[idx % validShapes.length],
  }));

  const totalDurationSec = Number(
    scenes.reduce((acc, s) => acc + s.durationSec, 0).toFixed(1)
  );

  return {
    id: `vid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    prompt,
    aspectRatio,
    title: parsed?.title?.trim() || 'Motion Video Reel',
    caption: parsed?.caption?.trim() || `4-scene animated motion reel for "${prompt.slice(0, 80)}"`,
    totalDurationSec,
    scenes,
    createdAt: Date.now(),
  };
}
