import UPNG from 'upng-js';
import encodeAvif from '@jsquash/avif/encode';
import { isSvgFile, optimizeSvg, rasterizeSvg } from './svg';
import { recompressEmbeddedImages } from './svgEmbedded';
import { clarityAmount, fitFactor, resizeClear, scaleSvg, svgSize } from './resize';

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
  size: { width?: number; height?: number },
  sharpen: number
): Promise<{ ctx: CanvasRenderingContext2D; canvas: HTMLCanvasElement }> {
  const bmp = await createImageBitmap(blob);
  try {
    const f = fitFactor(bmp, size);
    const canvas = resizeClear(
      bmp,
      Math.max(1, Math.round(bmp.width * f)),
      Math.max(1, Math.round(bmp.height * f)),
      sharpen
    );
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    return { ctx, canvas };
  } finally {
    bmp.close();
  }
}

/**
 * Compresses an image and keeps its format (SVG stays SVG, PNG stays PNG …).
 * Never returns a bigger file: if compression does not help, the original is kept.
 */
export async function compressSameFormat(
  blob: Blob,
  name: string,
  quality = 80,
  /** Exact output size (either may be empty; aspect ratio kept) and clarity level 1–4. */
  resize: { width?: number; height?: number; clarity?: number } = {}
): Promise<CompressResult> {
  const size = { width: resize.width, height: resize.height };
  const sharpen = clarityAmount(resize.clarity);
  const resized = Boolean(size.width || size.height) || sharpen > 0;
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
    const src = svgSize(deep.svg);
    const f = fitFactor(src, size);
    out = new Blob([optimizeSvg(scaleSvg(deep.svg, f), quality)], { type: 'image/svg+xml' });
    width = Math.round(src.width * f);
    height = Math.round(src.height * f);
  } else {
    const { ctx, canvas } = await drawToCanvas(blob, size, sharpen);
    width = canvas.width;
    height = canvas.height;

    if (format === 'png') {
      const rgba = ctx.getImageData(0, 0, width, height).data.buffer;
      const cnum = pngColors(quality);
      out = new Blob([UPNG.encode([rgba], width, height, cnum)], { type: 'image/png' });
      if (cnum > 0) notes.push(`Reduced to ${cnum} colours, keeping transparency.`);
    } else if (format === 'avif') {
      const buf = await encodeAvif(ctx.getImageData(0, 0, width, height), { quality: Math.round(quality), speed: 8 });
      out = new Blob([buf], { type: 'image/avif' });
    } else {
      const mime = `image/${format}`;
      out = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(`Could not create ${mime}.`))), mime, quality / 100)
      );
    }
  }

  // A resized/sharpened image can't fall back to the original: it would undo the change.
  if (out.size >= blob.size && !resized) {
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
