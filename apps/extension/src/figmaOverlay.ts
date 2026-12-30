import { brandMarkSvg, iconSvg } from './icons';

const DEFAULT_CLOUD_API = 'https://pixelsmart.vercel.app';

type FigmaFormat = 'webp' | 'avif' | 'jpeg' | 'png' | 'svg';

interface OverlayState {
  open: boolean;
  token: string;
  tokenDraft: string;
  apiBaseUrl: string;
  fileKey: string | null;
  nodeId: string | null;
  /** Selected layer's name from Figma's Layers panel (null if unknown). */
  layerName: string | null;
  exporting: boolean;
  format: FigmaFormat;
  /** Clarity 1–4: Figma renders at this multiple of the output size, then it is shrunk. */
  scale: number;
  /** Optional exact output size in px (aspect ratio kept). */
  width: string;
  height: string;
  quality: number;
  message: string;
  isError: boolean;
  posTop: number;
  posRight: number;
}

/**
 * Reads the Figma file key + selected node from the current figma.com URL.
 * Handles design/file/proto/board/make/slides/site/deck links, branch links
 * (/design/KEY/branch/BRANCH_KEY/...) and URL-encoded node ids.
 */
export function parseFigmaPath(
  pathname: string,
  search: string
): { fileKey: string | null; nodeId: string | null } {
  const match = pathname.match(/\/(?:design|file|proto|board|make|slides|site|deck)\/([a-zA-Z0-9]+)/);
  if (!match) return { fileKey: null, nodeId: null };
  const branch = pathname.match(/\/branch\/([a-zA-Z0-9]+)/);
  const fileKey = branch?.[1] || match[1];
  const rawNode = new URLSearchParams(search).get('node-id');
  let nodeId: string | null = null;
  if (rawNode) {
    let decoded = rawNode;
    try {
      decoded = decodeURIComponent(rawNode);
    } catch {
      // keep raw value
    }
    nodeId = decoded.replace(/-/g, ':');
  }
  return { fileKey, nodeId };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'
  );
}

/** A class token meaning "this row is selected" (not unselected / child-selected / hovered). */
const SELECTED_TOKEN = /selected/i;
const NOT_SELECTED_TOKEN = /unselected|notselected|child|ancestor|parent|descendant|hover|preselect/i;

function rowIsSelected(el: Element): boolean {
  if (el.getAttribute('aria-selected') === 'true') return true;
  return Array.from(el.classList).some((c) => SELECTED_TOKEN.test(c) && !NOT_SELECTED_TOKEN.test(c));
}

function rowName(row: Element): string | null {
  const nameEl =
    row.querySelector('[class*="layerName" i], [class*="layer_name" i], [class*="rowName" i], [class*="object_name" i]') ||
    null;
  const text = (nameEl?.textContent || row.getAttribute('aria-label') || row.textContent || '').replace(/\s+/g, ' ').trim();
  return text && text.length <= 200 ? text : null;
}

/**
 * Name of the layer selected in Figma's Layers panel, read from the page itself:
 * no Figma API call (personal-token API limits are strict, especially on Free plans).
 * Returns null unless exactly one layer row is selected, so the name always
 * matches the layer that will be exported.
 */
export function readSelectedLayerName(root: ParentNode = document): string | null {
  const rows = Array.from(
    root.querySelectorAll('[class*="object_row" i], [role="treeitem"], [data-testid*="layer-row" i]')
  ).filter(rowIsSelected);
  // Nested matches (a row and its inner wrapper) count once.
  const top = rows.filter((r) => !rows.some((o) => o !== r && o.contains(r)));
  if (top.length !== 1) return null;
  return rowName(top[0]);
}

/** "Rectangle 8" → "rectangle-8" (same rule as the Figma plugin's default). */
export function webFileBase(name: string): string {
  const words = String(name || '')
    .trim()
    .replace(/\.(png|jpe?g|webp|avif|gif|svg)$/i, '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .normalize('NFC')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^\p{L}\p{M}\p{N}.]+|(?<=\D)\.|\.(?=\D)/u)
    .map((w) => w.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
  const base = words.join('-').toLowerCase();
  return (base.length > 80 ? base.slice(0, 80).replace(/[-.]+$/, '') : base) || 'figma-asset';
}

function currentFileName(): string {
  return (document.title || 'figma').replace(/\s*[–-]\s*Figma\s*$/i, '').trim() || 'figma';
}

function extensionAlive(): boolean {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

export function initFigmaFloatingBox(): void {
  if (!/(^|\.)figma\.com$/.test(window.location.hostname)) return;
  if (document.getElementById('pixelsmart-figma-root')) return;

  const host = document.createElement('div');
  host.id = 'pixelsmart-figma-root';
  host.style.cssText =
    'position:fixed;top:64px;right:256px;z-index:2147483647;font-family:system-ui,-apple-system,sans-serif;';
  const shadow = host.attachShadow({ mode: 'open' });
  (document.body || document.documentElement).appendChild(host);

  const state: OverlayState = {
    open: true,
    token: '',
    tokenDraft: '',
    apiBaseUrl: DEFAULT_CLOUD_API,
    fileKey: null,
    nodeId: null,
    layerName: null,
    exporting: false,
    format: 'webp',
    scale: 2,
    width: '',
    height: '',
    quality: 80,
    message: '',
    isError: false,
    posTop: 64,
    posRight: 256,
  };

  let lastLocKey = '';

  function applyHostPosition() {
    host.style.top = `${Math.max(8, Math.min(window.innerHeight - 60, state.posTop))}px`;
    host.style.right = `${Math.max(8, Math.min(window.innerWidth - 120, state.posRight))}px`;
  }

  function savePrefsPatch(patch: Record<string, unknown>) {
    if (!extensionAlive()) return;
    chrome.storage.local.get(['pixelsmartPrefs'], (res) => {
      const prefs = (res.pixelsmartPrefs as Record<string, unknown> | undefined) || {};
      chrome.storage.local.set({ pixelsmartPrefs: { ...prefs, ...patch } });
    });
  }

  /**
   * Only reads the URL — no Figma API call happens on selection change.
   * Figma's REST rate limits for personal tokens are strict, so the API is
   * called once, when the user clicks Export.
   */
  function refreshSelectionFromUrl(force = false) {
    if (!host.isConnected) {
      (document.body || document.documentElement).appendChild(host);
    }
    const { fileKey, nodeId } = parseFigmaPath(window.location.pathname, window.location.search);
    const locKey = `${fileKey || ''}|${nodeId || ''}`;
    const layerName = nodeId ? readSelectedLayerName() : null;
    if (!force && locKey === lastLocKey) {
      // Same layer: only redraw if its name appeared or was renamed (never while typing in the box).
      if (layerName !== state.layerName && !(shadow.activeElement instanceof HTMLInputElement)) {
        state.layerName = layerName;
        render();
      }
      return;
    }
    state.layerName = layerName;
    lastLocKey = locKey;
    state.fileKey = fileKey;
    state.nodeId = nodeId;
    if (!state.exporting) {
      state.message = '';
      state.isError = false;
    }
    render();
  }

  function hasSelection(): boolean {
    return Boolean(state.fileKey && state.nodeId && state.nodeId !== '0:1');
  }

  function runExport() {
    if (!hasSelection() || !state.token || state.exporting) return;
    if (!extensionAlive()) {
      state.message = 'PixelSmart was updated or reloaded. Refresh this Figma tab (F5) and try again.';
      state.isError = true;
      render();
      return;
    }
    state.exporting = true;
    state.message = `Exporting as ${state.format.toUpperCase()}…`;
    state.isError = false;
    render();

    const nodeLabel = (state.nodeId || '').replace(/[:;]/g, '-');
    try {
      chrome.runtime.sendMessage(
        {
          type: 'PIXELSMART_FIGMA_EXPORT',
          fileKey: state.fileKey,
          nodeId: state.nodeId,
          name: state.layerName ? webFileBase(state.layerName) : `${currentFileName()}-${nodeLabel}`,
          format: state.format,
          scale: state.scale,
          width: Number(state.width) > 0 ? Math.round(Number(state.width)) : undefined,
          height: Number(state.height) > 0 ? Math.round(Number(state.height)) : undefined,
          quality: state.quality,
          apiBaseUrl: state.apiBaseUrl,
          token: state.token,
        },
        (resp?: {
          ok?: boolean;
          filename?: string;
          originalBytes?: number;
          optimizedBytes?: number;
          savingsPercent?: number;
          error?: string;
        }) => {
          state.exporting = false;
          const lastErr = chrome.runtime.lastError;
          if (lastErr || !resp?.ok) {
            state.message = resp?.error || lastErr?.message || 'Export failed.';
            state.isError = true;
          } else {
            const origKb = ((resp.originalBytes ?? 0) / 1024).toFixed(1);
            const optKb = ((resp.optimizedBytes ?? 0) / 1024).toFixed(1);
            state.message = `Saved ${resp.filename} (${origKb} → ${optKb} KB, ${resp.savingsPercent}% smaller)`;
            state.isError = false;
          }
          render();
        }
      );
    } catch {
      state.exporting = false;
      state.message = 'PixelSmart was updated or reloaded. Refresh this Figma tab (F5) and try again.';
      state.isError = true;
      render();
    }
  }

  function attachDrag(handleEl: HTMLElement | null) {
    if (!handleEl) return;
    handleEl.style.cursor = 'move';
    handleEl.addEventListener('mousedown', (startEvt) => {
      if ((startEvt.target as HTMLElement)?.tagName === 'BUTTON') return;
      startEvt.preventDefault();
      const startX = startEvt.clientX;
      const startY = startEvt.clientY;
      const initTop = state.posTop;
      const initRight = state.posRight;

      const onMove = (moveEvt: MouseEvent) => {
        state.posTop = initTop + (moveEvt.clientY - startY);
        state.posRight = initRight - (moveEvt.clientX - startX);
        applyHostPosition();
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        savePrefsPatch({ figmaBoxTop: state.posTop, figmaBoxRight: state.posRight });
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  function render() {
    applyHostPosition();
    if (!state.fileKey) {
      shadow.innerHTML = '';
      return;
    }

    const styles = `
      <style>
        * { box-sizing: border-box; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
        .ic { display: block; flex-shrink: 0; }
        .pill { background: #fff; color: #0f172a; border: 1px solid #e2e8f0; border-radius: 999px; padding: 5px 12px 5px 5px; font-size: 12px; font-weight: 700; cursor: pointer; box-shadow: 0 8px 24px rgba(15,23,42,0.22); display: flex; align-items: center; gap: 7px; }
        .pill:hover { border-color: #93c5fd; }
        .logo { width: 24px; height: 24px; border-radius: 7px; background: linear-gradient(135deg, #3b82f6, #1d4ed8); color: #fff; display: grid; place-items: center; }
        .box { width: 272px; background: #fff; color: #0f172a; border: 1px solid #e2e8f0; border-radius: 14px; box-shadow: 0 16px 40px rgba(15,23,42,0.22); overflow: hidden; }
        .head { padding: 10px 10px 10px 12px; display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; user-select: none; border-bottom: 1px solid #f1f5f9; }
        .head .title { display: flex; align-items: center; gap: 8px; font-weight: 700; }
        .head .title small { display: block; font-weight: 500; color: #64748b; font-size: 11px; }
        .icon-btn { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 7px; border: 1px solid #e2e8f0; background: #fff; color: #475569; cursor: pointer; padding: 0; }
        .icon-btn:hover { background: #f1f5f9; color: #0f172a; }
        .body { padding: 12px; display: flex; flex-direction: column; gap: 10px; font-size: 12px; }
        .sel { display: flex; align-items: center; gap: 9px; border-radius: 10px; padding: 8px 10px; border: 1px solid #e2e8f0; background: #f8fafc; color: #64748b; }
        .sel.on { background: #eff6ff; border-color: #bfdbfe; color: #2563eb; }
        .sel div { min-width: 0; }
        .sel strong { display: block; font-size: 12px; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .sel small { color: #64748b; font-size: 11px; }
        .lbl { font-size: 11.5px; font-weight: 600; color: #334155; display: flex; justify-content: space-between; margin-bottom: 5px; }
        .lbl output { color: #2563eb; font-weight: 700; }
        .chips { display: grid; gap: 4px; }
        .chips.f4 { grid-template-columns: repeat(4, 1fr); }
        .chips.f5 { grid-template-columns: repeat(5, 1fr); }
        .size-row { display: grid; grid-template-columns: 1fr auto 1fr; gap: 6px; align-items: center; color: #64748b; font-weight: 600; }
        .size-row input { padding: 7px 8px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 12px; width: 100%; min-width: 0; background: #fff; box-sizing: border-box; }
        .chip { border: 1px solid #e2e8f0; background: #fff; color: #0f172a; border-radius: 7px; padding: 6px 2px; font-size: 11.5px; font-weight: 600; cursor: pointer; }
        .chip:hover { border-color: #93c5fd; }
        .chip.active { background: #2563eb; color: #fff; border-color: #2563eb; }
        input[type="range"] { width: 100%; margin: 0; accent-color: #2563eb; }
        label.field { display: flex; flex-direction: column; gap: 5px; font-size: 11.5px; font-weight: 600; color: #334155; }
        input[type="password"] { padding: 8px 9px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 12px; width: 100%; background: #fff; }
        .btn { display: flex; align-items: center; justify-content: center; gap: 7px; background: #2563eb; color: #fff; border: none; border-radius: 9px; padding: 10px; font-size: 12.5px; font-weight: 600; cursor: pointer; width: 100%; }
        .btn:hover:not(:disabled) { background: #1d4ed8; }
        .btn:disabled { opacity: 0.45; cursor: not-allowed; }
        button:focus-visible, input:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
        .msg { display: flex; gap: 7px; align-items: flex-start; font-size: 11.5px; padding: 8px 9px; border-radius: 8px; background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; word-break: break-word; }
        .msg.err { background: #fef2f2; color: #b91c1c; border-color: #fecaca; }
        .link { display: inline-flex; align-items: center; gap: 5px; background: none; border: none; color: #64748b; font-size: 11.5px; cursor: pointer; padding: 0; align-self: center; }
        .link:hover { color: #2563eb; }
        .hint { color: #64748b; font-size: 11.5px; line-height: 1.45; }
        .connect { display: flex; flex-direction: column; gap: 6px; padding: 10px; border-radius: 10px; background: #eff6ff; border: 1px solid #bfdbfe; }
        .connect .lbl span { display: inline-flex; align-items: center; gap: 5px; color: #1d4ed8; }
        .connect-row { display: flex; gap: 6px; }
        .connect-row input { flex: 1; min-width: 0; padding: 7px 9px; border: 1px solid #93c5fd; border-radius: 8px; font-size: 12px; background: #fff; }
        .btn.sm { width: auto; padding: 7px 12px; font-size: 12px; }
        .hint .ic { display: inline-block; vertical-align: -1px; color: #2563eb; }
        .pill svg { display: block; }
        .intro { display: flex; gap: 9px; align-items: flex-start; }
        .intro .badge { width: 30px; height: 30px; border-radius: 50%; background: #eff6ff; color: #2563eb; display: grid; place-items: center; flex-shrink: 0; }
      </style>
    `;

    const logo = brandMarkSvg(26);

    if (!state.open) {
      shadow.innerHTML = `${styles}<button class="pill" id="ps-open" aria-label="Open PixelSmart">${logo} PixelSmart</button>`;
      shadow.getElementById('ps-open')?.addEventListener('click', () => {
        state.open = true;
        render();
      });
      return;
    }

    const selected = hasSelection();
    const canExport = Boolean(state.token && selected && !state.exporting);

    // Compact one-time connect row; the export options stay visible underneath.
    const tokenRow = state.token
      ? ''
      : `
      <div class="connect">
        <div class="lbl"><span>${iconSvg('key', 12)} Connect Figma (one time)</span></div>
        <div class="connect-row">
          <input id="ps-token" type="password" placeholder="Paste token figd_…" autocomplete="off" value="${escapeHtml(state.tokenDraft)}" aria-label="Figma personal access token" />
          <button class="btn sm" id="ps-save-token">Connect</button>
        </div>
        <span class="hint">Figma → Settings → Security → Personal access tokens, with <b>File content: read</b>. Saved only in this browser.</span>
      </div>
    `;

    const exporter = `
      <div class="sel ${selected ? 'on' : ''}">
        ${iconSvg(selected ? 'layers' : 'pen', 18)}
        <div>
          <strong>${selected ? escapeHtml(state.layerName || `Layer ${state.nodeId || ''}`) : 'Select a frame'}</strong>
          <small>${selected ? escapeHtml(currentFileName()) : 'Click a frame or layer on the canvas'}</small>
        </div>
      </div>

      <div>
        <div class="lbl">Format</div>
        <div class="chips f5">
          ${(['webp', 'avif', 'jpeg', 'png', 'svg'] as FigmaFormat[])
            .map(
              (f) =>
                `<button class="chip ${state.format === f ? 'active' : ''}" data-fmt="${f}" aria-pressed="${state.format === f}">${f.toUpperCase()}</button>`
            )
            .join('')}
        </div>
      </div>

      <span class="hint">${iconSvg('logo', 11)} ${
        state.format === 'svg'
          ? 'Vector export: code cleaned and image fills recompressed.'
          : state.format === 'png'
            ? 'PNG is optimized (smart colour reduction, transparency kept).'
            : `Exported straight to ${state.format.toUpperCase()} and compressed.`
      }</span>

      <div>
        <div class="lbl"><span>Size</span><span style="font-weight:400;color:#64748b">optional, keeps shape</span></div>
        <div class="size-row">
          <input id="ps-w" type="number" min="1" max="16000" inputmode="numeric" placeholder="Width" value="${escapeHtml(state.width)}" aria-label="Width in pixels" />
          <span aria-hidden="true">×</span>
          <input id="ps-h" type="number" min="1" max="16000" inputmode="numeric" placeholder="Height" value="${escapeHtml(state.height)}" aria-label="Height in pixels" />
        </div>
      </div>

      ${state.format === 'svg' ? '' : `<div>
        <div class="lbl">Clarity</div>
        <div class="chips f5">
          ${[1, 1.5, 2, 3, 4]
            .map(
              (s) =>
                `<button class="chip ${state.scale === s ? 'active' : ''}" data-scale="${s}" aria-pressed="${state.scale === s}">${s}x</button>`
            )
            .join('')}
        </div>
      </div>

      <div>
        <div class="lbl"><span>Quality</span><output id="ps-quality-label">${state.quality}</output></div>
        <input id="ps-quality" type="range" min="10" max="100" value="${state.quality}" aria-label="Quality" />
      </div>`}

      <button class="btn" id="ps-export" ${canExport ? '' : 'disabled'}>
        ${iconSvg('download', 15)}
        ${
          state.exporting
            ? 'Exporting…'
            : !state.token
              ? 'Connect Figma to export'
              : !selected
                ? 'Select a frame to export'
                : state.format === 'svg'
                  ? 'Export SVG'
                  : `Export ${state.format.toUpperCase()}${state.scale > 1 ? ` · ${state.scale}x clarity` : ''}`
        }
      </button>
      ${
        state.message
          ? `<div class="msg ${state.isError ? 'err' : ''}" role="status">${iconSvg(state.isError ? 'alert' : 'checkCircle', 14)}<span>${escapeHtml(state.message)}</span></div>`
          : ''
      }
      ${state.token ? `<button class="link" id="ps-reset-token">${iconSvg('key', 12)} Change token</button>` : ''}
    `;

    shadow.innerHTML = `
      ${styles}
      <div class="box" role="dialog" aria-label="PixelSmart export">
        <div class="head" id="ps-drag">
          <span class="title">${logo}<span>PixelSmart<small>Export &amp; compress</small></span></span>
          <button class="icon-btn" id="ps-min" title="Minimize" aria-label="Minimize">${iconSvg('minus', 14)}</button>
        </div>
        <div class="body">${tokenRow}${exporter}</div>
      </div>
    `;

    attachDrag(shadow.getElementById('ps-drag'));

    shadow.getElementById('ps-min')?.addEventListener('click', () => {
      state.open = false;
      render();
    });

    const saveToken = () => {
      const val = (shadow.getElementById('ps-token') as HTMLInputElement | null)?.value?.trim() || '';
      if (!val) return;
      state.token = val;
      state.tokenDraft = '';
      savePrefsPatch({ figmaToken: val });
      refreshSelectionFromUrl(true);
    };
    shadow.getElementById('ps-save-token')?.addEventListener('click', saveToken);
    shadow.getElementById('ps-token')?.addEventListener('input', (e) => {
      state.tokenDraft = (e.target as HTMLInputElement).value;
    });
    shadow.getElementById('ps-token')?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') saveToken();
    });

    shadow.getElementById('ps-reset-token')?.addEventListener('click', () => {
      state.token = '';
      state.message = '';
      savePrefsPatch({ figmaToken: '' });
      render();
    });

    shadow.querySelectorAll<HTMLButtonElement>('[data-fmt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const f = btn.dataset.fmt as FigmaFormat | undefined;
        if (f) {
          state.format = f;
          render();
        }
      });
    });

    shadow.querySelectorAll<HTMLButtonElement>('[data-scale]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.scale = Number(btn.dataset.scale) || 2;
        render();
      });
    });

    // Typing must not re-render the box (that would steal focus).
    shadow.getElementById('ps-w')?.addEventListener('input', (e) => {
      state.width = (e.target as HTMLInputElement).value;
    });
    shadow.getElementById('ps-h')?.addEventListener('input', (e) => {
      state.height = (e.target as HTMLInputElement).value;
    });

    shadow.getElementById('ps-quality')?.addEventListener('input', (e) => {
      state.quality = Number((e.target as HTMLInputElement).value) || 80;
      const lbl = shadow.getElementById('ps-quality-label');
      if (lbl) lbl.textContent = String(state.quality);
    });

    shadow.getElementById('ps-export')?.addEventListener('click', runExport);
  }

  chrome.storage.local.get(['pixelsmartPrefs'], (res) => {
    const prefs = res.pixelsmartPrefs as
      | { figmaToken?: string; apiBaseUrl?: string; figmaBoxTop?: number; figmaBoxRight?: number }
      | undefined;
    if (prefs?.figmaToken) state.token = prefs.figmaToken;
    if (prefs?.apiBaseUrl && !prefs.apiBaseUrl.includes('localhost:4100')) {
      state.apiBaseUrl = prefs.apiBaseUrl;
    }
    if (typeof prefs?.figmaBoxTop === 'number') state.posTop = prefs.figmaBoxTop;
    if (typeof prefs?.figmaBoxRight === 'number') state.posRight = prefs.figmaBoxRight;
    refreshSelectionFromUrl(true);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.pixelsmartPrefs?.newValue) {
      const next = changes.pixelsmartPrefs.newValue as { figmaToken?: string; apiBaseUrl?: string };
      if (typeof next.figmaToken === 'string' && next.figmaToken !== state.token) {
        state.token = next.figmaToken;
        refreshSelectionFromUrl(true);
      }
      if (typeof next.apiBaseUrl === 'string' && next.apiBaseUrl.trim()) {
        state.apiBaseUrl = next.apiBaseUrl;
      }
    }
  });

  window.addEventListener('popstate', () => refreshSelectionFromUrl());
  window.addEventListener('pixelsmart-show-figma-box', () => {
    state.open = true;
    state.posTop = 64;
    state.posRight = 256;
    refreshSelectionFromUrl(true);
  });
  // Figma updates ?node-id= via history.replaceState (no event), so poll the URL.
  setInterval(() => refreshSelectionFromUrl(), 500);
}
