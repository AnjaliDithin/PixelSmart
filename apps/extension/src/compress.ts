import UPNG from 'upng-js';
import encodeAvif from '@jsquash/avif/encode';
import { isSvgFile, optimizeSvg, rasterizeSvg } from './svg';
import { recompressEmbeddedImages } from './svgEmbedded';

export type SameFormat = 'svg' | 'png' | 'jpeg' | 'webp' | 'avif';

export interface CompressResult {
  blob: Blob;
  format: SameFormat;
  width: number;
  height: number;
  /** True when the compressed version was not smaller, so the original is returned. */
  keptOriginal: boolean;
  notes: string[];
}

export function detectFormat(blob: Blob, name = ''): SameFormat | null {
  if (isSvgFile(blob, name)) return 'svg';
  const t = blob.type.toLowerCase();
  const ext = (name.split('?')[0].match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  if (t === 'image/png' || ext === 'png') return 'png';
  if (t === 'image/jpeg' || ext === 'jpg' || ext === 'jpeg') return 'jpeg';
  if (t === 'image/webp' || ext === 'webp') return 'webp';
  if (t === 'image/avif' || ext === 'avif') return 'avif';
  return null;
}

/** Quality → PNG palette size (0 = lossless). 256 colours looks identical for most graphics. */
function pngColors(quality: number): number {
  if (quality >= 95) return 0;
  if (quality >= 75) return 256;
  if (quality >= 55) return 128;
  if (quality >= 35) return 64;
  return 32;
}

async function drawToCanvas(
  blob: Blob,
  scale = 1,
  /** Sharpen strength (0 = off), see clarityAmount(). */
  sharpen = 0
): Promise<{ ctx: CanvasRenderingContext2D; canvas: HTMLCanvasElement }> {
  const bmp = await createImageBitmap(blob);
  try {
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = resizeClear(bmp, w, h, sharpen);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    return { ctx, canvas };
  } finally {
    bmp.close();
  }
}

/** Clarity level from the popup (1, 1.5, 2, 3, 4) → sharpen strength. */
export function clarityAmount(level: number | undefined): number {
  if (!level || level <= 1) return 0;
  if (level <= 1.5) return 0.2;
  if (level <= 2) return 0.35;
  if (level <= 3) return 0.5;
  return 0.7;
}

function newCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/**
 * Resizes to exactly w × h while keeping it as clear as possible.
 * - Enlarging: sharpen at the original size first, then enlarge in ≤2× steps.
 * - Shrinking / same size: shrink in ≤2× steps (less aliasing), then sharpen at the final size.
 * `sharpen` is the clarity strength (0 = none; enlarging always gets a light 0.2).
 */
export function resizeClear(
  source: CanvasImageSource & { width: number; height: number },
  w: number,
  h: number,
  sharpen = 0
): HTMLCanvasElement {
  const enlarging = w > source.width || h > source.height;
  let { canvas: cur, ctx: c0 } = newCanvas(source.width, source.height);
  c0.drawImage(source, 0, 0);

  if (enlarging) {
    sharpenCanvas(c0, cur.width, cur.height, Math.max(sharpen, 0.2));
    while (cur.width < w || cur.height < h) {
      const step = newCanvas(Math.min(w, cur.width * 2), Math.min(h, cur.height * 2));
      step.ctx.drawImage(cur, 0, 0, step.canvas.width, step.canvas.height);
      cur = step.canvas;
    }
  } else {
    while (cur.width / 2 >= w && cur.height / 2 >= h) {
      const step = newCanvas(Math.round(cur.width / 2), Math.round(cur.height / 2));
      step.ctx.drawImage(cur, 0, 0, step.canvas.width, step.canvas.height);
      cur = step.canvas;
    }
  }
  if (cur.width !== w || cur.height !== h) {
    const fin = newCanvas(w, h);
    fin.ctx.drawImage(cur, 0, 0, w, h);
    cur = fin.canvas;
  }
  if (!enlarging && sharpen > 0) {
    const ctx = cur.getContext('2d');
    if (ctx) sharpenCanvas(ctx, w, h, sharpen);
  }
  return cur;
}

/**
 * Light sharpen (3×3 unsharp kernel) to take the softness out of an enlarged image.
 * Alpha is left untouched. Skipped for very large canvases to keep the popup responsive.
 */
export function sharpenCanvas(ctx: CanvasRenderingContext2D, w: number, h: number, amount = 0.3): void {
  if (w < 3 || h < 3 || w * h > 40_000_000) return;
  const img = ctx.getImageData(0, 0, w, h);
  const src = img.data;
  const out = new Uint8ClampedArray(src);
  const center = 1 + 4 * amount;
  const row = w * 4;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * row + x * 4;
      for (let c = 0; c < 3; c++) {
        const k = i + c;
        out[k] = center * src[k] - amount * (src[k - 4] + src[k + 4] + src[k - row] + src[k + row]);
      }
    }
  }
  ctx.putImageData(new ImageData(out, w, h), 0, 0);
}

export type RasterFormat = 'png' | 'jpeg' | 'webp' | 'avif';

/**
 * Encodes a canvas at exactly the chosen quality (never lowered behind the user's back).
 * `pngColorCount` 0 = lossless PNG.
 */
export async function encodeRaster(
  canvas: HTMLCanvasElement,
  format: RasterFormat,
  quality: number,
  pngColorCount = pngColors(quality)
): Promise<Blob> {
  if (format === 'png' || format === 'avif') {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (format === 'png') {
      return new Blob([UPNG.encode([pixels.data.buffer], canvas.width, canvas.height, pngColorCount)], {
        type: 'image/png',
      });
    }
    const buf = await encodeAvif(pixels, { quality: Math.round(quality), speed: 8 });
    return new Blob([buf], { type: 'image/avif' });
  }
  const mime = `image/${format}`;
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(`Could not create ${mime}.`))), mime, quality / 100)
  );
}

/**
 * Compresses an image and keeps its format (SVG stays SVG, PNG stays PNG …).
 * Never returns a bigger file: if compression does not help, the original is kept.
 */
export async function compressSameFormat(
  blob: Blob,
  name: string,
  quality = 80,
  /** Raster only: resize by this factor. SVGs should be scaled with scaleSvg first. */
  scale = 1,
  /** Raster only: clarity sharpen strength (0 = off). */
  sharpen = 0
): Promise<CompressResult> {
  const format = detectFormat(blob, name);
  if (!format) {
    throw new Error('This file type can’t be compressed in its own format. Use Convert to change it to WebP or PNG.');
  }
  const notes: string[] = [];
  let out: Blob;
  let width = 0;
  let height = 0;

  if (format === 'svg') {
    const deep = await recompressEmbeddedImages(await blob.text(), quality);
    if (deep.recompressed > 0) {
      notes.push(
        `Recompressed ${deep.recompressed} picture${deep.recompressed > 1 ? 's' : ''} embedded in this SVG. Lower quality makes it smaller.`
      );
    }
    out = new Blob([optimizeSvg(deep.svg, quality)], { type: 'image/svg+xml' });
    const size = await rasterizeSvg(blob).catch(() => ({ sourceWidth: 0, sourceHeight: 0 }));
    width = size.sourceWidth;
    height = size.sourceHeight;
  } else {
    const { canvas } = await drawToCanvas(blob, scale, sharpen);
    width = canvas.width;
    height = canvas.height;

    const colors = pngColors(quality);
    out = await encodeRaster(canvas, format, quality, colors);
    if (format === 'png' && colors > 0) notes.push(`Reduced to ${colors} colours, keeping transparency.`);
  }

  // A resized raster can't fall back to the original: its size would be wrong.
  if (out.size >= blob.size && (format === 'svg' || (scale === 1 && sharpen === 0))) {
    return {
      blob,
      format,
      width,
      height,
      keptOriginal: true,
      notes: ['This file is already well optimized, so the original was kept. Try a lower quality, or Convert to WebP/AVIF.'],
    };
  }
  return { blob: out, format, width, height, keptOriginal: false, notes };
}
