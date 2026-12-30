import {
  buildTransformUrl,
  ImageRecord,
  TransformParams,
} from '@pixelsmart/shared-types';

export class PixelSmartClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey?: string
  ) {}

  url(imageId: string, params: TransformParams = {}): string {
    return buildTransformUrl(`${this.baseUrl.replace(/\/+$/, '')}/v1/cdn`, imageId, params);
  }

  async getImage(imageId: string): Promise<ImageRecord> {
    const res = await fetch(`${this.baseUrl.replace(/\/+$/, '')}/v1/images/${imageId}`, {
      headers: this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : undefined,
    });
    if (!res.ok) throw new Error(`PixelSmart API error (${res.status})`);
    return (await res.json()) as ImageRecord;
  }
}

/**
 * Custom loader compatible with Next.js <Image loader={...} />
 */
export function pixelSmartNextLoader(cdnBaseUrl: string) {
  return ({
    src,
    width,
    quality,
  }: {
    src: string;
    width: number;
    quality?: number;
  }): string => {
    const cleanId = src.replace(/^\/+/, '');
    return buildTransformUrl(cdnBaseUrl, cleanId, {
      w: width,
      q: quality ?? 80,
      format: 'auto',
    });
  };
}

/**
 * Generates a responsive <picture> HTML string with AVIF, WebP, and fallback.
 */
export function buildPictureMarkup(
  cdnBaseUrl: string,
  imageId: string,
  options: { width: number; height: number; alt: string; quality?: number }
): string {
  const q = options.quality ?? 80;
  const avif1x = buildTransformUrl(cdnBaseUrl, imageId, { w: options.width, q, format: 'avif', dpr: 1 });
  const avif2x = buildTransformUrl(cdnBaseUrl, imageId, { w: options.width, q, format: 'avif', dpr: 2 });
  const webp1x = buildTransformUrl(cdnBaseUrl, imageId, { w: options.width, q, format: 'webp', dpr: 1 });
  const webp2x = buildTransformUrl(cdnBaseUrl, imageId, { w: options.width, q, format: 'webp', dpr: 2 });
  const fallback = buildTransformUrl(cdnBaseUrl, imageId, { w: options.width, q, format: 'jpeg', dpr: 1 });

  return `<picture>
  <source type="image/avif" srcset="${avif1x} 1x, ${avif2x} 2x" />
  <source type="image/webp" srcset="${webp1x} 1x, ${webp2x} 2x" />
  <img src="${fallback}" width="${options.width}" height="${options.height}" alt="${options.alt.replace(/"/g, '&quot;')}" loading="lazy" />
</picture>`;
}
