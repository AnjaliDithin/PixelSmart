import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(path.resolve('apps/extension/package.json'));
const { zipSync } = require('fflate');

async function collectDir(dir, prefix = '') {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = {};
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) {
      Object.assign(files, await collectDir(full, rel));
    } else if (e.isFile()) {
      files[rel] = new Uint8Array(await fs.readFile(full));
    }
  }
  return files;
}

const OUT_DIRS = ['dist-packages', 'apps/dashboard/public/downloads'];

for (const dir of OUT_DIRS) {
  await fs.mkdir(dir, { recursive: true });
}

async function writeRelease(filename, data) {
  for (const dir of OUT_DIRS) {
    await fs.writeFile(path.join(dir, filename), data);
  }
}

// 1. Browser Extension ZIP
const extFiles = await collectDir('apps/extension/dist');
await writeRelease('pixelsmart-extension.zip', zipSync(extFiles, { level: 6 }));

// 2. Figma Plugin ZIP
const figmaFiles = {
  'manifest.json': new Uint8Array(await fs.readFile('integrations/figma/manifest.json')),
  'ui.html': new Uint8Array(await fs.readFile('integrations/figma/ui.html')),
  'dist/code.js': new Uint8Array(await fs.readFile('integrations/figma/dist/code.js')),
};
await writeRelease('pixelsmart-figma-plugin.zip', zipSync(figmaFiles, { level: 6 }));

// 3. WordPress Plugin ZIP
const wpFiles = await collectDir('integrations/wordpress/pixelsmart', 'pixelsmart');
await writeRelease('pixelsmart-wordpress.zip', zipSync(wpFiles, { level: 6 }));

console.log('Created release packages in dist-packages/ and apps/dashboard/public/downloads/:');
console.log(' - pixelsmart-extension.zip');
console.log(' - pixelsmart-figma-plugin.zip');
console.log(' - pixelsmart-wordpress.zip');
