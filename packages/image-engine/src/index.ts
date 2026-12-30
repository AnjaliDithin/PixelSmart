import crypto from 'node:crypto';
import sharp from 'sharp';
import {
  FitMode,
  ImageFormat,
  RetinaScale,
  TransformParams,
} from '@pixelsmart/shared-types';

/** An error caused by the uploaded file itself. Its message is safe to show to users. */
export class ImageInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageInputError';
  }
}

export const SECURITY_LIMITS = {
  maxFileBytes: 25 * 1024 * 1024, // 25 MB
  maxInputPixels: 40_000_000, // 40 MP anti-decompression-bomb limit
  maxDimension: 12_000,
};

export interface InspectedImage {
  format: string;
  width: number;
  height: number;
  hasAlpha: boolean;
  sizeBytes: number;
  sha256: string;
}

export interface OptimizeOptions {
  format?: ImageFormat;
  quality?: number;
  lossless?: boolean;
  preserveExif?: boolean;
  width?: number;
  height?: number;
  fit?: FitMode;
  dpr?: RetinaScale;
  allowEnlargement?: boolean;
}

export interface OptimizedOutput {
  buffer: Buffer;
  format: ImageFormat;
  width: number;
  height: number;
  sizeBytes: number;
  originalSizeBytes: number;
  savingsBytes: number;
  savingsPercent: number;
  quality: number;
  lossless: boolean;
  dpr: RetinaScale;
}

export interface RetinaGenerationResult {
  variants: OptimizedOutput[];
  warnings: string[];
}

/**
 * Validates raw file signature bytes for JPEG, PNG, WebP, GIF, or AVIF/HEIF.
 */
export function validateImageMagicBytes(buffer: Buffer): boolean {
  if (buffer.length < 12) return false;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return true;
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  // GIF: GIF87a or GIF89a
  const gifSig = buffer.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return true;
  }
  // AVIF / HEIF ISOBMFF: ....ftypavif / ....ftypavis
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return true;
    }
  }
  return false;
}

/**
 * Inspects an image buffer safely with pixel & file-size limits.
 */
export async function inspectImage(buffer: Buffer): Promise<InspectedImage> {
  if (buffer.byteLength === 0) {
    throw new ImageInputError('Image buffer is empty.');
  }
  if (buffer.byteLength > SECURITY_LIMITS.maxFileBytes) {
    throw new ImageInputError(
      `File exceeds maximum allowed size of ${SECURITY_LIMITS.maxFileBytes} bytes.`
    );
  }
  if (!validateImageMagicBytes(buffer)) {
    throw new ImageInputError('Unsupported or invalid image file signature.');
  }

  const metadata = await sharp(buffer, {
    limitInputPixels: SECURITY_LIMITS.maxInputPixels,
    failOn: 'error',
  }).metadata();

  if (!metadata.width || !metadata.height || !metadata.format) {
    throw new ImageInputError('Could not read valid image dimensions or format.');
  }
  if (
    metadata.width > SECURITY_LIMITS.maxDimension ||
    metadata.height > SECURITY_LIMITS.maxDimension
  ) {
    throw new ImageInputError(
      `Image dimensions ${metadata.width}x${metadata.height} exceed ${SECURITY_LIMITS.maxDimension}px limit.`
    );
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    format: metadata.format,
    width: metadata.width,
    height: metadata.height,
    hasAlpha: Boolean(metadata.hasAlpha),
    sizeBytes: buffer.byteLength,
    sha256,
  };
}

function mapSharpFit(fit: FitMode): 'cover' | 'contain' | 'inside' {
  switch (fit) {
    case 'cover':
      return 'cover';
    case 'contain':
      return 'contain';
    case 'inside':
    default:
      return 'inside';
  }
}

/**
 * Optimizes, resizes, and transcodes an image buffer using Sharp/libvips.
 */
export async function optimizeImage(
  buffer: Buffer,
  options: OptimizeOptions = {}
): Promise<OptimizedOutput> {
  const info = await inspectImage(buffer);
  const dpr: RetinaScale = options.dpr ?? 1;
  const quality = Math.min(100, Math.max(1, Math.round(options.quality ?? 80)));
  const lossless = Boolean(options.lossless);
  const preserveExif = Boolean(options.preserveExif);
  const targetFormat: ImageFormat =
    options.format ?? (info.hasAlpha ? 'webp' : 'webp');

  let pipeline = sharp(buffer, {
    limitInputPixels: SECURITY_LIMITS.maxInputPixels,
  }).rotate();

  if (preserveExif) {
    pipeline = pipeline.keepMetadata();
  }

  const targetWidth = options.width ? Math.round(options.width * dpr) : undefined;
  const targetHeight = options.height ? Math.round(options.height * dpr) : undefined;

  if (targetWidth || targetHeight) {
    pipeline = pipeline.resize({
      width: targetWidth,
      height: targetHeight,
      fit: mapSharpFit(options.fit ?? 'inside'),
      withoutEnlargement: !options.allowEnlargement,
    });
  }

  switch (targetFormat) {
    case 'avif':
      // effort 3: ~4× faster than 4 with the same file size.
      pipeline = pipeline.avif({
        quality,
        lossless,
        effort: 3,
      });
      break;
    case 'webp':
      pipeline = pipeline.webp({
        quality,
        lossless,
        effort: 4,
      });
      break;
    case 'png':
      pipeline = pipeline.png({
        compressionLevel: 9,
        palette: !lossless,
        quality: lossless ? 100 : quality,
        effort: 5, // ~2.5× faster than the default 7; graphics stay as small
      });
      break;
    case 'jpeg':
    default:
      // JPEG has no transparency: see-through areas become white, not black.
      pipeline = pipeline.flatten({ background: '#ffffff' }).jpeg({
        quality,
        mozjpeg: true,
      });
      break;
  }

  const { data, info: outInfo } = await pipeline.toBuffer({
    resolveWithObject: true,
  });

  const savingsBytes = info.sizeBytes - data.byteLength;
  const savingsPercent =
    info.sizeBytes > 0
      ? Number(((savingsBytes / info.sizeBytes) * 100).toFixed(2))
      : 0;

  return {
    buffer: data,
    format: targetFormat,
    width: outInfo.width,
    height: outInfo.height,
    sizeBytes: data.byteLength,
    originalSizeBytes: info.sizeBytes,
    savingsBytes,
    savingsPercent,
    quality,
    lossless,
    dpr,
  };
}

/**
 * Generates 1x, 2x, and 3x Retina variants ONLY when the source image has
 * enough pixels to back them without artificial upscaling.
 */
export async function generateRetinaSet(
  buffer: Buffer,
  baseWidth: number,
  options: Omit<OptimizeOptions, 'width' | 'dpr'> = {}
): Promise<RetinaGenerationResult> {
  const info = await inspectImage(buffer);
  const scales: RetinaScale[] = [1, 2, 3];
  const variants: OptimizedOutput[] = [];
  const warnings: string[] = [];

  const effectiveBase = Math.min(baseWidth, info.width);
  if (baseWidth > info.width) {
    warnings.push(
      `Requested 1x width (${baseWidth}px) exceeds source width (${info.width}px); clamped to ${effectiveBase}px.`
    );
  }

  const wanted: RetinaScale[] = [];
  for (const dpr of scales) {
    const neededWidth = effectiveBase * dpr;
    if (dpr > 1 && info.width < neededWidth) {
      warnings.push(
        `Skipped ${dpr}x Retina variant: requires ${neededWidth}px width, but source is ${info.width}px.`
      );
      continue;
    }
    wanted.push(dpr);
  }

  // Encode the sizes at the same time (libvips is thread-safe); order stays 1x, 2x, 3x.
  variants.push(
    ...(await Promise.all(
      wanted.map((dpr) =>
        optimizeImage(buffer, { ...options, width: effectiveBase, dpr, allowEnlargement: false })
      )
    ))
  );

  return { variants, warnings };
}

/**
 * Applies URL-style TransformParams directly to an image buffer.
 */
export async function applyTransformParams(
  buffer: Buffer,
  resolvedFormat: ImageFormat,
  params: TransformParams
): Promise<OptimizedOutput> {
  return optimizeImage(buffer, {
    format: resolvedFormat,
    width: params.w,
    height: params.h,
    quality: params.q,
    fit: params.fit,
    dpr: params.dpr,
    lossless: params.lossless,
    preserveExif: params.preserveExif,
  });
}
