import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PixelSmartClient,
  pixelSmartNextLoader,
  buildPictureMarkup,
} from '../index.js';

test('PixelSmartClient builds CDN transformation URLs', () => {
  const client = new PixelSmartClient('https://cdn.example.com/');
  const url = client.url('img_001', { w: 1200, q: 80, format: 'auto', dpr: 2 });
  assert.equal(
    url,
    'https://cdn.example.com/v1/cdn/img_001?w=1200&q=80&format=auto&dpr=2'
  );
});

test('pixelSmartNextLoader formats Next.js loader URLs', () => {
  const loader = pixelSmartNextLoader('https://cdn.example.com/v1/cdn');
  assert.equal(
    loader({ src: '/img_007', width: 640, quality: 75 }),
    'https://cdn.example.com/v1/cdn/img_007?w=640&q=75&format=auto'
  );
});

test('buildPictureMarkup outputs AVIF, WebP, and escaped alt fallback', () => {
  const html = buildPictureMarkup('https://cdn.example.com/v1/cdn', 'img_009', {
    width: 800,
    height: 600,
    alt: 'Hero "Banner"',
  });
  assert.ok(html.includes('type="image/avif"'));
  assert.ok(html.includes('type="image/webp"'));
  assert.ok(html.includes('alt="Hero &quot;Banner&quot;"'));
});
