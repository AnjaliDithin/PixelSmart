import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

test('Figma plugin manifest, compiled code.js, and format/clarity/size UI are valid', async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8'));
  assert.equal(manifest.api, '1.0.0');
  assert.deepEqual(manifest.editorType, ['figma']);
  assert.match(manifest.id, /^\d+$/, 'manifest id must be the numeric ID Figma generated');

  const codeJs = await fs.readFile(path.join(root, manifest.main), 'utf8');
  assert.ok(codeJs.includes('export-selection'));
  assert.ok(codeJs.includes("format: 'SVG'"), 'Plugin must support vector SVG export');
  assert.ok(codeJs.includes('themeColors: true'), 'Plugin UI should follow Figma light/dark theme');
  assert.ok(!/^\s*(export|import)\b/m.test(codeJs), 'Figma QuickJS sandbox does not support ES module export/import');

  const uiHtml = await fs.readFile(path.join(root, manifest.ui), 'utf8');
  for (const level of ['1', '1.5', '2', '3', '4']) {
    assert.ok(uiHtml.includes(`<option value="${level}">${level}x`), `Missing clarity option ${level}x`);
  }
  for (const fmt of ['webp', 'avif', 'jpeg', 'png', 'svg']) {
    assert.ok(uiHtml.includes(`<option value="${fmt}">`), `Missing format ${fmt}`);
  }
  assert.ok(uiHtml.includes('id="outW"') && uiHtml.includes('id="outH"'), 'Custom width × height inputs');
  assert.ok(codeJs.includes('clarity') && codeJs.includes('renderScale'), 'Export renders at output size × clarity');
  assert.ok(uiHtml.includes('Download all (ZIP)'));
  assert.ok(uiHtml.includes('function optimizeSvg'), 'SVG output must be optimized');
  assert.ok(codeJs.includes('save-prefs') && codeJs.includes('clientStorage'), 'Settings must be remembered');
});

test('smart quality similarity score', async () => {
  const uiHtml = await fs.readFile(path.join(root, 'ui.html'), 'utf8');
  const src = uiHtml.split('/* smart:start')[1].split('/* smart:end */')[0].replace(/^[^\n]*\n/, '');
  const { similarity, toLuma, SMART_MIN, SMART_TARGET } = new Function(src + '; return { similarity, toLuma, SMART_MIN, SMART_TARGET };')();
  assert.ok(SMART_MIN >= 40, 'Smart quality must never go very low');
  assert.ok(SMART_TARGET >= 0.98);

  const w = 64, h = 64;
  const img = new Float32Array(w * h).map((_, i) => 128 + 100 * Math.sin(i / 7));
  assert.equal(similarity(img, img, w, h), 1, 'identical images score 1');
  const slight = img.map((v, i) => v + ((i % 3) - 1));
  const heavy = img.map((v, i) => Math.round(v / 40) * 40 + ((i * 13) % 17) - 8);
  const s1 = similarity(img, slight, w, h), s2 = similarity(img, heavy, w, h);
  assert.ok(s1 > SMART_TARGET, 'invisible change passes: ' + s1);
  assert.ok(s2 < SMART_TARGET, 'visible damage fails: ' + s2);

  const rgba = new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255]);
  assert.deepEqual(Array.from(toLuma(rgba)), [255, 0], 'transparent pixels compare as white');
  assert.ok(uiHtml.includes("ctx.fillStyle = '#ffffff'"), 'JPEG export fills transparency with white');
});

test('file naming rules', async () => {
  const uiHtml = await fs.readFile(path.join(root, 'ui.html'), 'utf8');
  const src = uiHtml.split('/* naming:start')[1].split('/* naming:end */')[0].replace(/^[^\n]*\n/, '');
  const n = new Function(src + '; return { buildBaseName, sizeTag, uniqueFileName, cleanFigmaName };')();
  const base = { style: 'kebab', prefix: '', suffix: '', tag: '@', omit1x: true, clean: true };
  const name = (asset, o = {}) => n.buildBaseName(asset, { ...base, ...o });

  assert.equal(name({ name: 'Hero Banner' }), 'hero-banner');
  assert.equal(name({ name: 'Hero Banner' }, { style: 'snake' }), 'hero_banner');
  assert.equal(name({ name: 'Hero Banner' }, { style: 'camel' }), 'heroBanner');
  assert.equal(name({ name: 'Hero Banner' }, { style: 'keep' }), 'Hero Banner');
  assert.equal(name({ name: 'Icons/Arrow Left copy 2' }), 'icons-arrow-left');
  assert.equal(name({ name: 'Rectangle 39', parentName: 'Hero', isImage: true }), 'hero-image');
  assert.equal(name({ name: 'Frame 12', parentName: 'Group 4' }), 'frame');
  assert.equal(name({ name: 'Rectangle 39', parentName: 'Hero', isImage: true }, { clean: false }), 'rectangle-39');
  assert.equal(name({ name: 'Logo' }, { prefix: 'img-', suffix: '-home' }), 'img-logo-home');
  assert.equal(name({ name: 'Café Ñame' }), 'cafe-name');
  assert.equal(name({ name: '' }), 'image');
  assert.equal(name({ name: 'hero.png' }), 'hero');
  assert.equal(name({ name: 'Banner v1.2 FINAL' }), 'banner-v1.2-final');
  assert.equal(name({ name: '🔥🔥' }), 'figma-asset');
  assert.equal(name({ name: 'ലോഗോ Kerala' }), 'ലോഗോ-kerala');
  assert.ok(name({ name: 'word '.repeat(60) }).length <= 80);
  assert.ok(!/-$/.test(name({ name: 'word '.repeat(60) })));
  assert.equal(name({ name: 'CON' }, { style: 'keep' }), 'CON-file');
  assert.equal(name({ name: 'a/b: c?.' }, { style: 'keep' }), 'a-b- c-');
  assert.equal(name({ name: 'Hero' }, { style: 'camel', prefix: 'img' }), 'imgHero');

  assert.equal(n.sizeTag(1, 'png', base), '');
  assert.equal(n.sizeTag(2, 'png', base), '@2x');
  assert.equal(n.sizeTag(1.5, 'png', { ...base, tag: '-' }), '-1.5x');
  assert.equal(n.sizeTag(1, 'png', { ...base, omit1x: false }), '@1x');
  assert.equal(n.sizeTag(2, 'svg', base), '');

  const used = new Set();
  assert.equal(n.uniqueFileName('hero', '@2x', 'webp', used), 'hero@2x.webp');
  assert.equal(n.uniqueFileName('hero', '@2x', 'webp', used), 'hero-2@2x.webp');
  assert.equal(n.uniqueFileName('hero', '', 'webp', used), 'hero.webp');
});
