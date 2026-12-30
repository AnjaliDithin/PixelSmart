import encodeAvif from '@jsquash/avif/encode';
import { isSvgFile, optimizeSvg, rasterizeSvg } from './svg';
import { recompressEmbeddedImages } from './svgEmbedded';
import { clarityAmount, fitFactor, resizeClear, scaleSvg, svgSize, targetSize } from './resize';

export type LocalFormat = 'avif' | 'webp' | 'jpeg' | 'png' | 'svg';

export interface LocalOptimizedVariant {
  format: LocalFormat;
  width: number;
  height: number;
  sizeBytes: number;
  savingsPercent: number;
  url: string;
  blob: Blob;
}

function percentSaved(before: number, after: number): number {
  return before > 0 ? Number((((before - after) / before) * 100).toFixed(2)) : 0;
}

export async function optimizeInBrowser(
  file: File,
  options: {
    format: LocalFormat;
    quality: number;
    /** Exact output size (either may be empty; aspect ratio is kept). Default: original. */
    width?: number;
    height?: number;
    /** Clarity level 1–4: sharpening, never changes the pixel size. */
    clarity?: number;
    lossless?: boolean;
  }
): Promise<{
  originalWidth: number;
  originalHeight: number;
  originalUrl: string;
  variant: LocalOptimizedVariant;
  notes?: string[];
}> {
  const originalUrl = URL.createObjectURL(file);
  const svgInput = isSvgFile(file, file.name);
  const custom = { width: options.width, height: options.height };
  const sharpen = clarityAmount(options.clarity);

  // SVG is compress-only: SVG stays SVG, other images never become SVG.
  if (options.format === 'svg' && !svgInput) throw new Error('Only SVG files can be saved as SVG.');
  if (svgInput && options.format !== 'svg') throw new Error('SVG files can only be compressed, not converted.');
  if (options.format === 'svg') {
    let svgText: string;
    let sourceWidth = 0;
    let sourceHeight = 0;
    const notes: string[] = [];
    {
      const deep = await recompressEmbeddedImages(await file.text(), options.quality);
      if (deep.recompressed > 0) {
        notes.push(
          `Found ${deep.images} embedded picture${deep.images > 1 ? 's' : ''} inside this SVG and recompressed ${deep.recompressed} as WebP. Lower quality makes it smaller.`
        );
      } else if (deep.images > 0) {
        notes.push('This SVG contains an embedded picture that is already well compressed.');
      }
      const src = svgSize(deep.svg);
      const f = fitFactor(src, custom);
      svgText = optimizeSvg(scaleSvg(deep.svg, f), options.quality);
      sourceWidth = Math.round(src.width * f);
      sourceHeight = Math.round(src.height * f);
    }
    const out = new Blob([svgText], { type: 'image/svg+xml' });
    return {
      originalWidth: sourceWidth,
      originalHeight: sourceHeight,
      originalUrl,
      variant: {
        format: 'svg',
        width: sourceWidth,
        height: sourceHeight,
        sizeBytes: out.size,
        savingsPercent: percentSaved(file.size, out.size),
        url: URL.createObjectURL(out),
        blob: out,
      },
      notes,
    };
  }

  let canvas: HTMLCanvasElement;
  let originalWidth: number;
  let originalHeight: number;

  if (svgInput) {
    // Vectors redraw sharply at any size.
    const size = targetSize(svgSize(await file.text()), custom);
    const r = await rasterizeSvg(file, size.width);
    canvas = r.canvas;
    originalWidth = r.sourceWidth;
    originalHeight = r.sourceHeight;
  } else {
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(file);
    } catch {
      throw new Error('This image could not be opened in the browser.');
    }
    originalWidth = bmp.width;
    originalHeight = bmp.height;
    const size = targetSize(bmp, custom);
    canvas = resizeClear(bmp, size.width, size.height, sharpen);
    bmp.close();
  }

  let ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  const notes: string[] = [];

  // JPEG has no transparency: put see-through areas on white (canvas would make them black).
  if (options.format === 'jpeg') {
    const flat = document.createElement('canvas');
    flat.width = canvas.width;
    flat.height = canvas.height;
    const fctx = flat.getContext('2d');
    if (!fctx) throw new Error('Canvas 2D context unavailable.');
    fctx.fillStyle = '#ffffff';
    fctx.fillRect(0, 0, flat.width, flat.height);
    fctx.drawImage(canvas, 0, 0);
    canvas = flat;
    ctx = fctx;
  }

  // Lossless: WebP at quality 1.0 is encoded losslessly by the browser; PNG is always lossless.
  let encodeQuality = options.quality / 100;
  if (options.lossless && options.format === 'webp') encodeQuality = 1;
  if (options.lossless && options.format === 'jpeg') {
    encodeQuality = 1;
    notes.push('JPEG can’t be lossless, so the highest quality was used. Pick WebP or PNG for lossless.');
  }

  let blob: Blob;
  if (options.format === 'avif') {
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const avifBuffer = await encodeAvif(imageData, {
      quality: Math.round(options.quality),
      lossless: Boolean(options.lossless),
      speed: 8,
    });
    blob = new Blob([avifBuffer], { type: 'image/avif' });
  } else {
    const mime = `image/${options.format}`;
    blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error(`Your browser could not create ${mime}.`))),
        mime,
        encodeQuality
      );
    });
  }

  return {
    originalWidth,
    originalHeight,
    originalUrl,
    variant: {
      format: options.format,
      width: canvas.width,
      height: canvas.height,
      sizeBytes: blob.size,
      savingsPercent: percentSaved(file.size, blob.size),
      url: URL.createObjectURL(blob),
      blob,
    },
    notes,
  };
}
