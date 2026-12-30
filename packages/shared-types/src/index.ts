export type ImageFormat = 'avif' | 'webp' | 'jpeg' | 'png';
export type RequestedFormat = ImageFormat | 'auto';
export type FitMode = 'cover' | 'contain' | 'inside';
export type ProcessingMode = 'local' | 'cloud';
export type RetinaScale = 1 | 2 | 3;

export interface OptimizationProfile {
  id: string;
  name: string;
  description: string;
  format: RequestedFormat;
  quality: number;
  lossless: boolean;
  preserveExif: boolean;
  generateRetina: boolean;
  maxWidth?: number;
  maxHeight?: number;
  fit: FitMode;
}

export const DEFAULT_PROFILES: Record<string, OptimizationProfile> = {
  balanced: {
    id: 'balanced',
    name: 'Balanced Web',
    description: 'Best balance between file size and crisp visual fidelity.',
    format: 'auto',
    quality: 80,
    lossless: false,
    preserveExif: false,
    generateRetina: true,
    fit: 'inside',
  },
  maximum: {
    id: 'maximum',
    name: 'Maximum Savings',
    description: 'Aggressive compression for thumbnails, feeds, and fast LCP.',
    format: 'avif',
    quality: 65,
    lossless: false,
    preserveExif: false,
    generateRetina: false,
    fit: 'inside',
  },
  lossless: {
    id: 'lossless',
    name: 'Archival Lossless',
    description: 'Zero-loss pixel preservation with optional EXIF retention.',
    format: 'webp',
    quality: 100,
    lossless: true,
    preserveExif: true,
    generateRetina: true,
    fit: 'inside',
  },
  ecommerce: {
    id: 'ecommerce',
    name: 'E-Commerce Retina',
    description: 'Product photography with 1x/2x/3x DPR variants when source allows.',
    format: 'webp',
    quality: 84,
    lossless: false,
    preserveExif: false,
    generateRetina: true,
    maxWidth: 1600,
    fit: 'inside',
  },
};

export interface TransformParams {
  w?: number;
  h?: number;
  q?: number;
  format?: RequestedFormat;
  fit?: FitMode;
  dpr?: RetinaScale;
  lossless?: boolean;
  preserveExif?: boolean;
}

export interface ImageVariantRecord {
  id: string;
  imageId: string;
  format: ImageFormat;
  width: number;
  height: number;
  dpr: RetinaScale;
  sizeBytes: number;
  quality: number;
  lossless: boolean;
  savingsPercent: number;
  cacheKey: string;
  url?: string;
}

export interface ImageRecord {
  id: string;
  websiteId?: string;
  originalName: string;
  originalFormat: string;
  originalWidth: number;
  originalHeight: number;
  originalSize: number;
  hasAlpha: boolean;
  sha256: string;
  status: 'uploaded' | 'optimized' | 'failed';
  processingMode: ProcessingMode;
  createdAt: string;
  variants: ImageVariantRecord[];
  warnings?: string[];
}

export interface CompareResponse {
  imageId: string;
  original: {
    format: string;
    width: number;
    height: number;
    sizeBytes: number;
    url: string;
  };
  variants: Array<
    ImageVariantRecord & {
      url: string;
    }
  >;
  bestVariant: (ImageVariantRecord & { url: string }) | null;
}

export interface UsageSummary {
  totalImages: number;
  optimizedImages: number;
  failedJobs: number;
  originalTotalBytes: number;
  optimizedTotalBytes: number;
  bytesSaved: number;
  averageSavingsPercent: number;
  transformationsCount: number;
}

export interface WebsiteRecord {
  id: string;
  domain: string;
  platform: 'wordpress' | 'shopify' | 'nextjs' | 'astro' | 'laravel' | 'figma' | 'html';
  verified: boolean;
  processingMode: ProcessingMode;
  createdAt: string;
}

/**
 * Selects optimal image format based on browser Accept header and transparency.
 */
export function negotiateFormat(
  requested: RequestedFormat | undefined,
  acceptHeader: string | undefined,
  hasAlpha: boolean
): ImageFormat {
  if (requested && requested !== 'auto') {
    return requested;
  }

  const accept = (acceptHeader || '').toLowerCase();
  if (accept.includes('image/avif')) {
    return 'avif';
  }
  if (accept.includes('image/webp')) {
    return 'webp';
  }
  return hasAlpha ? 'png' : 'jpeg';
}

/**
 * Produces a deterministic canonical key for CDN/disk variant caching.
 */
export function canonicalizeTransformParams(
  imageId: string,
  resolvedFormat: ImageFormat,
  params: TransformParams
): string {
  const w = params.w ? Math.round(params.w) : 'auto';
  const h = params.h ? Math.round(params.h) : 'auto';
  const q = params.q ? Math.min(100, Math.max(1, Math.round(params.q))) : 80;
  const fit = params.fit ?? 'inside';
  const dpr = params.dpr ?? 1;
  const lossless = params.lossless ? '1' : '0';
  return `${imageId}__f-${resolvedFormat}__w-${w}__h-${h}__q-${q}__fit-${fit}__dpr-${dpr}__ll-${lossless}`;
}

/**
 * Builds a PixelSmart CDN transformation URL.
 */
export function buildTransformUrl(
  baseUrl: string,
  imageId: string,
  params: TransformParams = {}
): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const search = new URLSearchParams();
  if (params.w) search.set('w', String(Math.round(params.w)));
  if (params.h) search.set('h', String(Math.round(params.h)));
  if (params.q) search.set('q', String(Math.round(params.q)));
  if (params.format) search.set('format', params.format);
  if (params.fit) search.set('fit', params.fit);
  if (params.dpr && params.dpr !== 1) search.set('dpr', String(params.dpr));
  if (params.lossless) search.set('lossless', 'true');
  const qs = search.toString();
  return `${cleanBase}/${encodeURIComponent(imageId)}${qs ? `?${qs}` : ''}`;
}

/**
 * Generates an HTML srcset string for verified Retina variants.
 */
export function buildSrcSet(
  variants: Array<{ url: string; dpr: RetinaScale }>
): string {
  return [...variants]
    .sort((a, b) => a.dpr - b.dpr)
    .map((v) => `${v.url} ${v.dpr}x`)
    .join(', ');
}
