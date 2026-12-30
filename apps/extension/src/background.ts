import UPNG from 'upng-js';
import { recompressEmbeddedImages } from './svgEmbedded';

export interface ContextTarget {
  srcUrl: string;
  action: 'optimize' | 'webp' | 'avif' | 'ai';
  timestamp: number;
}

const MENU_ITEMS: Array<{ id: string; title: string }> = [
  { id: 'pixelsmart-optimize', title: 'Optimize with PixelSmart' },
  { id: 'pixelsmart-webp', title: 'Convert to WebP' },
  { id: 'pixelsmart-avif', title: 'Convert to AVIF' },
  { id: 'pixelsmart-ai', title: 'Enhance image with AI (Cloud)' },
];

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const item of MENU_ITEMS) {
      chrome.contextMenus.create({
        id: item.id,
        title: item.title,
        contexts: ['image'],
      });
    }
  });
});

chrome.contextMenus.onClicked.addListener(async (info) => {
  if (!info.srcUrl) return;
  const actionMap: Record<string, ContextTarget['action']> = {
    'pixelsmart-optimize': 'optimize',
    'pixelsmart-webp': 'webp',
    'pixelsmart-avif': 'avif',
    'pixelsmart-ai': 'ai',
  };
  const action = actionMap[String(info.menuItemId)] ?? 'optimize';
  const target: ContextTarget = {
    srcUrl: info.srcUrl,
    action,
    timestamp: Date.now(),
  };
  await chrome.storage.local.set({ pendingContextTarget: target });
  if (chrome.action?.openPopup) {
    try {
      await chrome.action.openPopup();
    } catch {
      // Some browser contexts do not allow programmatic popup open; target stays queued in storage.
    }
  }
});

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
}

async function encodeRasterInWorker(
  pngBlob: Blob,
  format: 'webp' | 'jpeg' | 'png',
  quality: number
): Promise<Blob> {
  const bmp = await createImageBitmap(pngBlob);
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bmp.close();
    throw new Error('OffscreenCanvas unavailable.');
  }
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return await canvas.convertToBlob({
    type: `image/${format}`,
    quality: quality / 100,
  });
}

/**
 * PNG → smaller PNG (like TinyPNG): smart colour reduction that keeps transparency.
 * Quality ≥95 stays lossless. Returns the original if it would not be smaller.
 */
async function optimizePng(pngBlob: Blob, quality: number): Promise<Blob> {
  const cnum = quality >= 95 ? 0 : quality >= 75 ? 256 : quality >= 55 ? 128 : quality >= 35 ? 64 : 32;
  const decoded = UPNG.decode(await pngBlob.arrayBuffer());
  const rgba = UPNG.toRGBA8(decoded)[0];
  const out = new Blob([UPNG.encode([rgba], decoded.width, decoded.height, cnum)], { type: 'image/png' });
  return out.size < pngBlob.size ? out : pngBlob;
}

/** Safe, lossless-for-rendering SVG clean-up: drops comments, metadata and redundant whitespace. */
function minifySvg(svg: string): string {
  return svg
    .replace(/<\?xml[^>]*\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<metadata[\s\S]*?<\/metadata>/gi, '')
    .replace(/>\s*[\r\n]\s*</g, '><')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

/** Shrinks/enlarges a bitmap to exactly w × h in ≤2× steps (service worker: OffscreenCanvas). */
async function resizeExact(source: Blob, w: number, h: number): Promise<Blob> {
  const bmp = await createImageBitmap(source);
  if (bmp.width === w && bmp.height === h) {
    bmp.close();
    return source;
  }
  const draw = (src: CanvasImageSource, cw: number, ch: number) => {
    const c = new OffscreenCanvas(cw, ch);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('OffscreenCanvas unavailable.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, cw, ch);
    return c;
  };
  let cur = draw(bmp, bmp.width, bmp.height);
  bmp.close();
  while (cur.width / 2 >= w && cur.height / 2 >= h) {
    cur = draw(cur, Math.round(cur.width / 2), Math.round(cur.height / 2));
  }
  while (cur.width < w || cur.height < h) {
    cur = draw(cur, Math.min(w, cur.width * 2), Math.min(h, cur.height * 2));
  }
  if (cur.width !== w || cur.height !== h) cur = draw(cur, w, h);
  return cur.convertToBlob({ type: 'image/png' });
}

/** Output size for a frame: custom width/height (aspect kept) or the frame's own size. */
function fitSize(frameW: number, frameH: number, width?: number, height?: number): { width: number; height: number } {
  const fx = width ? width / frameW : Infinity;
  const fy = height ? height / frameH : Infinity;
  const f = Number.isFinite(Math.min(fx, fy)) ? Math.min(fx, fy) : 1;
  return { width: Math.max(1, Math.round(frameW * f)), height: Math.max(1, Math.round(frameH * f)) };
}

/** Sets an SVG's root width/height (keeps a viewBox so it scales cleanly). Regex: no DOM in the worker. */
function resizeSvgText(svg: string, width?: number, height?: number): { svg: string; width: number; height: number } {
  const root = svg.match(/<svg\b[^>]*>/i)?.[0];
  if (!root) return { svg, width: 0, height: 0 };
  const num = (name: string) => Number(root.match(new RegExp(`\\s${name}="([\\d.]+)(?:px)?"`, 'i'))?.[1] || 0);
  let w = num('width');
  let h = num('height');
  const vb = root.match(/viewBox="([^"]+)"/i)?.[1]?.trim().split(/[\s,]+/).map(Number);
  if ((!w || !h) && vb && vb.length === 4) {
    w = w || vb[2];
    h = h || vb[3];
  }
  if (!w || !h || (!width && !height)) return { svg, width: Math.round(w), height: Math.round(h) };
  const size = fitSize(w, h, width, height);
  let next = root
    .replace(/\swidth="[^"]*"/i, '')
    .replace(/\sheight="[^"]*"/i, '')
    .replace(/<svg\b/i, `<svg width="${size.width}" height="${size.height}"`);
  if (!/viewBox=/i.test(next)) next = next.replace(/<svg\b/i, `<svg viewBox="0 0 ${w} ${h}"`);
  return { svg: svg.replace(root, next), width: size.width, height: size.height };
}

async function figmaErrorMessage(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { err?: string; message?: string };
  const detail = body.err || body.message || '';
  if (res.status === 429) {
    const retry = Number(res.headers.get('Retry-After'));
    const wait =
      retry > 0 ? (retry > 3600 ? ` in about ${Math.ceil(retry / 3600)} h` : ` in ${Math.ceil(retry / 60)} min`) : ' later';
    const lowSeat = res.headers.get('X-Figma-Rate-Limit-Type') === 'low';
    const plan = res.headers.get('X-Figma-Plan-Tier');
    const why = lowSeat || plan === 'starter'
      ? 'Free plans and View/Collab seats only get a few exports a month.'
      : 'The limit is per Figma account, so a new token will not help.';
    return `Figma API limit reached. Try again${wait}. ${why} Use the PixelSmart desktop plugin instead: it has no limit.`;
  }
  if (res.status === 403) {
    return `Figma refused the token${detail ? ` (${detail})` : ''}. Create a new token with the "File content: read" scope, from an account that can open this file.`;
  }
  if (res.status === 404) {
    return 'File not found. Check that this token’s account can open the file.';
  }
  return detail || `Figma API error (HTTP ${res.status}).`;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'PIXELSMART_FIGMA_EXPORT') {
    (async () => {
      try {
        const { fileKey, nodeId, name, format, scale, width, height, quality, apiBaseUrl, token } = message as {
          fileKey: string;
          nodeId: string;
          name: string;
          format: 'webp' | 'avif' | 'jpeg' | 'png' | 'svg';
          /** Clarity 1–4: Figma renders at this multiple of the output size. */
          scale: number;
          /** Optional exact output size (aspect ratio kept). */
          width?: number;
          height?: number;
          quality: number;
          apiBaseUrl?: string;
          token: string;
        };
        const isSvg = format === 'svg';

        const clarity = Math.min(4, Math.max(1, Number(scale) || 1));
        const renderAt = async (s: number): Promise<{ blob: Blob } | { error: string }> => {
          const imgRes = await fetch(
            `https://api.figma.com/v1/images/${fileKey}?ids=${encodeURIComponent(nodeId)}&format=${isSvg ? 'svg' : 'png'}${isSvg ? '' : `&scale=${s}`}`,
            { headers: { 'X-Figma-Token': token } }
          );
          if (!imgRes.ok) return { error: await figmaErrorMessage(imgRes) };
          const imgJson = (await imgRes.json()) as { err?: string; images?: Record<string, string | null> };
          const renderedUrl = imgJson.images?.[nodeId];
          if (!renderedUrl) return { error: imgJson.err || 'Figma could not render this selection.' };
          const resp = await fetch(renderedUrl);
          if (!resp.ok) return { error: 'Failed to download rendered Figma image.' };
          return { blob: await resp.blob() };
        };

        // First render at the clarity multiple; its pixel size tells us the frame's size.
        let rendered = await renderAt(isSvg ? 1 : clarity);
        if ('error' in rendered) {
          sendResponse({ ok: false, error: rendered.error });
          return;
        }
        let pngBlob = rendered.blob;
        const safeBase = (name || 'figma-asset').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'figma-asset';
        const isCustom = Boolean(width || height);
        let outW = 0;
        let outH = 0;
        if (!isSvg) {
          const probe = await createImageBitmap(pngBlob);
          const frameW = probe.width / clarity;
          const frameH = probe.height / clarity;
          probe.close();
          ({ width: outW, height: outH } = fitSize(frameW, frameH, width, height));
          // Bigger than the frame: re-render once so the pixels are real (Figma's max scale is 4).
          const needed = Math.min(4, Math.round(((outW / frameW) * clarity) * 100) / 100);
          if (needed > clarity * 1.01) {
            rendered = await renderAt(needed);
            if ('error' in rendered) {
              sendResponse({ ok: false, error: rendered.error });
              return;
            }
            pngBlob = rendered.blob;
          }
        }
        const sourceBytes = pngBlob.size;
        if (!isSvg) pngBlob = await resizeExact(pngBlob, outW, outH);
        const suffix = isCustom && !isSvg ? `-${outW}x${outH}` : '';
        let filename = isSvg ? `${safeBase}.svg` : `${safeBase}${suffix}.${format}`;
        let outBlob: Blob;
        if (isSvg) {
          // Figma embeds image fills as base64 PNG — recompress those too.
          const deep = await recompressEmbeddedImages(await pngBlob.text(), quality);
          const sized = resizeSvgText(deep.svg, width, height);
          if (isCustom && sized.width) filename = `${safeBase}-${sized.width}x${sized.height}.svg`;
          const svgText = minifySvg(sized.svg);
          outBlob = new Blob([svgText], { type: 'image/svg+xml' });
        } else if (format === 'avif') {
          const apiBase =
            (apiBaseUrl || '').trim().replace(/\/+$/, '') || 'https://pixelsmart.vercel.app';
          const form = new FormData();
          form.append('image', pngBlob, `${safeBase}.png`);
          form.append('format', 'avif');
          form.append('quality', String(quality));
          form.append('generateRetina', 'false');

          const procRes = await fetch(`${apiBase}/v1/images/process`, { method: 'POST', body: form });
          if (!procRes.ok) {
            const err = (await procRes.json().catch(() => ({}))) as { error?: string };
            sendResponse({ ok: false, error: err.error || `Cloud AVIF failed (HTTP ${procRes.status}).` });
            return;
          }
          const payload = (await procRes.json()) as {
            primaryDataUrl: string | null;
            image?: { id?: string; variants?: Array<{ url?: string }> };
          };
          const outUrl = payload.primaryDataUrl || `${apiBase}${payload.image?.variants?.[0]?.url || ''}`;
          try {
            outBlob = await (await fetch(outUrl)).blob();
          } finally {
            // Privacy: remove the upload from the server as soon as the result is back.
            if (payload.image?.id) {
              void fetch(`${apiBase}/v1/images/${encodeURIComponent(payload.image.id)}`, { method: 'DELETE' }).catch(() => undefined);
            }
          }
        } else if (format === 'png') {
          outBlob = await optimizePng(pngBlob, quality);
        } else {
          outBlob = await encodeRasterInWorker(pngBlob, format, quality);
        }

        const dataUrl = await blobToDataUrl(outBlob);
        await chrome.downloads.download({
          url: dataUrl,
          filename,
          saveAs: false,
        });

        const savingsPercent =
          sourceBytes > 0
            ? Number((((sourceBytes - outBlob.size) / sourceBytes) * 100).toFixed(1))
            : 0;

        sendResponse({
          ok: true,
          filename,
          originalBytes: sourceBytes,
          optimizedBytes: outBlob.size,
          savingsPercent,
        });
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Export failed.' });
      }
    })();
    return true;
  }

  return false;
});
