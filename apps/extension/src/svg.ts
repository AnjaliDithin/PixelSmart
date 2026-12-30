/** SVG helpers shared by the popup (kept dependency-free). */

export function isSvgFile(blob: Blob, name = ''): boolean {
  return blob.type === 'image/svg+xml' || /\.svgz?$/i.test(name.split('?')[0]);
}

/** Safe clean-up: removes XML prolog, comments, metadata, editor data and extra whitespace. */
export function minifySvg(svg: string): string {
  return svg
    .replace(/<\?xml[^>]*\?>/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<metadata[\s\S]*?<\/metadata>/gi, '')
    .replace(/<sodipodi:namedview[\s\S]*?(\/>|<\/sodipodi:namedview>)/gi, '')
    .replace(/>\s*[\r\n]\s*</g, '><')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

const EDITOR_NS = /^(inkscape|sodipodi|sketch|serif|i|x|graph|a|illustrator|figma|bx|vectornator)$/i;
const NUMERIC_ATTRS = new Set([
  'd', 'points', 'transform', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'width', 'height', 'viewBox', 'stroke-width', 'fx', 'fy', 'offset', 'dx', 'dy',
]);

/** Quality 10–100 → decimal places kept in coordinates (lower quality = smaller file). */
function precisionFor(quality: number): number {
  if (quality >= 90) return 3;
  if (quality >= 60) return 2;
  return 1;
}

/**
 * Rounds numbers without destroying small values: numbers ≥ 1 keep `precision`
 * decimals, numbers < 1 keep `precision + 1` significant digits, so a scale such
 * as matrix(0.00239 …) stays 0.00239 instead of collapsing to 0.
 */
function roundNumbers(value: string, precision: number): string {
  return value
    .replace(/-?\d*\.\d+(?:e[-+]?\d+)?|-?\d+(?:e[-+]?\d+)?/gi, (m) => {
      const n = Number(m);
      if (!Number.isFinite(n) || n === 0) return m === '-0' ? '0' : m;
      const rounded = Math.abs(n) >= 1 ? Number(n.toFixed(precision)) : Number(n.toPrecision(precision + 1));
      let s = String(rounded);
      if (/e/i.test(s)) return m; // keep very small/large values exactly as written
      if (s === '-0') s = '0';
      return s.replace(/^(-?)0\./, '$1.');
    })
    .replace(/\s*,\s*/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Optimizes an SVG and keeps it a vector: removes comments, metadata, editor
 * data (Inkscape, Illustrator, Sketch, …), empty groups and whitespace, and
 * rounds coordinates. Accessibility text (<title>, <desc>) is kept.
 */
export function optimizeSvg(svg: string, quality = 80): string {
  const precision = precisionFor(quality);
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) {
    throw new Error('This SVG file could not be read.');
  }

  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  const comments: Node[] = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((c) => c.parentNode?.removeChild(c));

  const all = Array.from(root.getElementsByTagName('*'));
  for (const el of all) {
    const prefix = el.prefix || (el.nodeName.includes(':') ? el.nodeName.split(':')[0] : '');
    if (el.localName === 'metadata' || (prefix && EDITOR_NS.test(prefix))) {
      el.parentNode?.removeChild(el);
      continue;
    }
  }

  for (const el of [root, ...Array.from(root.getElementsByTagName('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name;
      const pre = name.includes(':') ? name.split(':')[0] : '';
      if (
        (pre && pre !== 'xlink' && pre !== 'xml' && (EDITOR_NS.test(pre) || (pre === 'xmlns' && EDITOR_NS.test(name.slice(6))))) ||
        name === 'version' ||
        (el === root && name === 'desc') ||
        name === 'xml:space' ||
        name === 'enable-background' ||
        name.startsWith('data-')
      ) {
        el.removeAttribute(name);
        continue;
      }
      if (NUMERIC_ATTRS.has(name) && !/%|url\(/.test(attr.value)) {
        // Transforms multiply everything inside them, so they keep extra precision.
        el.setAttribute(name, roundNumbers(attr.value, name === 'transform' ? precision + 2 : precision));
      }
    }
  }

  // Remove invisible shapes (fully transparent, no stroke) — common in traced images.
  for (const el of Array.from(root.querySelectorAll('path, rect, circle, ellipse, polygon'))) {
    const op = el.getAttribute('opacity');
    const fillOp = el.getAttribute('fill-opacity');
    const stroke = el.getAttribute('stroke');
    const invisible = op === '0' || (fillOp === '0' && (!stroke || stroke === 'none'));
    if (invisible) el.parentNode?.removeChild(el);
  }

  // Remove empty, attribute-less groups and empty defs (repeat for nesting).
  let removed = true;
  while (removed) {
    removed = false;
    for (const el of Array.from(root.querySelectorAll('g, defs'))) {
      const empty = !el.firstElementChild && !(el.textContent || '').trim();
      if (empty && (el.localName === 'defs' || el.attributes.length === 0)) {
        el.parentNode?.removeChild(el);
        removed = true;
      }
    }
  }

  return minifySvg(new XMLSerializer().serializeToString(root));
}

function readSize(svgEl: Element): { width: number; height: number } {
  const num = (v: string | null) => {
    if (!v || /%$/.test(v.trim())) return 0;
    const n = parseFloat(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  let width = num(svgEl.getAttribute('width'));
  let height = num(svgEl.getAttribute('height'));
  const vb = (svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const vbW = vb.length === 4 && vb[2] > 0 ? vb[2] : 0;
  const vbH = vb.length === 4 && vb[3] > 0 ? vb[3] : 0;
  if (!width && !height) {
    width = vbW || 512;
    height = vbH || 512;
  } else if (!width) {
    width = vbW && vbH ? (height * vbW) / vbH : height;
  } else if (!height) {
    height = vbW && vbH ? (width * vbH) / vbW : width;
  }
  return { width, height };
}

/** An SVG's display size in px (falls back to 512×512 when it declares none). */
export function svgSize(text: string): { width: number; height: number } {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) {
    return { width: 0, height: 0 };
  }
  const { width, height } = readSize(svgEl);
  return { width: Math.round(width), height: Math.round(height) };
}

/**
 * Multiplies an SVG's display size by `scale` (keeps it a vector).
 * Returns the text unchanged when scale is 1 or the SVG can't be read.
 */
export function scaleSvg(text: string, scale: number): string {
  if (!scale || scale === 1) return text;
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) {
    return text;
  }
  const { width, height } = readSize(svgEl);
  if (!svgEl.getAttribute('viewBox')) svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svgEl.setAttribute('width', String(Math.round(width * scale)));
  svgEl.setAttribute('height', String(Math.round(height * scale)));
  return new XMLSerializer().serializeToString(svgEl);
}

/**
 * Draws an SVG onto a canvas. Vectors scale cleanly, so `targetWidth` may be
 * larger than the SVG's own size.
 */
export async function rasterizeSvg(
  blob: Blob,
  targetWidth?: number
): Promise<{ canvas: HTMLCanvasElement; sourceWidth: number; sourceHeight: number }> {
  const text = await blob.text();
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) {
    throw new Error('This SVG file could not be read.');
  }
  const { width: srcW, height: srcH } = readSize(svgEl);
  const outW = Math.max(1, Math.round(targetWidth && targetWidth > 0 ? targetWidth : srcW));
  const outH = Math.max(1, Math.round((srcH * outW) / srcW));

  if (!svgEl.getAttribute('viewBox')) svgEl.setAttribute('viewBox', `0 0 ${srcW} ${srcH}`);
  svgEl.setAttribute('width', String(outW));
  svgEl.setAttribute('height', String(outH));
  const sized = new XMLSerializer().serializeToString(svgEl);

  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('This SVG could not be drawn. It may use external files or fonts.'));
    });
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    ctx.drawImage(img, 0, 0, outW, outH);
    return { canvas, sourceWidth: Math.round(srcW), sourceHeight: Math.round(srcH) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
