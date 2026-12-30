import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ImageRecord,
  ImageVariantRecord,
  UsageSummary,
  WebsiteRecord,
} from '@pixelsmart/shared-types';

export interface ImageStore {
  init(): Promise<void>;
  saveOriginal(id: string, buffer: Buffer, record: ImageRecord): Promise<void>;
  readOriginal(id: string): Promise<Buffer | null>;
  saveVariantBuffer(cacheKey: string, buffer: Buffer, contentType?: string): Promise<void>;
  readVariantBuffer(cacheKey: string): Promise<Buffer | null>;
  getImage(id: string): Promise<ImageRecord | undefined>;
  listImages(): Promise<ImageRecord[]>;
  updateImageVariants(
    id: string,
    variants: ImageVariantRecord[],
    warnings?: string[]
  ): Promise<ImageRecord | undefined>;
  incrementTransformations(count?: number): Promise<void>;
  recordFailure(): Promise<void>;
  deleteImage(id: string): Promise<boolean>;
  listWebsites(): Promise<WebsiteRecord[]>;
  addWebsite(site: WebsiteRecord): Promise<WebsiteRecord>;
  getUsage(): Promise<UsageSummary>;
}

interface StoreState {
  images: Record<string, ImageRecord>;
  websites: Record<string, WebsiteRecord>;
  transformationsCount: number;
  failedJobs: number;
}

export class LocalStore implements ImageStore {
  private readonly rootDir: string;
  private readonly originalsDir: string;
  private readonly cacheDir: string;
  private readonly dbFile: string;
  private state: StoreState = {
    images: {},
    websites: {},
    transformationsCount: 0,
    failedJobs: 0,
  };

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.originalsDir = path.join(rootDir, 'originals');
    this.cacheDir = path.join(rootDir, 'cache');
    this.dbFile = path.join(rootDir, 'metadata.json');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.originalsDir, { recursive: true });
    await fs.mkdir(this.cacheDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.dbFile, 'utf8');
      this.state = JSON.parse(raw) as StoreState;
    } catch {
      await this.persist();
    }
  }

  private async persist(): Promise<void> {
    await fs.writeFile(this.dbFile, JSON.stringify(this.state, null, 2), 'utf8');
  }

  async saveOriginal(id: string, buffer: Buffer, record: ImageRecord): Promise<void> {
    await fs.writeFile(path.join(this.originalsDir, id), buffer);
    this.state.images[id] = record;
    await this.persist();
  }

  async readOriginal(id: string): Promise<Buffer | null> {
    try {
      return await fs.readFile(path.join(this.originalsDir, id));
    } catch {
      return null;
    }
  }

  async saveVariantBuffer(cacheKey: string, buffer: Buffer): Promise<void> {
    await fs.writeFile(path.join(this.cacheDir, cacheKey), buffer);
  }

  async readVariantBuffer(cacheKey: string): Promise<Buffer | null> {
    try {
      return await fs.readFile(path.join(this.cacheDir, cacheKey));
    } catch {
      return null;
    }
  }

  async getImage(id: string): Promise<ImageRecord | undefined> {
    return this.state.images[id];
  }

  async listImages(): Promise<ImageRecord[]> {
    return Object.values(this.state.images).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }

  async updateImageVariants(
    id: string,
    variants: ImageVariantRecord[],
    warnings?: string[]
  ): Promise<ImageRecord | undefined> {
    const img = this.state.images[id];
    if (!img) return undefined;
    img.variants = variants;
    img.status = 'optimized';
    img.warnings = warnings;
    this.state.transformationsCount += variants.length;
    await this.persist();
    return img;
  }

  async incrementTransformations(count = 1): Promise<void> {
    this.state.transformationsCount += count;
    await this.persist();
  }

  async recordFailure(): Promise<void> {
    this.state.failedJobs += 1;
    await this.persist();
  }

  async deleteImage(id: string): Promise<boolean> {
    const img = this.state.images[id];
    if (!img) return false;
    await fs.rm(path.join(this.originalsDir, id), { force: true });
    for (const v of img.variants) {
      await fs.rm(path.join(this.cacheDir, v.cacheKey), { force: true });
    }
    delete this.state.images[id];
    await this.persist();
    return true;
  }

  async listWebsites(): Promise<WebsiteRecord[]> {
    return Object.values(this.state.websites);
  }

  async addWebsite(site: WebsiteRecord): Promise<WebsiteRecord> {
    this.state.websites[site.id] = site;
    await this.persist();
    return site;
  }

  async getUsage(): Promise<UsageSummary> {
    const images = Object.values(this.state.images);
    const optimized = images.filter((i) => i.status === 'optimized');
    const originalTotalBytes = images.reduce((sum, i) => sum + i.originalSize, 0);
    const optimizedTotalBytes = images.reduce((sum, i) => {
      if (i.variants.length === 0) return sum + i.originalSize;
      const smallest = Math.min(...i.variants.map((v) => v.sizeBytes));
      return sum + smallest;
    }, 0);
    const bytesSaved = Math.max(0, originalTotalBytes - optimizedTotalBytes);
    const averageSavingsPercent =
      originalTotalBytes > 0
        ? Number(((bytesSaved / originalTotalBytes) * 100).toFixed(2))
        : 0;

    return {
      totalImages: images.length,
      optimizedImages: optimized.length,
      failedJobs: this.state.failedJobs,
      originalTotalBytes,
      optimizedTotalBytes,
      bytesSaved,
      averageSavingsPercent,
      transformationsCount: this.state.transformationsCount,
    };
  }
}
