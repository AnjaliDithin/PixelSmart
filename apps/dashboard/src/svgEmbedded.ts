/**
 * Recompresses raster pictures embedded in an SVG (<image href="data:image/png;base64,…">).
 * Many "SVG" files from design tools are mostly one big base64 PNG; cleaning the
 * vector markup does nothing for those. This re-encodes each embedded picture as
 * WebP and downsizes it to at most 2× its displayed size, keeping a picture only
 * when the new version is smaller. Works in pages, extension service workers and
 * the Figma plugin UI (no DOM needed).
 */

export interface EmbeddedResult {
  svg: string;
  images: number;
  recompressed: number;
  bytesSaved: number;
}

function num(v: string | undefined): number {
  if (!v || /%/.test(v)) return 0;
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function attr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  return m ? (m[2] ?? m[3]) : undefined;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function encodeWebp(bmp: ImageBitmap, w: number, h: number, quality: number): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    return await c.convertToBlob({ type: 'image/webp', quality: quality / 100 });
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  return await new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('WebP encoding failed.'))), 'image/webp', quality / 100)
  );
}

export async function recompressEmbeddedImages(svg: string, quality = 80): Promise<EmbeddedResult> {
  const result: EmbeddedResult = { svg, images: 0, recompressed: 0, bytesSaved: 0 };
  if (!/data:image\/(png|jpe?g|webp|gif|bmp)/i.test(svg)) return result;

  // How many screen pixels one SVG user unit takes (root width ÷ viewBox width).
  const rootTag = svg.match(/<svg\b[^>]*>/i)?.[0] || '';
  const vb = (attr(rootTag, 'viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const rootW = num(attr(rootTag, 'width'));
  const unitScale = rootW && vb.length === 4 && vb[2] > 0 ? rootW / vb[2] : 1;

  const tagRe = /<image\b[^>]*>/gi;
  const tags = svg.match(tagRe) || [];
  const replacements = new Map<string, string>();

  for (const tag of tags) {
    const uriMatch = tag.match(/(?:xlink:)?href\s*=\s*(["'])data:image\/(png|jpe?g|webp|gif|bmp);base64,([^"']+)\1/i);
    if (!uriMatch) continue;
    result.images += 1;
    const oldB64 = uriMatch[3];
    try {
      const srcBytes = base64ToBytes(oldB64);
      const mime = `image/${uriMatch[2].toLowerCase().replace('jpg', 'jpeg')}`;
      const bmp = await createImageBitmap(new Blob([srcBytes], { type: mime }));

      // Downsize to 2× the displayed size (sharp on retina screens), never upscale.
      const dispW = num(attr(tag, 'width')) * unitScale;
      const dispH = num(attr(tag, 'height')) * unitScale;
      let scale = 1;
      // Ignore relative units (e.g. width="1" inside a pattern) so pictures are never crushed.
      if (dispW >= 16 && dispH >= 16) {
        scale = Math.min(1, (dispW * 2) / bmp.width, (dispH * 2) / bmp.height);
      }
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const webp = await encodeWebp(bmp, w, h, quality);
      bmp.close();

      const newB64 = bytesToBase64(new Uint8Array(await webp.arrayBuffer()));
      if (newB64.length < oldB64.length) {
        const newTag = tag.replace(uriMatch[0], `${uriMatch[0].split('=')[0]}=${uriMatch[1]}data:image/webp;base64,${newB64}${uriMatch[1]}`);
        replacements.set(tag, newTag);
        result.recompressed += 1;
        result.bytesSaved += oldB64.length - newB64.length;
      }
    } catch {
      // Leave pictures we cannot decode untouched.
    }
  }

  if (replacements.size > 0) {
    result.svg = svg.replace(tagRe, (t) => replacements.get(t) ?? t);
  }
  return result;
}
