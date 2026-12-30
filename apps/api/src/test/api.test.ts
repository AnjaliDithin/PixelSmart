import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createApp } from '../app.js';
import { LocalStore } from '../store.js';

test('API upload -> optimize -> compare -> CDN negotiation & cache hit', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixelsmart-api-'));
  const store = new LocalStore(tmpDir);
  await store.init();
  const app = createApp(store);

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const samplePng = await sharp({
      create: {
        width: 1200,
        height: 800,
        channels: 4,
        background: { r: 24, g: 144, b: 255, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(samplePng)], { type: 'image/png' }), 'hero.png');

    // Single-request process endpoint returns optimized image + inline dataUrl
    const procForm = new FormData();
    procForm.append('image', new Blob([new Uint8Array(samplePng)], { type: 'image/png' }), 'hero.png');
    procForm.append('format', 'avif');
    procForm.append('width', '500');
    procForm.append('quality', '80');
    const procRes = await fetch(`${baseUrl}/v1/images/process`, {
      method: 'POST',
      body: procForm,
    });
    assert.equal(procRes.status, 200);
    const procData = (await procRes.json()) as { primaryDataUrl: string };
    assert.ok(procData.primaryDataUrl.startsWith('data:image/avif;base64,'));

    const uploadRes = await fetch(`${baseUrl}/v1/images/upload`, {
      method: 'POST',
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as { id: string };
    assert.ok(uploaded.id.startsWith('img_'));

    const optRes = await fetch(`${baseUrl}/v1/images/optimize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageId: uploaded.id,
        formats: ['avif', 'webp'],
        quality: 80,
        width: 500,
        generateRetina: true,
      }),
    });
    assert.equal(optRes.status, 200);
    const optimized = (await optRes.json()) as { variants: Array<{ dpr: number }> };
    assert.ok(optimized.variants.length >= 2);

    const compareRes = await fetch(`${baseUrl}/v1/images/${uploaded.id}/compare`);
    assert.equal(compareRes.status, 200);
    const compared = (await compareRes.json()) as { bestVariant: { sizeBytes: number } };
    assert.ok(compared.bestVariant.sizeBytes > 0);

    // Privacy: uploads are never listed to the public…
    const publicList = (await (await fetch(`${baseUrl}/v1/images`)).json()) as { images: unknown[] };
    assert.equal(publicList.images.length, 0);
    // …only images whose random IDs the caller already holds.
    const ownList = (await (await fetch(`${baseUrl}/v1/images?ids=${uploaded.id},img_000000000000`)).json()) as {
      images: Array<{ id: string }>;
    };
    assert.deepEqual(ownList.images.map((i) => i.id), [uploaded.id]);

    // Websites: invalid domains are refused, and the list is private like images.
    const badSite = await fetch(`${baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: '<script>alert(1)</script>', platform: 'html' }),
    });
    assert.equal(badSite.status, 400);
    const goodSite = await fetch(`${baseUrl}/v1/websites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: 'https://Example.com/path', platform: 'nope' }),
    });
    assert.equal(goodSite.status, 201);
    const site = (await goodSite.json()) as { id: string; domain: string; platform: string };
    assert.equal(site.domain, 'example.com');
    assert.equal(site.platform, 'html');
    const publicSites = (await (await fetch(`${baseUrl}/v1/websites`)).json()) as { websites: unknown[] };
    assert.equal(publicSites.websites.length, 0);
    const ownSites = (await (await fetch(`${baseUrl}/v1/websites?ids=${site.id}`)).json()) as { websites: unknown[] };
    assert.equal(ownSites.websites.length, 1);

    // Errors never leak internals: broken JSON gets a short, generic message.
    const badJson = await fetch(`${baseUrl}/v1/images/optimize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    assert.equal(badJson.status, 400);
    assert.deepEqual(await badJson.json(), { error: 'Invalid JSON body.' });

    // A file that is not an image gets a clear, user-safe message.
    const junk = new FormData();
    junk.append('image', new Blob([new TextEncoder().encode('hello world, not an image')]), 'x.png');
    const junkRes = await fetch(`${baseUrl}/v1/images/upload`, { method: 'POST', body: junk });
    assert.equal(junkRes.status, 400);
    assert.match(((await junkRes.json()) as { error: string }).error, /Unsupported or invalid image/);

    // CDN content negotiation: Accept image/avif -> MISS then HIT
    const cdn1 = await fetch(`${baseUrl}/v1/cdn/${uploaded.id}?w=400&format=auto`, {
      headers: { Accept: 'image/avif,image/webp,*/*' },
    });
    assert.equal(cdn1.status, 200);
    assert.equal(cdn1.headers.get('content-type'), 'image/avif');
    assert.equal(cdn1.headers.get('x-pixelsmart-cache'), 'MISS');
    const avifBytes = Buffer.from(await cdn1.arrayBuffer());
    assert.equal(avifBytes.subarray(4, 8).toString('ascii'), 'ftyp');
    assert.notEqual(avifBytes.subarray(8, 12).toString('ascii'), 'WEBP');

    const cdn2 = await fetch(`${baseUrl}/v1/cdn/${uploaded.id}?w=400&format=auto`, {
      headers: { Accept: 'image/avif,image/webp,*/*' },
    });
    assert.equal(cdn2.status, 200);
    assert.equal(cdn2.headers.get('x-pixelsmart-cache'), 'HIT');

    // Optional API key protection when PIXELSMART_API_KEY is configured
    process.env.PIXELSMART_API_KEY = 'ps_test_secret';
    try {
      const denied = await fetch(`${baseUrl}/v1/websites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: 'blocked.example.com' }),
      });
      assert.equal(denied.status, 401);

      const allowed = await fetch(`${baseUrl}/v1/websites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ps_test_secret',
        },
        body: JSON.stringify({ domain: 'allowed.example.com' }),
      });
      assert.equal(allowed.status, 201);
    } finally {
      delete process.env.PIXELSMART_API_KEY;
    }
  } finally {
    server.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
