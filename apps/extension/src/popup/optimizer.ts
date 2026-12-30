import encodeAvif from '@jsquash/avif/encode';
import { zipSync } from 'fflate';
import type { ImageFormat as BaseImageFormat, ProcessingMode } from '@pixelsmart/shared-types';
import { isSvgFile, optimizeSvg, rasterizeSvg, scaleSvg, svgSize } from '../svg';
import { recompressEmbeddedImages } from '../svgEmbedded';
import { clarityAmount, compressSameFormat, encodeRaster, resizeClear } from '../compress';

/** 'original' = compress and keep each file's own format. */
export type ImageFormat = BaseImageFormat | 'svg' | 'original';

export interface ExtensionResultItem {
  id: string;
  name: string;
  originalBytes: number;
  optimizedBytes: number;
  savingsPercent: number;
  width: number;
  height: number;
  format: ImageFormat;
  dataUrl: string;
  bytes: Uint8Array;
  note?: string;
}

export async function compressBlobLocally(
  blob: Blob,
  name: string,
  options: {
    format: ImageFormat;
    quality: number;
    /** Raster inputs only; SVG inputs arrive already scaled. */
    scale?: number;
    /** Raster output only: clarity sharpen strength (0 = off). */
    sharpen?: number;
  }
): Promise<ExtensionResultItem> {
  const svgInput = isSvgFile(blob, name);
  const scale = options.scale && options.scale > 0 ? options.scale : 1;
  const sharpen = options.sharpen ?? 0;

  // SVG is compress-only: SVG files stay SVG (whatever format is picked),
  // and other images are never turned into SVG.
  if (svgInput) {
    let out: string;
    let sourceWidth = 0;
    let sourceHeight = 0;
    let note: string | undefined;
    {
      const deep = await recompressEmbeddedImages(await blob.text(), options.quality);
      if (deep.recompressed > 0) {
        note = `Recompressed ${deep.recompressed} embedded picture${deep.recompressed > 1 ? 's' : ''} as WebP.`;
      }
      out = optimizeSvg(deep.svg, options.quality);
      ({ sourceWidth, sourceHeight } = await rasterizeSvg(blob).catch(() => ({ sourceWidth: 0, sourceHeight: 0 })));
    }
    if (options.format !== 'svg' && options.format !== 'original') {
      note = [note, 'SVG files are only compressed, so this one stays SVG.'].filter(Boolean).join(' ');
    }
    const outBlob = new Blob([out], { type: 'image/svg+xml' });
    return {
      note,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      originalBytes: blob.size,
      optimizedBytes: outBlob.size,
      savingsPercent: blob.size > 0 ? Number((((blob.size - outBlob.size) / blob.size) * 100).toFixed(2)) : 0,
      width: sourceWidth,
      height: sourceHeight,
      format: 'svg',
      dataUrl: URL.createObjectURL(outBlob),
      bytes: new Uint8Array(await outBlob.arrayBuffer()),
    };
  }

  if (options.format === 'svg') throw new Error('Only SVG files can be saved as SVG.');
  const bitmap = await createImageBitmap(blob);
  const targetWidth = Math.max(1, Math.round(bitmap.width * scale));
  const targetHeight = Math.max(1, Math.round(bitmap.height * scale));
  let canvas = resizeClear(bitmap, targetWidth, targetHeight, sharpen);
  bitmap.close();
  // JPEG has no transparency: put see-through areas on white (canvas would make them black).
  if (options.format === 'jpeg') {
    const flat = document.createElement('canvas');
    flat.width = canvas.width;
    flat.height = canvas.height;
    const fctx = flat.getContext('2d');
    if (!fctx) throw new Error('Canvas unavailable.');
    fctx.fillStyle = '#ffffff';
    fctx.fillRect(0, 0, flat.width, flat.height);
    fctx.drawImage(canvas, 0, 0);
    canvas = flat;
  }
  if (options.format === 'original') throw new Error('Same-format compression is handled separately.');
  // Encode at exactly the chosen quality. PNG stays lossless here.
  const outBlob = await encodeRaster(canvas, options.format, options.quality, 0);

  const buffer = new Uint8Array(await outBlob.arrayBuffer());
  const dataUrl = URL.createObjectURL(outBlob);
  const savingsPercent =
    blob.size > 0
      ? Number((((blob.size - outBlob.size) / blob.size) * 100).toFixed(2))
      : 0;

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    originalBytes: blob.size,
    optimizedBytes: outBlob.size,
    savingsPercent,
    width: targetWidth,
    height: targetHeight,
    format: options.format,
    dataUrl,
    bytes: buffer,
  };
}

interface OptimizeOptions {
  mode: ProcessingMode;
  apiBaseUrl: string;
  format: ImageFormat;
  quality: number;
  /** Clarity level: 1, 1.5, 2, 3 or 4. Sharpens; never changes the pixel size. */
  scale?: number;
  /** Exact output size in px (defaults to the original). Aspect ratio is kept. */
  width?: number;
  height?: number;
}

/** Pixel size of an image (SVG: its declared size). */
export async function readImageSize(blob: Blob, name: string): Promise<{ width: number; height: number }> {
  if (isSvgFile(blob, name)) return svgSize(await blob.text());
  const bmp = await createImageBitmap(blob);
  const size = { width: bmp.width, height: bmp.height };
  bmp.close();
  return size;
}

/** Resize factor for one image: custom size ÷ original (1 when no custom size). */
export function resolveFactor(
  src: { width: number; height: number },
  options: { width?: number; height?: number }
): number {
  const fx = options.width && src.width ? options.width / src.width : Infinity;
  const fy = options.height && src.height ? options.height / src.height : Infinity;
  const fit = Math.min(fx, fy);
  return Number.isFinite(fit) && fit > 0 ? fit : 1;
}

export async function optimizeItem(
  blob: Blob,
  name: string,
  options: OptimizeOptions
): Promise<ExtensionResultItem> {
  const isCustom = Boolean(options.width || options.height);
  const sharpen = clarityAmount(options.scale);
  const factor = resolveFactor(isCustom ? await readImageSize(blob, name) : { width: 0, height: 0 }, options);
  if (Math.abs(factor - 1) < 0.001) return optimizeUnscaled(blob, name, options, 1, sharpen);

  const originalBytes = blob.size;
  const svgInput = isSvgFile(blob, name);
  // Vectors are resized by their width/height (stay sharp); rasters are resized while encoding.
  const input = svgInput
    ? new Blob([scaleSvg(await blob.text(), factor)], { type: 'image/svg+xml' })
    : blob;
  const r = await optimizeUnscaled(input, name, options, svgInput ? 1 : factor, sharpen);
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  // e.g. banner-1200x675.webp
  const suffix = isCustom ? `-${r.width}x${r.height}` : '';
  return {
    ...r,
    name: `${base}${suffix}${ext}`,
    originalBytes,
    savingsPercent:
      originalBytes > 0 ? Number((((originalBytes - r.optimizedBytes) / originalBytes) * 100).toFixed(2)) : 0,
  };
}
async function optimizeUnscaled(
  blob: Blob,
  name: string,
  options: OptimizeOptions,
  rasterScale: number,
  sharpen = 0
): Promise<ExtensionResultItem> {
  // Never trace PNG/JPEG/WebP into SVG: with SVG picked, other images keep their own format.
  const rasterAsSvg = options.format === 'svg' && !isSvgFile(blob, name);
  if (options.format === 'original' || rasterAsSvg) {
    const r = await compressSameFormat(blob, name, options.quality, rasterScale, sharpen);
    if (rasterAsSvg) r.notes.unshift('Only SVG files are saved as SVG; this image kept its format.');
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      originalBytes: blob.size,
      optimizedBytes: r.blob.size,
      savingsPercent: blob.size > 0 ? Number((((blob.size - r.blob.size) / blob.size) * 100).toFixed(2)) : 0,
      width: r.width,
      height: r.height,
      format: r.format,
      dataUrl: URL.createObjectURL(r.blob),
      bytes: new Uint8Array(await r.blob.arrayBuffer()),
      note: r.notes[0],
    };
  }

  // SVG work always runs locally — it is fast and keeps vectors private.
  // Resized images run locally too (sharpen-then-enlarge for clarity).
  if (options.mode === 'local' || options.format === 'svg' || isSvgFile(blob, name) || rasterScale !== 1 || sharpen > 0) {
    return await compressBlobLocally(blob, name, {
      format: options.format,
      quality: options.quality,
      scale: rasterScale,
      sharpen,
    });
  }

  const apiBase =
    (options.apiBaseUrl || '').trim().replace(/\/+$/, '') ||
    'https://pixelsmart.vercel.app';
  const form = new FormData();
  form.append('image', blob, name);
  let upRes: Response;
  try {
    upRes = await fetch(`${apiBase}/v1/images/upload`, {
      method: 'POST',
      body: form,
    });
  } catch {
    throw new Error(
      `Cloud API unreachable at ${apiBase}. Switch to Private mode (supports WebP, AVIF, JPEG, PNG offline) and try again.`
    );
  }
  if (!upRes.ok) {
    const errBody = (await upRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Cloud upload failed (HTTP ${upRes.status}).`);
  }
  const uploaded = (await upRes.json()) as { id: string };

  const optRes = await fetch(`${apiBase}/v1/images/optimize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageId: uploaded.id,
      formats: [options.format as BaseImageFormat],
      quality: options.quality,
    }),
  });
  if (!optRes.ok) {
    const errBody = (await optRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Cloud optimization failed (HTTP ${optRes.status}).`);
  }
  const optimized = (await optRes.json()) as {
    originalSize: number;
    variants: Array<{
      format: ImageFormat;
      width: number;
      height: number;
      sizeBytes: number;
      savingsPercent: number;
      url: string;
    }>;
  };
  const v = optimized.variants[0];
  let outBlob: Blob;
  try {
    const binRes = await fetch(`${apiBase}${v.url}`);
    if (!binRes.ok) throw new Error(`Cloud download failed (HTTP ${binRes.status}).`);
    outBlob = await binRes.blob();
  } finally {
    // Privacy: remove the upload from the server as soon as the result is back.
    void fetch(`${apiBase}/v1/images/${encodeURIComponent(uploaded.id)}`, { method: 'DELETE' }).catch(() => undefined);
  }
  const buffer = new Uint8Array(await outBlob.arrayBuffer());

  return {
    id: uploaded.id,
    name,
    originalBytes: optimized.originalSize,
    optimizedBytes: v.sizeBytes,
    savingsPercent: v.savingsPercent,
    width: v.width,
    height: v.height,
    format: v.format,
    dataUrl: URL.createObjectURL(outBlob),
    bytes: buffer,
  };
}

export function createZipArchive(items: ExtensionResultItem[]): Blob {
  const files: Record<string, Uint8Array> = {};
  items.forEach((item, idx) => {
    const base = item.name.replace(/\.[^.]+$/, '') || `image-${idx + 1}`;
    files[`${base}.${item.format}`] = item.bytes;
  });
  const zipped = zipSync(files, { level: 6 });
  return new Blob([zipped], { type: 'application/zip' });
}
