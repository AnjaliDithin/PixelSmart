import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';

const execFileAsync = promisify(execFile);

test('pixelsmart CLI optimizes a local directory with Retina variants', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixelsmart-cli-'));
  const inFile = path.join(tmpDir, 'banner.png');
  const outDir = path.join(tmpDir, 'out');
  const cliPath = path.resolve(import.meta.dirname, '..', 'cli.js');

  try {
    await sharp({
      create: {
        width: 1200,
        height: 600,
        channels: 4,
        background: { r: 16, g: 185, b: 129, alpha: 1 },
      },
    })
      .png()
      .toFile(inFile);

    const { stdout } = await execFileAsync(process.execPath, [
      cliPath,
      inFile,
      '-o',
      outDir,
      '-f',
      'webp',
      '-w',
      '500',
      '--retina',
    ]);

    assert.ok(stdout.includes('Processed 1 file(s)'));
    const outputs = await fs.readdir(outDir);
    assert.ok(outputs.includes('banner-1x.webp'));
    assert.ok(outputs.includes('banner-2x.webp'));
    assert.equal(outputs.includes('banner-3x.webp'), false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
