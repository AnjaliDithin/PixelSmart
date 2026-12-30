import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  ImageFormat,
  ImageRecord,
  ImageVariantRecord,
  ProcessingMode,
  RetinaScale,
  UsageSummary,
  WebsiteRecord,
} from '@pixelsmart/shared-types';
import { ImageStore } from './store.js';

const BUCKET = 'pixelsmart-images';

export class SupabaseStore implements ImageStore {
  private readonly client: SupabaseClient;
  private transformationsCount = 0;
  private failedJobs = 0;

  constructor(supabaseUrl: string, supabaseSecretKey: string) {
    this.client = createClient(supabaseUrl, supabaseSecretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async init(): Promise<void> {
    const { error } = await this.client.from('images').select('id').limit(1);
    if (error) {
      throw new Error(`Supabase connection check failed: ${error.message}`);
    }
  }

  async saveOriginal(id: string, buffer: Buffer, record: ImageRecord): Promise<void> {
    const storageKey = `originals/${id}`;
    const { error: uploadErr } = await this.client.storage
      .from(BUCKET)
      .upload(storageKey, buffer, {
        contentType: `image/${record.originalFormat === 'jpg' ? 'jpeg' : record.originalFormat}`,
        upsert: true,
      });
    if (uploadErr) {
      throw new Error(`Supabase storage upload failed: ${uploadErr.message}`);
    }

    const { error: dbErr } = await this.client.from('images').insert({
      id: record.id,
      website_id: record.websiteId ?? null,
      storage_key: storageKey,
      original_name: record.originalName,
      original_format: record.originalFormat,
      original_width: record.originalWidth,
      original_height: record.originalHeight,
      original_size_bytes: record.originalSize,
      has_alpha: record.hasAlpha,
      sha256: record.sha256,
      status: record.status,
      processing_mode: record.processingMode,
      warnings: record.warnings ?? [],
    });
    if (dbErr) {
      throw new Error(`Supabase insert image failed: ${dbErr.message}`);
    }
  }

  async readOriginal(id: string): Promise<Buffer | null> {
    const { data, error } = await this.client.storage
      .from(BUCKET)
      .download(`originals/${id}`);
    if (error || !data) return null;
    return Buffer.from(await data.arrayBuffer());
  }

  async saveVariantBuffer(
    cacheKey: string,
    buffer: Buffer,
    contentType = 'application/octet-stream'
  ): Promise<void> {
    const { error } = await this.client.storage
      .from(BUCKET)
      .upload(`cache/${cacheKey}`, buffer, { contentType, upsert: true });
    if (error) {
      throw new Error(`Supabase variant upload failed: ${error.message}`);
    }
  }

  async readVariantBuffer(cacheKey: string): Promise<Buffer | null> {
    const { data, error } = await this.client.storage
      .from(BUCKET)
      .download(`cache/${cacheKey}`);
    if (error || !data) return null;
    return Buffer.from(await data.arrayBuffer());
  }

  private mapImageRow(row: Record<string, unknown>, variants: ImageVariantRecord[]): ImageRecord {
    return {
      id: String(row.id),
      websiteId: row.website_id ? String(row.website_id) : undefined,
      originalName: String(row.original_name),
      originalFormat: String(row.original_format),
      originalWidth: Number(row.original_width),
      originalHeight: Number(row.original_height),
      originalSize: Number(row.original_size_bytes),
      hasAlpha: Boolean(row.has_alpha),
      sha256: String(row.sha256),
      status: row.status as ImageRecord['status'],
      processingMode: (row.processing_mode as ProcessingMode) || 'cloud',
      createdAt: String(row.created_at),
      warnings: Array.isArray(row.warnings) ? (row.warnings as string[]) : [],
      variants,
    };
  }

  private mapVariantRow(row: Record<string, unknown>): ImageVariantRecord {
    return {
      id: String(row.id),
      imageId: String(row.image_id),
      format: row.format as ImageFormat,
      width: Number(row.width),
      height: Number(row.height),
      dpr: Number(row.dpr) as RetinaScale,
      sizeBytes: Number(row.size_bytes),
      quality: Number(row.quality),
      lossless: Boolean(row.lossless),
      savingsPercent: Number(row.savings_percent),
      cacheKey: String(row.cache_key),
      url: row.url ? String(row.url) : undefined,
    };
  }

  async getImage(id: string): Promise<ImageRecord | undefined> {
    const { data: row, error } = await this.client
      .from('images')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error || !row) return undefined;

    const { data: vRows } = await this.client
      .from('image_variants')
      .select('*')
      .eq('image_id', id);

    const variants = (vRows ?? []).map((v) => this.mapVariantRow(v));
    return this.mapImageRow(row, variants);
  }

  async listImages(): Promise<ImageRecord[]> {
    const { data: rows } = await this.client
      .from('images')
      .select('*, image_variants(*)')
      .order('created_at', { ascending: false })
      .limit(200);

    return (rows ?? []).map((row) => {
      const rawVariants = Array.isArray(row.image_variants)
        ? (row.image_variants as Record<string, unknown>[])
        : [];
      return this.mapImageRow(
        row,
        rawVariants.map((v) => this.mapVariantRow(v))
      );
    });
  }

  async updateImageVariants(
    id: string,
    variants: ImageVariantRecord[],
    warnings?: string[]
  ): Promise<ImageRecord | undefined> {
    if (variants.length > 0) {
      const rows = variants.map((v) => ({
        id: v.id,
        image_id: id,
        storage_key: `cache/${v.cacheKey}`,
        cache_key: v.cacheKey,
        format: v.format,
        width: v.width,
        height: v.height,
        dpr: v.dpr,
        quality: v.quality,
        lossless: v.lossless,
        size_bytes: v.sizeBytes,
        savings_percent: v.savingsPercent,
        url: v.url ?? null,
      }));
      const { error: varErr } = await this.client
        .from('image_variants')
        .upsert(rows, { onConflict: 'cache_key' });
      if (varErr) {
        throw new Error(`Supabase upsert variants failed: ${varErr.message}`);
      }
    }

    const { error: imgErr } = await this.client
      .from('images')
      .update({ status: 'optimized', warnings: warnings ?? [] })
      .eq('id', id);
    if (imgErr) {
      throw new Error(`Supabase update image status failed: ${imgErr.message}`);
    }

    this.transformationsCount += variants.length;
    return this.getImage(id);
  }

  async incrementTransformations(count = 1): Promise<void> {
    this.transformationsCount += count;
  }

  async recordFailure(): Promise<void> {
    this.failedJobs += 1;
  }

  async deleteImage(id: string): Promise<boolean> {
    const existing = await this.getImage(id);
    if (!existing) return false;
    const keys = [`originals/${id}`, ...existing.variants.map((v) => `cache/${v.cacheKey}`)];
    await this.client.storage.from(BUCKET).remove(keys);
    await this.client.from('images').delete().eq('id', id);
    return true;
  }

  async listWebsites(): Promise<WebsiteRecord[]> {
    const { data } = await this.client
      .from('websites')
      .select('*')
      .order('created_at', { ascending: false });
    return (data ?? []).map((w) => ({
      id: String(w.id),
      domain: String(w.domain),
      platform: w.platform as WebsiteRecord['platform'],
      verified: Boolean(w.verified),
      processingMode: w.processing_mode as ProcessingMode,
      createdAt: String(w.created_at),
    }));
  }

  async addWebsite(site: WebsiteRecord): Promise<WebsiteRecord> {
    const { error } = await this.client.from('websites').insert({
      id: site.id,
      domain: site.domain,
      platform: site.platform,
      verified: site.verified,
      processing_mode: site.processingMode,
      created_at: site.createdAt,
    });
    if (error) {
      throw new Error(`Supabase insert website failed: ${error.message}`);
    }
    return site;
  }

  async getUsage(): Promise<UsageSummary> {
    const images = await this.listImages();
    const optimized = images.filter((i) => i.status === 'optimized');
    const originalTotalBytes = images.reduce((sum, i) => sum + i.originalSize, 0);
    const optimizedTotalBytes = images.reduce((sum, i) => {
      if (i.variants.length === 0) return sum + i.originalSize;
      return sum + Math.min(...i.variants.map((v) => v.sizeBytes));
    }, 0);
    const bytesSaved = Math.max(0, originalTotalBytes - optimizedTotalBytes);
    const averageSavingsPercent =
      originalTotalBytes > 0
        ? Number(((bytesSaved / originalTotalBytes) * 100).toFixed(2))
        : 0;

    return {
      totalImages: images.length,
      optimizedImages: optimized.length,
      failedJobs: this.failedJobs,
      originalTotalBytes,
      optimizedTotalBytes,
      bytesSaved,
      averageSavingsPercent,
      transformationsCount: this.transformationsCount,
    };
  }
}
