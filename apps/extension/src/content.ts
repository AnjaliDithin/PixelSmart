import { initFigmaFloatingBox } from './figmaOverlay';

export interface PageImageInfo {
  src: string;
  alt: string;
  naturalWidth: number;
  naturalHeight: number;
  renderedWidth: number;
  renderedHeight: number;
  domain: string;
  extension: string;
  suggestedFormat: 'avif' | 'webp';
}

function inferExtension(url: string): string {
  try {
    const pathname = new URL(url, window.location.href).pathname;
    const match = pathname.match(/\.([a-zA-Z0-9]+)$/);
    return match ? match[1].toLowerCase() : 'unknown';
  } catch {
    return 'unknown';
  }
}

function collectPageImages(): PageImageInfo[] {
  const seen = new Set<string>();
  const results: PageImageInfo[] = [];

  for (const img of Array.from(document.images)) {
    const src = img.currentSrc || img.src;
    if (!src || seen.has(src)) continue;

    const ext = src.startsWith('data:image/svg') ? 'svg' : inferExtension(src);
    // SVGs may report 0×0 when they have no width/height, so only skip broken rasters.
    if (ext !== 'svg' && (img.naturalWidth === 0 || img.naturalHeight === 0)) continue;
    seen.add(src);

    let domain = window.location.hostname;
    try {
      domain = new URL(src, window.location.href).hostname;
    } catch {
      // ignore invalid URL
    }

    results.push({
      src,
      alt: img.alt || '',
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      renderedWidth: img.clientWidth,
      renderedHeight: img.clientHeight,
      domain,
      extension: ext,
      suggestedFormat: ext === 'png' ? 'webp' : 'avif',
    });
  }

  return results;
}

const win = window as unknown as { __pixelsmartScannerReady?: boolean };
if (!win.__pixelsmartScannerReady) {
  win.__pixelsmartScannerReady = true;
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'PIXELSMART_SCAN_IMAGES') {
      sendResponse({ images: collectPageImages() });
    } else if (message?.type === 'PIXELSMART_SHOW_FIGMA_BOX') {
      window.dispatchEvent(new CustomEvent('pixelsmart-show-figma-box'));
      sendResponse({ ok: true });
    }
    return false;
  });

  // Allow PixelSmart web portal (pixelsmart.vercel.app / localhost) to sync Figma token to the extension
  const isPortalHost =
    window.location.hostname === 'pixelsmart.vercel.app' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';
  if (isPortalHost) {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; token?: string; url?: string } | null;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'PIXELSMART_PING') {
        window.postMessage({ type: 'PIXELSMART_PONG' }, window.location.origin);
      } else if (data.type === 'PIXELSMART_CONNECT_FIGMA' && typeof data.token === 'string') {
        const cleanToken = data.token.trim();
        chrome.storage.local.get(['pixelsmartPrefs'], (res) => {
          const prefs = (res.pixelsmartPrefs as Record<string, unknown> | undefined) || {};
          chrome.storage.local.set(
            { pixelsmartPrefs: { ...prefs, figmaToken: cleanToken } },
            () => {
              window.postMessage({ type: 'PIXELSMART_FIGMA_CONNECTED' }, window.location.origin);
            }
          );
        });
      }
    });
    // Announce on load too: the page's own PING may have fired before this script ran.
    window.postMessage({ type: 'PIXELSMART_PONG' }, window.location.origin);
  }

  initFigmaFloatingBox();
}
