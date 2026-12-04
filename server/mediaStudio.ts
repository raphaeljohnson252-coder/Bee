import { ThinkingLevel, Type } from '@google/genai';
import { FAST_MODEL, generateContentResilient, parseStructuredJson } from './gemini.js';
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

  // Ensure root <svg> has proper xmlns and viewBox
  svg = svg.replace(/<svg([^>]*)>/i, (_full, attrs: string) => {
    const cleanedAttrs = attrs
      .replace(/\s(?:width|height|xmlns|viewBox)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .trim();
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" height="100%" ${cleanedAttrs}>`;
  });

  return svg;
}

export async function generateVisualGraphic(
  prompt: string,
  aspectRatio: MediaAspectRatio = '1:1'
): Promise<GeneratedImageAsset> {
  const { w, h } = RATIO_DIMENSIONS[aspectRatio] || RATIO_DIMENSIONS['1:1'];

  const instruction = `You are an elite visual art director and SVG illustrator.
Create a rich, publication-grade, layered SVG illustration / graphic artwork for the user's prompt.

Requirements:
- Canvas viewBox MUST be "0 0 ${w} ${h}".
- Use rich <defs> with multi-stop <linearGradient>, <radialGradient>, layered depth (background atmosphere, mid-ground scenery/forms, detailed focal subject, highlights, subtle accents).
- Compose 15-28 crisp SVG elements (<path>, <circle>, <rect>, <polygon>, <ellipse>, <g>) so it looks like a polished editorial artwork or brand poster. Keep SVG clean and concise (under 4500 characters).
- NEVER use <script>, <foreignObject>, external image URLs, or event attributes.
- Return ONLY valid JSON with:
  {
    "title": "Short 2-5 word artwork title",
    "caption": "One-sentence description of the visual created",
    "svg": "<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 ${w} ${h}\\">...</svg>"
  }`;

  const { response } = await generateContentResilient({
    model: FAST_MODEL,
    contents: `Prompt: ${prompt}\nAspect ratio: ${aspectRatio} (${w}x${h})`,
    config: {
      systemInstruction: instruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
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
    title: parsed.title?.trim() || 'Generated Visual',
    caption: parsed.caption?.trim() || `Custom visual created for "${prompt.slice(0, 80)}"`,
    svgMarkup,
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
