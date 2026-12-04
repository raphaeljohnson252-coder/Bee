import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Film, Image as ImageIcon, Pause, Play, RotateCcw } from 'lucide-react';
import type { GeneratedImageAsset, GeneratedVideoReel, GeneratedVideoScene } from '../types';

// ============================================================================
// SAFE SVG -> BLOB IMAGE CARD + HIGH-DPI PNG & SVG DOWNLOAD
// ============================================================================

const ASPECT_CLASSES: Record<GeneratedImageAsset['aspectRatio'], string> = {
  '1:1': 'aspect-square max-w-[440px]',
  '16:9': 'aspect-video max-w-[540px]',
  '9:16': 'aspect-[9/16] max-w-[280px]',
  '4:3': 'aspect-[4/3] max-w-[480px]',
};

const EXPORT_DIMS: Record<GeneratedImageAsset['aspectRatio'], { w: number; h: number }> = {
  '1:1': { w: 1200, h: 1200 },
  '16:9': { w: 1440, h: 810 },
  '9:16': { w: 810, h: 1440 },
  '4:3': { w: 1280, h: 960 },
};

export function GeneratedImageCard({ asset }: { asset: GeneratedImageAsset }) {
  const [downloading, setDownloading] = useState(false);

  const isRaster = Boolean(asset.imageDataUrl && asset.imageDataUrl.startsWith('data:image/'));

  // Render vector fallback strictly via Blob URL inside <img> so zero untrusted SVG DOM is ever injected
  const svgUrl = useMemo(() => {
    if (isRaster || !asset.svgMarkup) return null;
    const blob = new Blob([asset.svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    return URL.createObjectURL(blob);
  }, [isRaster, asset.svgMarkup]);

  useEffect(() => {
    return () => {
      if (svgUrl) URL.revokeObjectURL(svgUrl);
    };
  }, [svgUrl]);

  const displaySrc = isRaster ? asset.imageDataUrl! : svgUrl || '';
  const safeBaseName = asset.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'visual';

  function handleDownloadSvg() {
    if (!svgUrl) return;
    const a = document.createElement('a');
    a.href = svgUrl;
    a.download = `${safeBaseName}.svg`;
    a.click();
  }

  function handleDownloadImage() {
    if (isRaster && asset.imageDataUrl) {
      const ext = asset.imageDataUrl.includes('image/png') ? 'png' : 'jpg';
      const a = document.createElement('a');
      a.href = asset.imageDataUrl;
      a.download = `${safeBaseName}.${ext}`;
      a.click();
      return;
    }
    if (!svgUrl) return;
    setDownloading(true);
    const img = new Image();
    img.onload = () => {
      try {
        const dims = EXPORT_DIMS[asset.aspectRatio] || EXPORT_DIMS['1:1'];
        const canvas = document.createElement('canvas');
        canvas.width = dims.w;
        canvas.height = dims.h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, dims.w, dims.h);
          const pngUrl = canvas.toDataURL('image/png');
          const a = document.createElement('a');
          a.href = pngUrl;
          a.download = `${safeBaseName}.png`;
          a.click();
        }
      } finally {
        setDownloading(false);
      }
    };
    img.onerror = () => setDownloading(false);
    img.src = svgUrl;
  }

  return (
    <div className="space-y-2.5 max-w-xl">
      <div
        className={`w-full ${ASPECT_CLASSES[asset.aspectRatio]} rounded-2xl overflow-hidden border border-[#EAECEF] bg-[#F9FAFB]`}
      >
        <img
          src={displaySrc}
          alt={asset.title}
          referrerPolicy="no-referrer"
          className={`w-full h-full ${isRaster ? 'object-cover' : 'object-contain'} block`}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[#4B5563] min-w-0">
          <ImageIcon className="w-3.5 h-3.5 text-[#111827] shrink-0" />
          <span className="font-medium text-[#111827] truncate">{asset.title}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums text-[#6B7280]">{asset.aspectRatio}</span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            disabled={downloading}
            onClick={handleDownloadImage}
            className="inline-flex items-center gap-1 font-medium text-[#111827] hover:underline disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloading ? 'Rendering...' : isRaster ? 'Download' : 'PNG'}</span>
          </button>
          {!isRaster && svgUrl && (
            <button
              type="button"
              onClick={handleDownloadSvg}
              className="text-[#6B7280] hover:text-[#111827] hover:underline cursor-pointer"
            >
              SVG
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// REAL 30FPS ANIMATED CANVAS MOTION VIDEO PLAYER + WEBM VIDEO EXPORT
// ============================================================================

const VIDEO_CANVAS_DIMS: Record<GeneratedVideoReel['aspectRatio'], { w: number; h: number }> = {
  '16:9': { w: 960, h: 540 },
  '9:16': { w: 540, h: 960 },
  '1:1': { w: 720, h: 720 },
};

const VIDEO_CONTAINER_CLASSES: Record<GeneratedVideoReel['aspectRatio'], string> = {
  '16:9': 'aspect-video max-w-[560px]',
  '9:16': 'aspect-[9/16] max-w-[290px]',
  '1:1': 'aspect-square max-w-[440px]',
};

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawMotionFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: GeneratedVideoScene,
  sceneProgress: number,
  globalTime: number,
  sceneIndex: number,
  totalScenes: number
) {
  // 1. Rich background gradient
  const grad = ctx.createLinearGradient(0, 0, w * 0.3, h);
  grad.addColorStop(0, scene.bgTop);
  grad.addColorStop(1, scene.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle ambient glow
  const cx = w * (0.5 + Math.sin(globalTime * 0.8) * 0.08);
  const cy = h * (0.45 + Math.cos(globalTime * 0.7) * 0.06);
  const glow = ctx.createRadialGradient(cx, cy, 10, cx, cy, Math.max(w, h) * 0.55);
  glow.addColorStop(0, `${scene.accentColor}44`);
  glow.addColorStop(0.5, `${scene.secondaryColor}1A`);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // 2. Animated background motif
  ctx.save();
  if (scene.motionStyle === 'waves') {
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.strokeStyle = i % 2 === 0 ? `${scene.accentColor}40` : `${scene.secondaryColor}35`;
      ctx.lineWidth = 2.5;
      for (let x = 0; x <= w; x += 24) {
        const y =
          h * (0.35 + i * 0.14) +
          Math.sin(x * 0.01 + globalTime * (1.8 + i * 0.3) + i) * 28;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  } else if (scene.motionStyle === 'grid') {
    ctx.strokeStyle = `${scene.secondaryColor}22`;
    ctx.lineWidth = 1;
    const step = 48;
    const shift = (globalTime * 28) % step;
    for (let x = -step; x < w + step; x += step) {
      ctx.beginPath();
      ctx.moveTo(x + shift, 0);
      ctx.lineTo(x + shift, h);
      ctx.stroke();
    }
    for (let y = -step; y < h + step; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y + shift * 0.5);
      ctx.lineTo(w, y + shift * 0.5);
      ctx.stroke();
    }
  } else if (scene.motionStyle === 'rays') {
    ctx.translate(w / 2, h / 2);
    ctx.rotate(globalTime * 0.2);
    for (let i = 0; i < 12; i++) {
      ctx.rotate((Math.PI * 2) / 12);
      ctx.fillStyle = i % 2 === 0 ? `${scene.accentColor}16` : `${scene.secondaryColor}12`;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-22, -Math.max(w, h));
      ctx.lineTo(22, -Math.max(w, h));
      ctx.closePath();
      ctx.fill();
    }
  } else if (scene.motionStyle === 'orbit') {
    for (let i = 1; i <= 4; i++) {
      const r = Math.min(w, h) * (0.14 * i);
      ctx.strokeStyle = `${scene.secondaryColor}28`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(w / 2, h * 0.46, r, 0, Math.PI * 2);
      ctx.stroke();

      const angle = globalTime * (0.9 / i) + i * 1.4;
      const px = w / 2 + Math.cos(angle) * r;
      const py = h * 0.46 + Math.sin(angle) * r;
      ctx.fillStyle = i % 2 === 0 ? scene.accentColor : scene.secondaryColor;
      ctx.beginPath();
      ctx.arc(px, py, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // particles
    for (let i = 0; i < 28; i++) {
      const seed = i * 97.3;
      const px = ((seed * 13 + globalTime * (22 + (i % 5) * 8)) % (w + 40)) - 20;
      const py = ((seed * 7 + Math.sin(globalTime + i) * 30) % h + h) % h;
      const r = 2 + (i % 4) * 1.5;
      ctx.fillStyle = i % 2 === 0 ? `${scene.accentColor}66` : `${scene.secondaryColor}55`;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // 3. Focal geometric art accent
  ctx.save();
  const shapeScale = 0.92 + Math.sin(sceneProgress * Math.PI) * 0.1;
  ctx.translate(w / 2, h * 0.34);
  ctx.scale(shapeScale, shapeScale);
  if (scene.focalShape === 'rings') {
    for (let i = 0; i < 3; i++) {
      ctx.strokeStyle = i === 0 ? scene.accentColor : `${scene.secondaryColor}99`;
      ctx.lineWidth = 3 - i * 0.6;
      ctx.beginPath();
      ctx.ellipse(0, 0, 62 + i * 24, 24 + i * 10, globalTime * 0.5 + i * 0.7, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (scene.focalShape === 'prism') {
    ctx.rotate(globalTime * 0.45);
    ctx.strokeStyle = scene.accentColor;
    ctx.fillStyle = `${scene.accentColor}26`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      const x = Math.cos(a) * 58;
      const y = Math.sin(a) * 58;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (scene.focalShape === 'bars') {
    for (let i = -3; i <= 3; i++) {
      const bh = 28 + Math.abs(Math.sin(globalTime * 2.8 + i * 0.7)) * 68;
      ctx.fillStyle = i % 2 === 0 ? scene.accentColor : scene.secondaryColor;
      ctx.fillRect(i * 20 - 6, -bh / 2, 12, bh);
    }
  } else if (scene.focalShape === 'horizon') {
    const sunGrad = ctx.createLinearGradient(0, -56, 0, 56);
    sunGrad.addColorStop(0, scene.accentColor);
    sunGrad.addColorStop(1, scene.secondaryColor);
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 52, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const orb = ctx.createRadialGradient(-18, -18, 6, 0, 0, 56);
    orb.addColorStop(0, '#FFFFFF');
    orb.addColorStop(0.35, scene.accentColor);
    orb.addColorStop(1, `${scene.secondaryColor}44`);
    ctx.fillStyle = orb;
    ctx.beginPath();
    ctx.arc(0, 0, 54, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 4. Smooth entrance / exit kinetic typography
  const fadeIn = Math.min(1, sceneProgress / 0.16);
  const fadeOut = Math.min(1, (1 - sceneProgress) / 0.14);
  const alpha = Math.max(0, Math.min(fadeIn, fadeOut));
  const slideY = (1 - fadeIn) * 22;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';

  const headlineSize = Math.round(Math.min(w, h) * 0.088);
  ctx.font = `700 ${headlineSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.fillStyle = '#FFFFFF';
  const headlineLines = wrapCanvasText(ctx, scene.headline, w * 0.82);
  let textY = h * 0.56 + slideY;
  for (const line of headlineLines.slice(0, 2)) {
    ctx.fillText(line, w / 2, textY);
    textY += headlineSize * 1.15;
  }

  if (scene.subline) {
    const subSize = Math.round(Math.min(w, h) * 0.042);
    ctx.font = `500 ${subSize}px "DM Sans", system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    const subLines = wrapCanvasText(ctx, scene.subline, w * 0.78);
    for (const line of subLines.slice(0, 2)) {
      ctx.fillText(line, w / 2, textY + 6);
      textY += subSize * 1.3;
    }
  }
  ctx.restore();

  // 5. Bottom scrim + subtitle caption bar
  const scrim = ctx.createLinearGradient(0, h * 0.78, 0, h);
  scrim.addColorStop(0, 'rgba(0,0,0,0)');
  scrim.addColorStop(1, 'rgba(0,0,0,0.72)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, h * 0.78, w, h * 0.22);

  if (scene.captionText) {
    ctx.save();
    ctx.globalAlpha = alpha;
    const capSize = Math.round(Math.min(w, h) * 0.032);
    ctx.font = `500 ${capSize}px "DM Sans", system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.textAlign = 'center';
    const capLines = wrapCanvasText(ctx, scene.captionText, w * 0.86);
    ctx.fillText(capLines[0] || '', w / 2, h - 28);
    ctx.restore();
  }

  // Scene indicator top-right
  ctx.fillStyle = 'rgba(255,255,255,0.68)';
  ctx.font = '600 13px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${sceneIndex + 1} / ${totalScenes}`, w - 22, 28);
}

export function MotionVideoPlayer({ reel }: { reel: GeneratedVideoReel }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [exporting, setExporting] = useState(false);

  const dims = VIDEO_CANVAS_DIMS[reel.aspectRatio] || VIDEO_CANVAS_DIMS['16:9'];
  const totalSec = Math.max(1, reel.totalDurationSec);

  // Locate active scene for any timestamp
  function getSceneAt(t: number): { scene: GeneratedVideoScene; index: number; progress: number } {
    let cursor = 0;
    for (let i = 0; i < reel.scenes.length; i++) {
      const s = reel.scenes[i];
      if (t <= cursor + s.durationSec || i === reel.scenes.length - 1) {
        const local = Math.max(0, Math.min(1, (t - cursor) / Math.max(0.5, s.durationSec)));
        return { scene: s, index: i, progress: local };
      }
      cursor += s.durationSec;
    }
    return { scene: reel.scenes[0], index: 0, progress: 0 };
  }

  // Render single frame whenever paused or scrubbing
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTs = performance.now();
    let elapsed = currentTime;

    const render = (now: number) => {
      if (isPlaying) {
        const dt = Math.min(0.1, (now - lastTs) / 1000);
        lastTs = now;
        elapsed = (elapsed + dt) % totalSec;
        setCurrentTime(elapsed);
      }

      const { scene, index, progress } = getSceneAt(elapsed);
      drawMotionFrame(ctx, dims.w, dims.h, scene, progress, elapsed, index, reel.scenes.length);

      if (isPlaying) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, reel, dims.w, dims.h, totalSec]);

  // Re-draw immediately when user scrubs while paused
  useEffect(() => {
    if (isPlaying) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const { scene, index, progress } = getSceneAt(currentTime);
    drawMotionFrame(ctx, dims.w, dims.h, scene, progress, currentTime, index, reel.scenes.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTime, isPlaying]);

  async function handleExportWebm() {
    const canvas = canvasRef.current;
    if (!canvas || exporting) return;
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) return;

    setExporting(true);
    const prevPlaying = isPlaying;
    setIsPlaying(false);

    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const stream = canvas.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: BlobPart[] = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<void>((resolve) => {
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: 'video/webm' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${reel.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'video-reel'}.webm`;
          a.click();
          URL.revokeObjectURL(url);
          resolve();
        };
      });

      recorder.start();
      const fps = 30;
      const totalFrames = Math.ceil(totalSec * fps);
      for (let f = 0; f <= totalFrames; f++) {
        const t = Math.min(totalSec, f / fps);
        const { scene, index, progress } = getSceneAt(t);
        drawMotionFrame(ctx, dims.w, dims.h, scene, progress, t, index, reel.scenes.length);
        setCurrentTime(t);
        await new Promise((r) => window.setTimeout(r, 1000 / fps));
      }
      recorder.stop();
      await donePromise;
    } finally {
      setExporting(false);
      setIsPlaying(prevPlaying);
    }
  }

  const formatSec = (s: number) => `0:${String(Math.floor(s)).padStart(2, '0')}`;

  return (
    <div className="space-y-2.5 max-w-xl">
      <div
        className={`w-full ${VIDEO_CONTAINER_CLASSES[reel.aspectRatio]} rounded-2xl overflow-hidden border border-[#EAECEF] bg-[#0F172A] relative`}
      >
        <canvas
          ref={canvasRef}
          width={dims.w}
          height={dims.h}
          className="w-full h-full block"
        />

        {/* Clean playback overlay controls */}
        <div className="absolute bottom-3 left-3 right-3 flex items-center gap-2.5 bg-black/55 backdrop-blur-sm rounded-full px-3 py-1.5 text-white text-xs">
          <button
            type="button"
            disabled={exporting}
            onClick={() => setIsPlaying((p) => !p)}
            aria-label={isPlaying ? 'Pause video' : 'Play video'}
            className="w-6 h-6 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            disabled={exporting}
            onClick={() => {
              setCurrentTime(0);
              setIsPlaying(true);
            }}
            aria-label="Restart video"
            className="text-white/80 hover:text-white shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <input
            type="range"
            min={0}
            max={totalSec}
            step={0.1}
            value={currentTime}
            disabled={exporting}
            onChange={(e) => {
              setIsPlaying(false);
              setCurrentTime(Number(e.target.value));
            }}
            aria-label="Video timeline"
            className="flex-1 accent-white h-1 cursor-pointer"
          />

          <span className="font-mono tabular-nums text-[11px] text-white/85 shrink-0">
            {formatSec(currentTime)} / {formatSec(totalSec)}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[#4B5563] min-w-0">
          <Film className="w-3.5 h-3.5 text-[#111827] shrink-0" />
          <span className="font-medium text-[#111827] truncate">{reel.title}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums text-[#6B7280]">
            {reel.aspectRatio} · {reel.scenes.length} scenes
          </span>
        </div>

        <button
          type="button"
          disabled={exporting}
          onClick={handleExportWebm}
          className="inline-flex items-center gap-1 font-medium text-[#111827] hover:underline disabled:opacity-50 shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{exporting ? 'Recording WebM...' : 'Download WebM'}</span>
        </button>
      </div>
    </div>
  );
}
