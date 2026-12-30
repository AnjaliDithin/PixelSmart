import crypto from 'node:crypto';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import {
  applyTransformParams,
  generateRetinaSet,
  ImageInputError,
  inspectImage,
  optimizeImage,
  SECURITY_LIMITS,
} from '@pixelsmart/image-engine';
import {
  canonicalizeTransformParams,
  CompareResponse,
  DEFAULT_PROFILES,
  FitMode,
  ImageFormat,
  ImageRecord,
  ImageVariantRecord,
  negotiateFormat,
  RequestedFormat,
  RetinaScale,
  TransformParams,
  WebsiteRecord,
} from '@pixelsmart/shared-types';
import { ImageStore } from './store.js';

const MIME_BY_FORMAT: Record<ImageFormat, string> = {
  avif: 'image/avif',
  webp: 'image/webp',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

function parsePositiveInt(val: unknown): number | undefined {
  if (typeof val !== 'string') return undefined;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.min(SECURITY_LIMITS.maxDimension, Math.round(n));
}

function parseDpr(val: unknown): RetinaScale {
  if (val === '2' || val === 2) return 2;
  if (val === '3' || val === 3) return 3;
  return 1;
}

function parseFit(val: unknown): FitMode {
  if (val === 'cover' || val === 'contain' || val === 'inside') return val;
  return 'inside';
}

function parseFormat(val: unknown): RequestedFormat {
  if (
    val === 'avif' ||
    val === 'webp' ||
    val === 'jpeg' ||
    val === 'png' ||
    val === 'auto'
  ) {
    return val;
  }
  return 'auto';
}

function createRateLimiter(maxPerMinute: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    if (maxPerMinute <= 0) {
      next();
      return;
    }
    const key = req.ip || 'unknown';
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now > entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > maxPerMinute) {
      res.status(429).json({ error: 'Rate limit exceeded. Try again in a minute.' });
      return;
    }
    next();
  };
}

/**
 * Only messages about the user's own file (or our own request checks) go back to the
 * client. Anything else (library internals, file paths) is logged and replaced.
 */
function publicError(err: unknown, fallback: string): string {
  if (err instanceof ImageInputError || err instanceof RequestError) return err.message;
  console.error(`[pixelsmart-api] ${fallback}`, err);
  return fallback;
}

/** A request problem whose message is safe to show to the user. */
class RequestError extends Error {}

function isAdmin(req: Request): boolean {
  const adminKey = process.env.PIXELSMART_ADMIN_KEY?.trim();
  const given = typeof req.headers['x-admin-key'] === 'string' ? req.headers['x-admin-key'].trim() : '';
  if (!adminKey || !given || given.length !== adminKey.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(adminKey));
}

function parseIdList(raw: unknown, prefix: string): string[] {
  const pattern = new RegExp(`^${prefix}_[a-f0-9]{6,32}$`);
  return (typeof raw === 'string' ? raw : '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => pattern.test(s))
    .slice(0, 100);
}

function requireApiKeyIfConfigured(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.PIXELSMART_API_KEY?.trim();
  if (!expected) {
    next();
    return;
  }
  const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, '').trim();
  const headerKey =
    typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : undefined;
  if (bearer === expected || headerKey === expected) {
    next();
    return;
  }
  res.status(401).json({ error: 'Invalid or missing API key.' });
}

export function createApp(store: ImageStore) {
  const app = express();
  app.set('trust proxy', 1);

  const corsOriginEnv = process.env.CORS_ORIGIN?.trim();
  const allowedOrigins = corsOriginEnv
    ? corsOriginEnv.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;
  app.use(
    cors(
      allowedOrigins && allowedOrigins.length > 0
        ? { origin: allowedOrigins }
        : undefined
    )
  );
  app.use(express.json({ limit: '2mb' }));

  const rateLimitMax = Number(process.env.RATE_LIMIT_MAX_PER_MIN ?? 120);
  const limiter = createRateLimiter(Number.isFinite(rateLimitMax) ? rateLimitMax : 120);
  // Image work is expensive: a much tighter per-visitor limit for upload/process/optimize.
  const heavyMax = Number(process.env.RATE_LIMIT_HEAVY_PER_MIN ?? 20);
  const heavyLimiter = createRateLimiter(Number.isFinite(heavyMax) ? heavyMax : 20);

  app.get('/', (_req, res) => {
    res.json({
      service: 'pixelsmart-api',
      status: 'running',
      dashboardUrl: 'http://localhost:4101',
      endpoints: ['/v1/health', '/v1/images', '/v1/usage', '/v1/websites', '/v1/cdn/:id'],
    });
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: SECURITY_LIMITS.maxFileBytes },
  });

  app.get('/v1/health', (_req, res) => {
    res.json({ ok: true, service: 'pixelsmart-api', version: '0.1.0' });
  });

  app.get('/v1/profiles', (_req, res) => {
    res.json({ profiles: Object.values(DEFAULT_PROFILES) });
  });

  // Privacy: never list everyone's uploads. Callers get only the images whose
  // random IDs they already hold (?ids=a,b,c). A full list needs the admin key.
  app.get('/v1/images', async (req, res) => {
    if (isAdmin(req)) {
      res.json({ images: await store.listImages() });
      return;
    }
    const ids = parseIdList(req.query.ids, 'img');
    const found = await Promise.all(ids.map((id) => store.getImage(id)));
    res.json({ images: found.filter(Boolean) });
  });

  app.post('/v1/images/upload', heavyLimiter, requireApiKeyIfConfigured, upload.single('image'), async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Missing multipart field "image".' });
        return;
      }

      const meta = await inspectImage(req.file.buffer);
      const id = `img_${crypto.randomBytes(6).toString('hex')}`;
      const record: ImageRecord = {
        id,
        websiteId: typeof req.body?.websiteId === 'string' ? req.body.websiteId : undefined,
        originalName: req.file.originalname || `${id}.${meta.format}`,
        originalFormat: meta.format,
        originalWidth: meta.width,
        originalHeight: meta.height,
        originalSize: meta.sizeBytes,
        hasAlpha: meta.hasAlpha,
        sha256: meta.sha256,
        status: 'uploaded',
        processingMode: 'cloud',
        createdAt: new Date().toISOString(),
        variants: [],
      };

      await store.saveOriginal(id, req.file.buffer, record);
      res.status(201).json(record);
    } catch (err) {
      await store.recordFailure();
      res.status(400).json({
        error: publicError(err, 'Failed to inspect image.'),
      });
    }
  });

  async function executeOptimization(
    imageId: string,
    original: Buffer,
    options: {
      formats: ImageFormat[];
      quality: number;
      width?: number;
      height?: number;
      fit: FitMode;
      lossless: boolean;
      preserveExif: boolean;
      generateRetina: boolean;
    }
  ) {
    const variants: ImageVariantRecord[] = [];
    const warnings: string[] = [];
    let primaryBuffer: Buffer | null = null;
    let primaryFormat: ImageFormat = options.formats[0] ?? 'webp';

    for (const fmt of options.formats) {
      if (options.generateRetina && options.width) {
        const retinaRes = await generateRetinaSet(original, options.width, {
          format: fmt,
          quality: options.quality,
          fit: options.fit,
          lossless: options.lossless,
          preserveExif: options.preserveExif,
        });
        warnings.push(...retinaRes.warnings);

        for (const out of retinaRes.variants) {
          if (!primaryBuffer) {
            primaryBuffer = out.buffer;
            primaryFormat = out.format;
          }
          const cacheKey = canonicalizeTransformParams(imageId, out.format, {
            w: options.width,
            h: options.height,
            q: out.quality,
            format: out.format,
            fit: options.fit,
            dpr: out.dpr,
            lossless: out.lossless,
          });
          await store.saveVariantBuffer(cacheKey, out.buffer, MIME_BY_FORMAT[out.format]);
          variants.push({
            id: `var_${crypto.randomBytes(5).toString('hex')}`,
            imageId,
            format: out.format,
            width: out.width,
            height: out.height,
            dpr: out.dpr,
            sizeBytes: out.sizeBytes,
            quality: out.quality,
            lossless: out.lossless,
            savingsPercent: out.savingsPercent,
            cacheKey,
            url: `/v1/cdn/${imageId}?w=${options.width}&q=${out.quality}&format=${out.format}&dpr=${out.dpr}`,
          });
        }
      } else {
        const out = await optimizeImage(original, {
          format: fmt,
          quality: options.quality,
          width: options.width,
          height: options.height,
          fit: options.fit,
          lossless: options.lossless,
          preserveExif: options.preserveExif,
        });
        if (!primaryBuffer) {
          primaryBuffer = out.buffer;
          primaryFormat = out.format;
        }
        const cacheKey = canonicalizeTransformParams(imageId, out.format, {
          w: options.width,
          h: options.height,
          q: out.quality,
          format: out.format,
          fit: options.fit,
          dpr: 1,
          lossless: out.lossless,
        });
        await store.saveVariantBuffer(cacheKey, out.buffer, MIME_BY_FORMAT[out.format]);
        variants.push({
          id: `var_${crypto.randomBytes(5).toString('hex')}`,
          imageId,
          format: out.format,
          width: out.width,
          height: out.height,
          dpr: 1,
          sizeBytes: out.sizeBytes,
          quality: out.quality,
          lossless: out.lossless,
          savingsPercent: out.savingsPercent,
          cacheKey,
          url: `/v1/cdn/${imageId}?${options.width ? `w=${options.width}&` : ''}q=${out.quality}&format=${out.format}`,
        });
      }
    }

    const updated = await store.updateImageVariants(imageId, variants, warnings);
    return { updated, primaryBuffer, primaryFormat };
  }

  app.post('/v1/images/process', heavyLimiter, requireApiKeyIfConfigured, upload.single('image'), async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Missing multipart field "image".' });
        return;
      }

      const meta = await inspectImage(req.file.buffer);
      const id = `img_${crypto.randomBytes(6).toString('hex')}`;
      const record: ImageRecord = {
        id,
        websiteId: typeof req.body?.websiteId === 'string' ? req.body.websiteId : undefined,
        originalName: req.file.originalname || `${id}.${meta.format}`,
        originalFormat: meta.format,
        originalWidth: meta.width,
        originalHeight: meta.height,
        originalSize: meta.sizeBytes,
        hasAlpha: meta.hasAlpha,
        sha256: meta.sha256,
        status: 'uploaded',
        processingMode: 'cloud',
        createdAt: new Date().toISOString(),
        variants: [],
      };
      await store.saveOriginal(id, req.file.buffer, record);

      const requestedFormat = (typeof req.body?.format === 'string' ? req.body.format : 'avif') as ImageFormat;
      const quality = Number(req.body?.quality ?? 80);
      const width = req.body?.width ? Number(req.body.width) : undefined;
      const height = req.body?.height ? Number(req.body.height) : undefined;
      const fit = parseFit(req.body?.fit);
      const lossless = req.body?.lossless === 'true';
      const preserveExif = req.body?.preserveExif === 'true';
      const generateRetina = req.body?.generateRetina === 'true';

      const { updated, primaryBuffer, primaryFormat } = await executeOptimization(
        id,
        req.file.buffer,
        {
          formats: [requestedFormat],
          quality,
          width,
          height,
          fit,
          lossless,
          preserveExif,
          generateRetina: Boolean(generateRetina && width),
        }
      );

      const primaryDataUrl = primaryBuffer
        ? `data:${MIME_BY_FORMAT[primaryFormat]};base64,${primaryBuffer.toString('base64')}`
        : null;

      res.json({ image: updated, primaryDataUrl });
    } catch (err) {
      await store.recordFailure();
      res.status(400).json({
        error: publicError(err, 'Failed to process image.'),
      });
    }
  });

  app.post('/v1/images/optimize', heavyLimiter, requireApiKeyIfConfigured, async (req: Request, res: Response) => {
    try {
      const {
        imageId,
        formats = ['avif', 'webp'],
        quality = 80,
        width,
        height,
        fit = 'inside',
        lossless = false,
        preserveExif = false,
        generateRetina = false,
      } = req.body ?? {};

      if (typeof imageId !== 'string' || !imageId) {
        res.status(400).json({ error: 'imageId is required.' });
        return;
      }

      const record = await store.getImage(imageId);
      const original = await store.readOriginal(imageId);
      if (!record || !original) {
        res.status(404).json({ error: `Image "${imageId}" not found.` });
        return;
      }

      const requestedFormats: ImageFormat[] = Array.isArray(formats) && formats.length > 0
        ? formats
        : ['webp'];

      const { updated } = await executeOptimization(imageId, original, {
        formats: requestedFormats,
        quality: Number(quality),
        width: width ? Number(width) : undefined,
        height: height ? Number(height) : undefined,
        fit,
        lossless: Boolean(lossless),
        preserveExif: Boolean(preserveExif),
        generateRetina: Boolean(generateRetina),
      });

      res.json(updated);
    } catch (err) {
      await store.recordFailure();
      res.status(500).json({
        error: publicError(err, 'Optimization failed.'),
      });
    }
  });

  app.get('/v1/images/:id', async (req, res) => {
    const img = await store.getImage(req.params.id);
    if (!img) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.json(img);
  });

  app.get('/v1/images/:id/variants', async (req, res) => {
    const img = await store.getImage(req.params.id);
    if (!img) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.json({ imageId: img.id, variants: img.variants, warnings: img.warnings ?? [] });
  });

  app.get('/v1/images/:id/compare', async (req, res) => {
    const img = await store.getImage(req.params.id);
    if (!img) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }

    const enriched = img.variants.map((v) => ({
      ...v,
      url:
        v.url ??
        `/v1/cdn/${img.id}?w=${v.width}&q=${v.quality}&format=${v.format}&dpr=${v.dpr}`,
    }));
    const bestVariant =
      enriched.length > 0
        ? [...enriched].sort((a, b) => a.sizeBytes - b.sizeBytes)[0]
        : null;

    const payload: CompareResponse = {
      imageId: img.id,
      original: {
        format: img.originalFormat,
        width: img.originalWidth,
        height: img.originalHeight,
        sizeBytes: img.originalSize,
        url: `/v1/images/${img.id}/original`,
      },
      variants: enriched,
      bestVariant,
    };

    res.json(payload);
  });

  app.get('/v1/images/:id/original', async (req, res) => {
    const img = await store.getImage(req.params.id);
    const buf = await store.readOriginal(req.params.id);
    if (!img || !buf) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.setHeader('Content-Type', `image/${img.originalFormat === 'jpg' ? 'jpeg' : img.originalFormat}`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buf);
  });

  app.delete('/v1/images/:id', requireApiKeyIfConfigured, async (req, res) => {
    const deleted = await store.deleteImage(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.json({ deleted: true, id: req.params.id });
  });

  app.get('/v1/cdn/:id', async (req, res) => {
    try {
      const img = await store.getImage(req.params.id);
      const original = await store.readOriginal(req.params.id);
      if (!img || !original) {
        res.status(404).json({ error: 'Image not found.' });
        return;
      }

      const requestedFormat = parseFormat(req.query.format);
      const resolvedFormat = negotiateFormat(
        requestedFormat,
        req.headers.accept,
        img.hasAlpha
      );

      const params: TransformParams = {
        w: parsePositiveInt(req.query.w),
        h: parsePositiveInt(req.query.h),
        q: parsePositiveInt(req.query.q) ?? 80,
        format: resolvedFormat,
        fit: parseFit(req.query.fit),
        dpr: parseDpr(req.query.dpr),
        lossless: req.query.lossless === 'true',
      };

      const cacheKey = canonicalizeTransformParams(img.id, resolvedFormat, params);
      const cached = await store.readVariantBuffer(cacheKey);
      res.setHeader('Content-Type', MIME_BY_FORMAT[resolvedFormat]);
      res.setHeader('Vary', 'Accept');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

      if (cached) {
        res.setHeader('X-PixelSmart-Cache', 'HIT');
        res.send(cached);
        return;
      }

      const out = await applyTransformParams(original, resolvedFormat, params);
      await store.saveVariantBuffer(cacheKey, out.buffer, MIME_BY_FORMAT[resolvedFormat]);
      await store.incrementTransformations(1);

      res.setHeader('X-PixelSmart-Cache', 'MISS');
      res.send(out.buffer);
    } catch (err) {
      await store.recordFailure();
      res.status(500).json({
        error: publicError(err, 'CDN transformation failed.'),
      });
    }
  });

  app.get('/v1/usage', async (_req, res) => {
    res.json(await store.getUsage());
  });

  // Privacy: like images, websites are only returned to whoever holds their IDs.
  app.get('/v1/websites', async (req, res) => {
    const all = await store.listWebsites();
    if (isAdmin(req)) {
      res.json({ websites: all });
      return;
    }
    const ids = new Set(parseIdList(req.query.ids, 'site'));
    res.json({ websites: all.filter((w) => ids.has(w.id)) });
  });

  const PLATFORMS = new Set<WebsiteRecord['platform']>(['wordpress', 'shopify', 'nextjs', 'astro', 'laravel', 'figma', 'html']);
  app.post('/v1/websites', limiter, requireApiKeyIfConfigured, async (req, res) => {
    const { domain, platform = 'html', processingMode = 'cloud' } = req.body ?? {};
    const cleanDomain = typeof domain === 'string' ? domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') : '';
    if (!/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^localhost(:\d{2,5})?$/.test(cleanDomain)) {
      res.status(400).json({ error: 'Enter a valid domain, like example.com.' });
      return;
    }
    const site: WebsiteRecord = {
      id: `site_${crypto.randomBytes(8).toString('hex')}`,
      domain: cleanDomain,
      platform: PLATFORMS.has(platform) ? (platform as WebsiteRecord['platform']) : 'html',
      verified: false,
      processingMode: processingMode === 'local' ? 'local' : 'cloud',
      createdAt: new Date().toISOString(),
    };
    await store.addWebsite(site);
    res.status(201).json(site);
  });

  // Last-resort handler: oversized uploads get a clear 413; nothing internal leaks.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err && typeof err === 'object' && (err as { code?: string }).code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'File is too large.' });
      return;
    }
    if (err && typeof err === 'object' && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON body.' });
      return;
    }
    console.error('[pixelsmart-api] Unhandled error', err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  return app;
}
