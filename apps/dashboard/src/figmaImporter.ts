import { zipSync } from 'fflate';
import { optimizeInBrowser } from './localBrowserEngine';
import { compressSameFormat } from './compress';
import { optimizeSvg } from './svg';
import { recompressEmbeddedImages } from './svgEmbedded';
import { fitFactor, resizeClear, scaleSvg, targetSize } from './resize';

/**
 * Browser-only Figma export: everything runs on this page with the user's own
 * token (api.figma.com and Figma's image storage both allow CORS), so it works
 * on any computer without the extension or the desktop app.
 * API usage is kept low because Figma rate-limits personal tokens:
 *   load frames = 1 call, previews = 1 call, each export = 1 call.
 */

export type FigmaExportFormat = 'webp' | 'avif' | 'jpeg' | 'png' | 'svg';

export interface FigmaFrameNode {
  id: string;
  name: string;
  pageName: string;
  type: string;
  width: number;
  height: number;
}

export interface FigmaOptimizedAsset {
  id: string;
  filename: string;
  width: number;
  height: number;
  originalBytes: number;
  optimizedBytes: number;
  savingsPercent: number;
  url: string;
  bytes: Uint8Array;
}

interface RawFigmaNode {
  id: string;
  name: string;
  type: string;
  visible?: boolean;
  fills?: { type: string; visible?: boolean }[];
  absoluteBoundingBox?: { width?: number; height?: number };
  children?: RawFigmaNode[];
}

export interface FigmaLayer extends FigmaFrameNode {
  depth: number;
  isImage: boolean;
}

const LAYER_TYPES = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'SECTION', 'GROUP', 'INSTANCE', 'BOOLEAN_OPERATION', 'VECTOR']);
const TYPE_LABEL: Record<string, string> = {
  FRAME: 'Frame', GROUP: 'Group', COMPONENT: 'Component', COMPONENT_SET: 'Variants', INSTANCE: 'Instance',
  SECTION: 'Section', VECTOR: 'Vector', BOOLEAN_OPERATION: 'Vector', CANVAS: 'Page',
};

/**
 * One API call: every exportable layer inside the linked frame, with picture
 * layers (image fills) flagged, so single images can be exported one by one.
 * The Figma embed is view-only, so this list is how layers get picked.
 */
export async function fetchFigmaLayers(
  fileKey: string,
  nodeId: string,
  token: string
): Promise<{ fileName: string; layers: FigmaLayer[] }> {
  if (!token.trim()) throw new Error('Connect your Figma token first.');
  const res = await figmaFetch(
    `https://api.figma.com/v1/files/${fileKey}/nodes?ids=${encodeURIComponent(nodeId)}`,
    token
  );
  const json = (await res.json()) as { name?: string; nodes?: Record<string, { document?: RawFigmaNode } | null> };
  const root = json.nodes?.[nodeId]?.document;
  if (!root) throw new Error('The layer in this link was not found. Copy a fresh link from Figma.');

  const layers: FigmaLayer[] = [];
  const walk = (node: RawFigmaNode, depth: number) => {
    if (node.visible === false || layers.length >= 500 || depth > 12) return;
    const isImage = (node.fills ?? []).some((f) => f.type === 'IMAGE' && f.visible !== false);
    if (depth === 0 || isImage || LAYER_TYPES.has(node.type)) {
      layers.push({
        id: node.id,
        name: node.name || node.id,
        pageName: isImage ? 'Image' : TYPE_LABEL[node.type] || 'Layer',
        type: node.type,
        width: Math.round(node.absoluteBoundingBox?.width ?? 0),
        height: Math.round(node.absoluteBoundingBox?.height ?? 0),
        depth,
        isImage,
      });
    }
    // Vectors and pictures are leaves for export purposes.
    if (node.type === 'VECTOR' || node.type === 'BOOLEAN_OPERATION') return;
    for (const child of node.children ?? []) walk(child, depth + 1);
  };
  walk(root, 0);
  return { fileName: json.name || 'Figma file', layers };
}

/**
 * One light API call (depth=1): the linked layer's real Figma name, type and size,
 * so the box shows "Hero image" instead of the node id "122:8".
 */
export async function fetchFigmaNodeInfo(
  fileKey: string,
  nodeId: string,
  token: string
): Promise<{ fileName: string; layer: FigmaLayer }> {
  const res = await figmaFetch(
    `https://api.figma.com/v1/files/${fileKey}/nodes?ids=${encodeURIComponent(nodeId)}&depth=1`,
    token
  );
  const json = (await res.json()) as { name?: string; nodes?: Record<string, { document?: RawFigmaNode } | null> };
  const node = json.nodes?.[nodeId]?.document;
  if (!node) throw new Error('The layer in this link was not found. Copy a fresh link from Figma.');
  const isImage = (node.fills ?? []).some((f) => f.type === 'IMAGE' && f.visible !== false);
  return {
    fileName: json.name || 'Figma file',
    layer: {
      id: node.id,
      name: node.name || node.id,
      pageName: isImage ? 'Image' : TYPE_LABEL[node.type] || 'Layer',
      type: node.type,
      width: Math.round(node.absoluteBoundingBox?.width ?? 0),
      height: Math.round(node.absoluteBoundingBox?.height ?? 0),
      depth: 0,
      isImage,
    },
  };
}

const EXPORTABLE = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'SECTION', 'GROUP', 'INSTANCE']);

/**
 * Accepts any figma.com file link (with or without https://, www., branch
 * segments or encoded node ids) and returns the file key, node id and a
 * clean https URL that is safe to open in a new tab.
 */
export function parseFigmaUrl(rawUrl: string): { fileKey: string; nodeId?: string; url: string } {
  let trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Paste a Figma link first.');
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed.replace(/^\/+/, '')}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('That is not a valid link. Copy it from Figma → Share → Copy link.');
  }

  if (!/(^|\.)figma\.com$/i.test(parsed.hostname)) {
    throw new Error('The link must be a figma.com link.');
  }
  parsed.protocol = 'https:';

  const match = parsed.pathname.match(/\/(?:design|file|proto|board|make|slides|site|deck)\/([a-zA-Z0-9]+)/);
  const branch = parsed.pathname.match(/\/branch\/([a-zA-Z0-9]+)/);
  if (!match) {
    throw new Error('This link does not point to a Figma file. Open the file and copy the link from the address bar.');
  }

  const rawNode = parsed.searchParams.get('node-id');
  let nodeId: string | undefined;
  if (rawNode) {
    let decoded = rawNode;
    try {
      decoded = decodeURIComponent(rawNode);
    } catch {
      // keep raw value
    }
    nodeId = decoded.replace(/-/g, ':');
  }
  return { fileKey: branch?.[1] || match[1], nodeId, url: parsed.toString() };
}

async function figmaFetch(url: string, token: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'X-Figma-Token': token.trim() } });
  } catch {
    throw new Error('Could not reach Figma. Check your internet connection and try again.');
  }
  if (res.ok) return res;

  const body = (await res.json().catch(() => ({}))) as { err?: string; message?: string };
  const detail = body.err || body.message || '';
  if (res.status === 429) {
    const retry = Number(res.headers.get('Retry-After'));
    const wait = retry > 0 ? (retry > 3600 ? ` in about ${Math.ceil(retry / 3600)} h` : ` in ${Math.ceil(retry / 60)} min`) : ' later';
    const lowSeat = res.headers.get('X-Figma-Rate-Limit-Type') === 'low';
    const plan = res.headers.get('X-Figma-Plan-Tier');
    const why = lowSeat || plan === 'starter'
      ? 'Free plans and View/Collab seats only get a few exports a month.'
      : 'The limit is per Figma account, so a new token will not help.';
    throw new Error(`Figma API limit reached. Try again${wait}. ${why} Use the PixelSmart desktop plugin instead: it has no limit.`);
  }
  if (res.status === 403) {
    throw new Error(
      `Figma refused the token${detail ? ` (${detail})` : ''}. Create a new one with the “File content: read” scope, from an account that can open this file.`
    );
  }
  if (res.status === 404) {
    throw new Error('File not found. Check the link, and that this token’s account can open the file.');
  }
  throw new Error(detail || `Figma error (HTTP ${res.status}).`);
}

function toFrame(node: RawFigmaNode, pageName: string): FigmaFrameNode {
  return {
    id: node.id,
    name: node.name || node.id,
    pageName,
    type: node.type,
    width: Math.round(node.absoluteBoundingBox?.width ?? 0),
    height: Math.round(node.absoluteBoundingBox?.height ?? 0),
  };
}

function collectFramesFromPage(page: RawFigmaNode, pageName: string): FigmaFrameNode[] {
  return (page.children ?? []).filter((c) => EXPORTABLE.has(c.type)).map((c) => toFrame(c, pageName));
}

/** One API call. If the link points at a layer, that layer (and its frames) are returned. */
export async function fetchFigmaFrames(
  figmaUrl: string,
  token: string
): Promise<{ fileKey: string; fileName: string; frames: FigmaFrameNode[]; focusedId?: string }> {
  if (!token.trim()) throw new Error('Paste your Figma token.');
  const { fileKey, nodeId } = parseFigmaUrl(figmaUrl);

  if (nodeId && nodeId !== '0:1') {
    const res = await figmaFetch(
      `https://api.figma.com/v1/files/${fileKey}/nodes?ids=${encodeURIComponent(nodeId)}&depth=2`,
      token
    );
    const json = (await res.json()) as { name?: string; nodes?: Record<string, { document?: RawFigmaNode } | null> };
    const root = json.nodes?.[nodeId]?.document;
    if (!root) throw new Error('The layer in this link was not found. Copy a fresh link from Figma.');
    const frames: FigmaFrameNode[] =
      root.type === 'CANVAS'
        ? collectFramesFromPage(root, root.name || 'Page')
        : [toFrame(root, 'Linked layer'), ...collectFramesFromPage(root, root.name || 'Linked layer')];
    return { fileKey, fileName: json.name || 'Figma file', frames, focusedId: root.type === 'CANVAS' ? undefined : root.id };
  }

  const res = await figmaFetch(`https://api.figma.com/v1/files/${fileKey}?depth=2`, token);
  const json = (await res.json()) as { name?: string; document?: RawFigmaNode };
  const frames: FigmaFrameNode[] = [];
  for (const page of json.document?.children ?? []) {
    if (page.type === 'CANVAS') frames.push(...collectFramesFromPage(page, page.name || 'Page'));
  }
  return { fileKey, fileName: json.name || 'Figma file', frames };
}

/** One API call for up to 100 small previews. */
export async function fetchFigmaThumbnails(
  fileKey: string,
  token: string,
  frameIds: string[]
): Promise<Record<string, string>> {
  const ids = frameIds.slice(0, 100);
  if (!fileKey || !token.trim() || ids.length === 0) return {};
  const res = await figmaFetch(
    `https://api.figma.com/v1/images/${fileKey}?ids=${encodeURIComponent(ids.join(','))}&format=png&scale=0.2`,
    token
  );
  const json = (await res.json()) as { images?: Record<string, string | null> };
  const out: Record<string, string> = {};
  for (const [id, url] of Object.entries(json.images ?? {})) if (url) out[id] = url;
  return out;
}

/** Web-friendly file name from a Figma layer name, same rule as the plugin's default:
 *  "Featured work – laptop mockup.png" → "featured-work-laptop-mockup". */
export function safeBaseName(name: string): string {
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
  return (base.length > 80 ? base.slice(0, 80).replace(/[-.]+$/, '') : base) || 'figma-frame';
}

/**
 * Figma render scale needed for a frame: enough pixels for the exact output size × clarity
 * (Figma allows 0.01–4). Rendering bigger and shrinking gives real, not just sharpened, detail.
 */
export function figmaRenderScale(
  frame: { width: number; height: number },
  size: { width?: number; height?: number },
  clarity: number
): number {
  const fit = fitFactor(frame, size);
  const s = fit * Math.max(1, clarity || 1);
  return Math.min(4, Math.max(0.01, Math.round(s * 100) / 100));
}

/**
 * Exports frames at exactly `width × height` (or each frame's own size), rendered by Figma at
 * that size × `clarity` and then shrunk in the browser for extra sharpness.
 * One Figma API call per distinct render scale.
 */
export async function exportAndOptimizeFigmaFrames(params: {
  fileKey: string;
  token: string;
  frames: FigmaFrameNode[];
  format: FigmaExportFormat;
  quality: number;
  /** Optional exact output size (aspect ratio kept). */
  width?: number;
  height?: number;
  /** Clarity 1–4: Figma renders at this multiple of the output size, then it is shrunk. */
  clarity: number;
  onProgress?: (done: number, total: number) => void;
}): Promise<FigmaOptimizedAsset[]> {
  if (params.frames.length === 0) throw new Error('Select at least one frame to export.');
  const isSvg = params.format === 'svg';
  const custom = { width: params.width, height: params.height };
  const isCustom = Boolean(params.width || params.height);

  // Group frames by the render scale they need (usually all the same → one call).
  const groups = new Map<number, FigmaFrameNode[]>();
  for (const frame of params.frames) {
    const s = isSvg ? 1 : figmaRenderScale(frame, custom, params.clarity);
    groups.set(s, [...(groups.get(s) ?? []), frame]);
  }
  const rendered = new Map<string, string>();
  for (const [scale, frames] of groups) {
    const ids = frames.map((f) => f.id);
    const res = await figmaFetch(
      `https://api.figma.com/v1/images/${params.fileKey}?ids=${encodeURIComponent(ids.join(','))}&format=${isSvg ? 'svg' : 'png'}${isSvg ? '' : `&scale=${scale}`}`,
      params.token
    );
    const json = (await res.json()) as { err?: string; images?: Record<string, string | null> };
    if (json.err) throw new Error(json.err);
    for (const id of ids) {
      const url = json.images?.[id];
      if (url) rendered.set(id, url);
    }
  }

  const outputs: FigmaOptimizedAsset[] = [];
  let done = 0;
  for (const frame of params.frames) {
    const renderedUrl = rendered.get(frame.id);
    done += 1;
    if (!renderedUrl) continue;
    const resp = await fetch(renderedUrl);
    if (!resp.ok) continue;
    const source = await resp.blob();
    const base = safeBaseName(frame.name);
    const target = targetSize(frame, custom);
    const suffix = isCustom ? `-${target.width}x${target.height}` : '';

    let out: Blob;
    let width = target.width;
    let height = target.height;
    let filename: string;

    if (isSvg) {
      const deep = await recompressEmbeddedImages(await source.text(), params.quality);
      const f = frame.width > 0 ? target.width / frame.width : 1;
      out = new Blob([optimizeSvg(scaleSvg(deep.svg, f), params.quality)], { type: 'image/svg+xml' });
      filename = `${base}${suffix}.svg`;
    } else {
      // Shrink Figma's high-resolution render to the exact output size.
      const bmp = await createImageBitmap(source);
      const canvas = resizeClear(bmp, target.width, target.height, 0);
      bmp.close();
      const exact = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not resize the frame.'))), 'image/png')
      );
      if (params.format === 'png') {
        const r = await compressSameFormat(exact, `${base}.png`, params.quality);
        out = r.blob;
        width = r.width || width;
        height = r.height || height;
        filename = `${base}${suffix}.png`;
      } else {
        const file = new File([exact], `${base}.png`, { type: 'image/png' });
        const r = await optimizeInBrowser(file, { format: params.format, quality: params.quality });
        out = r.variant.blob;
        width = r.variant.width;
        height = r.variant.height;
        filename = `${base}${suffix}.${params.format === 'jpeg' ? 'jpg' : params.format}`;
      }
    }

    outputs.push({
      id: `${frame.id}-${width}x${height}-${params.clarity}-${params.format}`,
      filename,
      width,
      height,
      originalBytes: source.size,
      optimizedBytes: out.size,
      savingsPercent: source.size > 0 ? Number((((source.size - out.size) / source.size) * 100).toFixed(1)) : 0,
      url: URL.createObjectURL(out),
      bytes: new Uint8Array(await out.arrayBuffer()),
    });
    params.onProgress?.(done, params.frames.length);
  }

  if (outputs.length === 0) throw new Error('Figma could not render the selected frames. Try fewer frames or a lower clarity.');
  return outputs;
}
export function buildFigmaAssetsZip(assets: FigmaOptimizedAsset[]): string {
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  assets.forEach((asset, idx) => {
    let name = asset.filename;
    if (used.has(name)) {
      const dot = name.lastIndexOf('.');
      name = dot > 0 ? `${name.slice(0, dot)}-${idx + 1}${name.slice(dot)}` : `${name}-${idx + 1}`;
    }
    used.add(name);
    files[name] = asset.bytes;
  });
  const zipped = zipSync(files, { level: 0 });
  return URL.createObjectURL(new Blob([zipped], { type: 'application/zip' }));
}
