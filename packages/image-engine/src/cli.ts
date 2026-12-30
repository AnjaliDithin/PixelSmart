#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { ImageFormat, DEFAULT_PROFILES } from '@pixelsmart/shared-types';
import { inspectImage, optimizeImage, generateRetinaSet } from './index.js';

function printHelp(): void {
  console.log(`PixelSmart Local CLI (runs 100% locally — zero cloud upload)

Usage:
  pixelsmart <input-file-or-dir> [options]

Options:
  -o, --out <dir>        Output directory (default: ./pixelsmart-out)
  -f, --format <fmt>     avif | webp | jpeg | png (default: webp)
  -q, --quality <1-100>  Compression quality (default: 80)
  -w, --width <px>       Target width
  --profile <name>       balanced | maximum | lossless | ecommerce
  --retina               Generate 1x/2x/3x variants when source allows
  --lossless             Enable lossless encoding
  --keep-exif            Preserve EXIF metadata
  -h, --help             Show this help message
`);
}

function parseArgs(argv: string[]) {
  const args = argv.slice(2);
  let target = '';
  let outDir = './pixelsmart-out';
  let format: ImageFormat = 'webp';
  let quality = 80;
  let width: number | undefined;
  let retina = false;
  let lossless = false;
  let preserveExif = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-h' || a === '--help') {
      printHelp();
      process.exit(0);
    } else if (a === '-o' || a === '--out') {
      outDir = args[++i] ?? outDir;
    } else if (a === '-f' || a === '--format') {
      format = (args[++i] as ImageFormat) ?? format;
    } else if (a === '-q' || a === '--quality') {
      quality = Number(args[++i] ?? quality);
    } else if (a === '-w' || a === '--width') {
      width = Number(args[++i]);
    } else if (a === '--profile') {
      const profileName = args[++i];
      const profile = profileName ? DEFAULT_PROFILES[profileName] : undefined;
      if (profile) {
        quality = profile.quality;
        lossless = profile.lossless;
        preserveExif = profile.preserveExif;
        retina = profile.generateRetina;
        if (profile.format !== 'auto') format = profile.format;
        if (profile.maxWidth && !width) width = profile.maxWidth;
      }
    } else if (a === '--retina') {
      retina = true;
    } else if (a === '--lossless') {
      lossless = true;
    } else if (a === '--keep-exif') {
      preserveExif = true;
    } else if (!a.startsWith('-') && !target) {
      target = a;
    }
  }

  return { target, outDir, format, quality, width, retina, lossless, preserveExif };
}

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif']);

async function collectFiles(targetPath: string): Promise<string[]> {
  const stat = await fs.stat(targetPath);
  if (stat.isFile()) return [targetPath];
  const entries = await fs.readdir(targetPath, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && IMAGE_EXTS.has(path.extname(e.name).toLowerCase()))
    .map((e) => path.join(targetPath, e.name));
}

async function main() {
  const opts = parseArgs(process.argv);
  if (!opts.target) {
    printHelp();
    process.exit(1);
  }

  const files = await collectFiles(opts.target);
  if (files.length === 0) {
    console.error('No supported image files found.');
    process.exit(1);
  }

  await fs.mkdir(opts.outDir, { recursive: true });
  let totalOrig = 0;
  let totalOpt = 0;

  for (const file of files) {
    const raw = await fs.readFile(file);
    const meta = await inspectImage(raw);
    const baseName = path.basename(file, path.extname(file));

    if (opts.retina && opts.width) {
      const res = await generateRetinaSet(raw, opts.width, {
        format: opts.format,
        quality: opts.quality,
        lossless: opts.lossless,
        preserveExif: opts.preserveExif,
      });
      for (const v of res.variants) {
        const outPath = path.join(opts.outDir, `${baseName}-${v.dpr}x.${v.format}`);
        await fs.writeFile(outPath, v.buffer);
        console.log(
          `${path.basename(file)} [${v.dpr}x ${v.width}x${v.height}] -> ${outPath} (${v.sizeBytes} B, ${v.savingsPercent}% saved)`
        );
      }
      for (const w of res.warnings) console.warn(`  ! ${w}`);
      totalOrig += meta.sizeBytes;
      totalOpt += res.variants[0]?.sizeBytes ?? meta.sizeBytes;
    } else {
      const out = await optimizeImage(raw, {
        format: opts.format,
        quality: opts.quality,
        width: opts.width,
        lossless: opts.lossless,
        preserveExif: opts.preserveExif,
      });
      const outPath = path.join(opts.outDir, `${baseName}.${out.format}`);
      await fs.writeFile(outPath, out.buffer);
      totalOrig += out.originalSizeBytes;
      totalOpt += out.sizeBytes;
      console.log(
        `${path.basename(file)} (${out.originalSizeBytes} B) -> ${outPath} (${out.sizeBytes} B, ${out.savingsPercent}% saved)`
      );
    }
  }

  const totalPct =
    totalOrig > 0 ? (((totalOrig - totalOpt) / totalOrig) * 100).toFixed(2) : '0.00';
  console.log(`\nProcessed ${files.length} file(s). Total reduction: ${totalPct}%`);
}

main().catch((err) => {
  console.error('PixelSmart CLI error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
