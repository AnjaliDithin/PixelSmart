/**
 * Exact-size resizing with "clarity" sharpening.
 * Kept in step with apps/extension/src/compress.ts (resizeClear, clarityAmount).
 */
import { isSvgFile, readSize } from './svg';

/** Clarity levels shown in the UI. Sharpening only: never changes the pixel size. */
export const CLARITY_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1, label: '1x (normal)' },
  { value: 1.5, label: '1.5x' },
  { value: 2, label: '2x' },
  { value: 3, label: '3x' },
  { value: 4, label: '4x (max)' },
];

/** Clarity level (1, 1.5, 2, 3, 4) → sharpen strength. */
export function clarityAmount(level: number | undefined): number {
  if (!level || level <= 1) return 0;
  if (level <= 1.5) return 0.2;
  if (level <= 2) return 0.35;
  if (level <= 3) return 0.5;
  return 0.7;
}

/** Resize factor for one image: custom size ÷ original (1 when no custom size). Aspect ratio is kept. */
export function fitFactor(
  src: { width: number; height: number },
  size: { width?: number; height?: number }
): number {
  const fx = size.width && src.width ? size.width / src.width : Infinity;
  const fy = size.height && src.height ? size.height / src.height : Infinity;
  const f = Math.min(fx, fy);
  return Number.isFinite(f) && f > 0 ? f : 1;
}

/** Output size for an image with the given custom width/height (either may be empty). */
export function targetSize(
  src: { width: number; height: number },
  size: { width?: number; height?: number }
): { width: number; height: number } {
  const f = fitFactor(src, size);
  return { width: Math.max(1, Math.round(src.width * f)), height: Math.max(1, Math.round(src.height * f)) };
}

/** Parses a width/height box: a whole number of px, or undefined when empty/invalid. */
export function parsePx(v: string): number | undefined {
  const n = Math.round(Number(v));
  return v.trim() && Number.isFinite(n) && n >= 1 && n <= 16000 ? n : undefined;
}

/** An SVG's display size in px. */
export function svgSize(text: string): { width: number; height: number } {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const el = doc.documentElement;
  if (!el || el.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) {
    return { width: 0, height: 0 };
  }
  const { width, height } = readSize(el);
  return { width: Math.round(width), height: Math.round(height) };
}

/** Multiplies an SVG's display size by `scale` (stays a vector, so stays sharp). */
export function scaleSvg(text: string, scale: number): string {
  if (!scale || Math.abs(scale - 1) < 0.001) return text;
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const el = doc.documentElement;
  if (!el || el.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) return text;
  const { width, height } = readSize(el);
  if (!el.getAttribute('viewBox')) el.setAttribute('viewBox', `0 0 ${width} ${height}`);
  el.setAttribute('width', String(Math.round(width * scale)));
  el.setAttribute('height', String(Math.round(height * scale)));
  return new XMLSerializer().serializeToString(el);
}

/** Pixel size of any supported image (SVG: its declared size). */
export async function readImageSize(blob: Blob, name: string): Promise<{ width: number; height: number }> {
  if (isSvgFile(blob, name)) return svgSize(await blob.text());
  const bmp = await createImageBitmap(blob);
  const size = { width: bmp.width, height: bmp.height };
  bmp.close();
  return size;
}

/**
 * 3×3 unsharp sharpen. Alpha untouched. Skipped for huge canvases to stay responsive.
 */
export function sharpenCanvas(ctx: CanvasRenderingContext2D, w: number, h: number, amount = 0.3): void {
  if (amount <= 0 || w < 3 || h < 3 || w * h > 40_000_000) return;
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
