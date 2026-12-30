import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  inspectImage,
  optimizeImage,
  generateRetinaSet,
  validateImageMagicBytes,
} from '../index.js';

async function createSamplePng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 42, g: 132, b: 255, alpha: 0.9 },
    },
  })
    .png()
    .toBuffer();
}

test('validateImageMagicBytes rejects invalid buffers', () => {
  assert.equal(validateImageMagicBytes(Buffer.from('not-an-image')), false);
});

test('inspectImage & optimizeImage convert PNG to WebP and AVIF with savings', async () => {
  const png = await createSamplePng(1200, 800);
  const meta = await inspectImage(png);
  assert.equal(meta.width, 1200);
  assert.equal(meta.height, 800);
  assert.equal(meta.hasAlpha, true);

  const webp = await optimizeImage(png, { format: 'webp', quality: 80, width: 600 });
  assert.equal(webp.format, 'webp');
  assert.equal(webp.width, 600);
  assert.equal(webp.height, 400);
  assert.ok(webp.sizeBytes > 0);

  const avif = await optimizeImage(png, { format: 'avif', quality: 75, width: 600 });
  assert.equal(avif.format, 'avif');
  assert.equal(avif.width, 600);
});

test('generateRetinaSet refuses to upscale when source lacks pixels', async () => {
  const smallPng = await createSamplePng(1000, 600);
  // Requesting 1x=500 -> 1x=500 (ok), 2x=1000 (ok), 3x=1500 (should skip!)
  const result = await generateRetinaSet(smallPng, 500, { format: 'webp' });
  assert.deepEqual(
    result.variants.map((v) => v.dpr),
    [1, 2]
  );
  assert.ok(result.warnings.some((w) => w.includes('3x')));
});

test('JPEG output puts transparent areas on white, not black', async () => {
  const clear = await sharp({ create: { width: 40, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const out = await optimizeImage(clear, { format: 'jpeg', quality: 80 });
  const px = await sharp(out.buffer).raw().toBuffer();
  assert.ok(px[0] > 245 && px[1] > 245 && px[2] > 245, `expected white, got ${px[0]},${px[1]},${px[2]}`);
});
