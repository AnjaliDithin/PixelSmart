figma.showUI(__html__, { width: 360, height: 640, themeColors: true });

interface ExportRequest {
  type: 'export-selection';
  vector?: boolean;
  /** Clarity 1–4: Figma renders at this multiple of the output size; the UI then shrinks it. */
  clarity?: number;
  /** Optional exact output size in px (aspect ratio kept). Default: the layer's own size. */
  width?: number;
  height?: number;
}
interface SavePrefsRequest {
  type: 'save-prefs';
  prefs: unknown;
}

/** Guard against exports big enough to freeze Figma or run out of memory. */
const MAX_SIDE_PX = 16384;
const MAX_PIXELS = 64_000_000;
/** Only the user's own export settings are stored (never file content). */
const PREFS_KEY = 'pixelsmart-prefs-v1';

function sendSelectionSummary() {
  const selection = figma.currentPage.selection;
  figma.ui.postMessage({
    type: 'selection-changed',
    count: selection.length,
    names: selection.slice(0, 3).map((n) => n.name),
    first: selection[0]
      ? {
          name: selection[0].name,
          parentName: parentName(selection[0]),
          isImage: hasImageFill(selection[0]),
          width: 'width' in selection[0] ? Math.round(selection[0].width) : 0,
          height: 'height' in selection[0] ? Math.round(selection[0].height) : 0,
        }
      : null,
  });
}

/** True when the layer shows a picture (an image fill), used to name files like "hero-image". */
function hasImageFill(node: SceneNode): boolean {
  if (!('fills' in node)) return false;
  const fills = node.fills;
  return Array.isArray(fills) && fills.some((f: Paint) => f.type === 'IMAGE' && f.visible !== false);
}

/** Output size: custom width/height (aspect ratio kept) or the layer's own size. */
function fitSize(w: number, h: number, width?: number, height?: number): { width: number; height: number } {
  const fx = width && w ? width / w : Infinity;
  const fy = height && h ? height / h : Infinity;
  const f = Math.min(fx, fy);
  const k = isFinite(f) && f > 0 ? f : 1;
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

function parentName(node: SceneNode): string {
  const p = node.parent;
  return p && p.type !== 'PAGE' && p.type !== 'DOCUMENT' ? p.name : '';
}

figma.on('selectionchange', sendSelectionSummary);
figma.on('currentpagechange', sendSelectionSummary);

figma.ui.onmessage = async (msg: ExportRequest | SavePrefsRequest) => {
  if (msg.type === 'save-prefs') {
    await figma.clientStorage.setAsync(PREFS_KEY, msg.prefs).catch(() => undefined);
    return;
  }
  if (msg.type !== 'export-selection') return;

  const selection = figma.currentPage.selection;
  if (selection.length === 0) {
    figma.ui.postMessage({ type: 'error', message: 'Select at least one frame or layer first.' });
    return;
  }

  // Raw bytes (Uint8Array) are sent as-is: far less memory than number arrays.
  const assets: Array<{
    name: string;
    parentName: string;
    isImage: boolean;
    bytes: Uint8Array;
    scale: number;
    width: number;
    height: number;
    kind: 'png' | 'svg';
  }> = [];
  const skipped: string[] = [];

  try {
    for (const node of selection) {
      if (!('exportAsync' in node)) continue;
      const baseW = 'width' in node ? Math.round(node.width) : 0;
      const baseH = 'height' in node ? Math.round(node.height) : 0;
      const info = { name: node.name || '', parentName: parentName(node), isImage: hasImageFill(node) };

      const okNum = (v: unknown) => (typeof v === 'number' && isFinite(v) && v > 0 && v <= 16000 ? v : undefined);
      const target = fitSize(baseW, baseH, okNum(msg.width), okNum(msg.height));

      if (msg.vector) {
        const bytes = await node.exportAsync({ format: 'SVG', svgOutlineText: true, svgIdAttribute: false });
        assets.push({ ...info, bytes, scale: 1, width: target.width, height: target.height, kind: 'svg' });
        continue;
      }

      // Render enough real pixels for the output size × clarity (Figma's max is 4×).
      const clarity = typeof msg.clarity === 'number' && msg.clarity >= 1 && msg.clarity <= 4 ? msg.clarity : 1;
      const fit = baseW > 0 ? target.width / baseW : 1;
      const renderScale = Math.min(4, Math.max(0.01, Math.round(fit * clarity * 100) / 100));
      const rw = Math.round(baseW * renderScale);
      const rh = Math.round(baseH * renderScale);
      if (rw > MAX_SIDE_PX || rh > MAX_SIDE_PX || rw * rh > MAX_PIXELS) {
        skipped.push(`${info.name || 'layer'} (${target.width}×${target.height} @ ${clarity}x clarity)`);
        continue;
      }
      const bytes = await node.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: renderScale } });
      assets.push({ ...info, bytes, scale: clarity, width: target.width, height: target.height, kind: 'png' });    }
  } catch (err) {
    figma.ui.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : 'Figma could not export this selection.',
    });
    return;
  }

  if (assets.length === 0 && skipped.length > 0) {
    figma.ui.postMessage({
      type: 'error',
      message: `Too large to export: ${skipped.join(', ')}. Try a smaller size or clarity.`,
    });
    return;
  }

  figma.ui.postMessage({ type: 'exported-assets', assets, skipped });
};

sendSelectionSummary();
figma.clientStorage
  .getAsync(PREFS_KEY)
  .then((prefs) => {
    if (prefs) figma.ui.postMessage({ type: 'prefs', prefs });
  })
  .catch(() => undefined);
