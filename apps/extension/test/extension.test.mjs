import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { zipSync, unzipSync } from 'fflate';

const distDir = path.resolve(import.meta.dirname, '..', 'dist');

test('MV3 extension dist contains valid manifest and referenced entrypoints', async () => {
  const manifestRaw = await fs.readFile(path.join(distDir, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);

  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('contextMenus'));
  assert.ok(manifest.permissions.includes('activeTab'));
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(
    manifest.content_security_policy?.extension_pages?.includes("'wasm-unsafe-eval'")
  );

  const assetFiles = await fs.readdir(path.join(distDir, 'assets'));
  assert.ok(
    assetFiles.some((f) => f.startsWith('avif_enc') && f.endsWith('.wasm')),
    'Expected local AVIF WebAssembly encoder asset in dist/assets'
  );

  // Content & background scripts must remain self-contained (no ESM import statements) for MV3
  const contentJs = await fs.readFile(path.join(distDir, 'content.js'), 'utf8');
  assert.ok(!/^\s*import\b/m.test(contentJs), 'content.js must not emit ESM import statements');
  const bgJs = await fs.readFile(path.join(distDir, 'background.js'), 'utf8');
  assert.ok(!/^\s*import\b/m.test(bgJs), 'background.js must not emit ESM import statements');

  await assert.doesNotReject(fs.access(path.join(distDir, manifest.action.default_popup)));
  await assert.doesNotReject(fs.access(path.join(distDir, manifest.background.service_worker)));
  for (const iconPath of Object.values(manifest.icons || {})) {
    await assert.doesNotReject(fs.access(path.join(distDir, iconPath)));
  }
  for (const cs of manifest.content_scripts) {
    for (const jsFile of cs.js) {
      await assert.doesNotReject(fs.access(path.join(distDir, jsFile)));
    }
  }
});

test('extension batch ZIP archive round-trips optimized image payloads', () => {
  const payload = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);
  const zipped = zipSync({ 'hero.webp': payload }, { level: 6 });
  const unzipped = unzipSync(zipped);
  assert.deepEqual(unzipped['hero.webp'], payload);
});
