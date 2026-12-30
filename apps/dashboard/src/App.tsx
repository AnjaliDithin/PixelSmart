import React, { useEffect, useState } from 'react';
import type {
  ImageFormat,
  ImageRecord,
  ProcessingMode,
  UsageSummary,
  WebsiteRecord,
} from '@pixelsmart/shared-types';
import { CompareSlider } from './CompareSlider';
import { apiUrl } from './config';
import { parseFigmaUrl } from './figmaImporter';
import { CompressBanner } from './CompressBanner';
import { FaqSection } from './FaqSection';
import { optimizeInBrowser, type LocalFormat } from './localBrowserEngine';
import { BrandMark, Icon, type IconName } from './Icon';
import { isSvgFile } from './svg';
import { compressSameFormat } from './compress';
import { CLARITY_OPTIONS, parsePx, readImageSize, targetSize } from './resize';

type Tab = 'optimize' | 'figma' | 'downloads' | 'library' | 'developers';

const TABS: Array<{ id: Tab; label: string; icon: IconName }> = [
  { id: 'optimize', label: 'Optimize', icon: 'logo' },
  { id: 'figma', label: 'Figma', icon: 'pen' },
  { id: 'downloads', label: 'Downloads', icon: 'download' },
  { id: 'library', label: 'Library', icon: 'grid' },
  { id: 'developers', label: 'Developers', icon: 'code' },
];

const FORMATS: LocalFormat[] = ['webp', 'avif', 'jpeg', 'png', 'svg'];

// The server only returns images/websites whose random IDs the caller holds,
// so this browser keeps its own list of IDs.
const MY_IMAGES_KEY = 'pixelsmart.myCloudImages';
const MY_SITES_KEY = 'pixelsmart.myWebsites';

function readMyIds(key: string): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function rememberMyId(key: string, id: string) {
  try {
    const ids = [id, ...readMyIds(key).filter((x) => x !== id)].slice(0, 100);
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // storage blocked: the lists just stay empty
  }
}

const readMyImageIds = () => readMyIds(MY_IMAGES_KEY);
const rememberMyImageId = (id: string) => rememberMyId(MY_IMAGES_KEY, id);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface CompareState {
  originalUrl: string;
  optimizedUrl: string;
  originalBytes: number;
  optimizedBytes: number;
  originalDims: string;
  optimizedDims: string;
  savingsPercent: number;
  format: string;
  warnings: string[];
  /** Good-news / informational messages (shown in blue). */
  notes?: string[];
  srcSetSnippet?: string;
  /** How long the conversion took, in seconds. */
  seconds?: number;
}

export function App() {
  const [tab, setTab] = useState<Tab>('optimize');
  const [mode, setMode] = useState<ProcessingMode>('local');
  const [format, setFormat] = useState<LocalFormat>('webp');
  const [quality, setQuality] = useState(80);
  // Exact output size (optional, aspect ratio kept) and clarity (sharpening level).
  const [customW, setCustomW] = useState('');
  const [customH, setCustomH] = useState('');
  const [clarity, setClarity] = useState(1);
  const [srcSize, setSrcSize] = useState<{ width: number; height: number } | null>(null);
  const [generateRetina, setGenerateRetina] = useState(true);
  const [lossless, setLossless] = useState(false);
  const [preserveExif, setPreserveExif] = useState(false);

  const [tool, setTool] = useState<'compress' | 'convert'>('compress');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Seconds since the current conversion started (shown on the button). */
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const start = performance.now();
    setElapsed(0);
    const t = window.setInterval(() => setElapsed(Math.floor((performance.now() - start) / 1000)), 250);
    return () => window.clearInterval(t);
  }, [busy]);
  const [error, setError] = useState<string | null>(null);
  const [compareState, setCompareState] = useState<CompareState | null>(null);

  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [images, setImages] = useState<ImageRecord[]>([]);
  const [websites, setWebsites] = useState<WebsiteRecord[]>([]);
  const [siteError, setSiteError] = useState<string | null>(null);
  const [newDomain, setNewDomain] = useState('');
  const [newPlatform, setNewPlatform] = useState<WebsiteRecord['platform']>('nextjs');

  const [figmaUrl, setFigmaUrl] = useState('');
  const [figmaToken, setFigmaToken] = useState('');
  const [extDetected, setExtDetected] = useState(false);
  const [figmaBusy, setFigmaBusy] = useState(false);
  const [figmaError, setFigmaError] = useState<string | null>(null);
  const [figmaSuccess, setFigmaSuccess] = useState<string | null>(null);

  async function refreshCloudData() {
    try {
      // Only this browser's own cloud images (the server never lists other people's uploads).
      const mine = readMyImageIds();
      const [uRes, iRes, wRes] = await Promise.all([
        fetch(apiUrl('/v1/usage')),
        mine.length > 0
          ? fetch(apiUrl(`/v1/images?ids=${encodeURIComponent(mine.join(','))}`))
          : Promise.resolve(new Response(JSON.stringify({ images: [] }))),
        fetch(apiUrl(`/v1/websites?ids=${encodeURIComponent(readMyIds(MY_SITES_KEY).join(','))}`)),
      ]);
      if (uRes.ok) setUsage(await uRes.json());
      if (iRes.ok) setImages((await iRes.json()).images ?? []);
      if (wRes.ok) setWebsites((await wRes.json()).websites ?? []);
    } catch {
      // API may be offline in pure local mode
    }
  }

  useEffect(() => {
    void refreshCloudData();

    const onMsg = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (event.data?.type === 'PIXELSMART_PONG' || event.data?.type === 'PIXELSMART_FIGMA_CONNECTED') {
        setExtDetected(true);
      }
    };
    window.addEventListener('message', onMsg);

    // The extension's content script loads at document_idle, possibly after this
    // effect runs, so ping a few times.
    let tries = 0;
    const ping = () => window.postMessage({ type: 'PIXELSMART_PING' }, window.location.origin);
    ping();
    const timer = window.setInterval(() => {
      tries += 1;
      ping();
      if (tries >= 6) window.clearInterval(timer);
    }, 500);

    return () => {
      window.removeEventListener('message', onMsg);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!selectedFile) {
      setSrcSize(null);
      return;
    }
    readImageSize(selectedFile, selectedFile.name)
      .then((s) => !cancelled && setSrcSize(s.width > 0 ? s : null))
      .catch(() => !cancelled && setSrcSize(null));
    return () => {
      cancelled = true;
    };
  }, [selectedFile]);

  const customSize = { width: parsePx(customW), height: parsePx(customH) };
  const outSize = srcSize ? targetSize(srcSize, customSize) : null;

  /** Width × Height on one line (optional, linked to keep the shape). Shared by Compress and Convert. */
  const sizeRow = (
    <div className="ctl">
      <span className="ctl-label">Size <small className="optional">optional, keeps the shape</small></span>
      <div className="size-row">
        <input
          type="number"
          min={1}
          max={16000}
          inputMode="numeric"
          aria-label="Width in pixels"
          value={customW}
          placeholder={srcSize ? `${srcSize.width} (width)` : 'Width'}
          onChange={(e) => {
            const v = e.target.value;
            setCustomW(v);
            if (srcSize && Number(v) > 0) setCustomH(String(Math.round((Number(v) * srcSize.height) / srcSize.width)));
            else if (!v) setCustomH('');
          }}
        />
        <span aria-hidden="true">×</span>
        <input
          type="number"
          min={1}
          max={16000}
          inputMode="numeric"
          aria-label="Height in pixels"
          value={customH}
          placeholder={srcSize ? `${srcSize.height} (height)` : 'Height'}
          onChange={(e) => {
            const v = e.target.value;
            setCustomH(v);
            if (srcSize && Number(v) > 0) setCustomW(String(Math.round((Number(v) * srcSize.width) / srcSize.height)));
            else if (!v) setCustomW('');
          }}
        />
      </div>
    </div>
  );

  const claritySelect = (
    <label className="ctl">
      <span className="ctl-label">Clarity</span>
      <select value={clarity} onChange={(e) => setClarity(Number(e.target.value))}>
        {CLARITY_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );

  const qualitySlider = (label = 'Quality') => (
    <label className="ctl">
      <span className="ctl-label row">{label} <strong>{quality}</strong></span>
      <input type="range" min={10} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} />
    </label>
  );

  const sizePreview =
    srcSize && outSize ? (
      <p className="field-hint">
        <Icon name="image" size={14} />
        {srcSize.width} × {srcSize.height} → {outSize.width} × {outSize.height} px
        {clarity > 1 ? ` · ${clarity}x clarity` : ''}
      </p>
    ) : null;
  function pickFile(file: File | null | undefined) {
    if (!file) return;
    setSelectedFile(file);
    setError(null);
    // Compress mode starts straight away — no format choice needed.
    if (tool === 'compress') void runCompress(file);
  }

  async function runCompress(file: File | null = selectedFile) {
    if (!file) {
      setError('Choose an image first.');
      return;
    }
    setBusy(true);
    setError(null);
    const t0 = performance.now();
    try {
      const orig = await readImageSize(file, file.name).catch(() => null);
      const r = await compressSameFormat(file, file.name, quality, { ...customSize, clarity });
      const dims = r.width && r.height ? `${r.width}×${r.height}` : '—';
      const origDims = orig && orig.width ? `${orig.width}×${orig.height}` : dims;
      setCompareState({
        originalUrl: URL.createObjectURL(file),
        optimizedUrl: URL.createObjectURL(r.blob),
        originalBytes: file.size,
        optimizedBytes: r.blob.size,
        originalDims: origDims,
        optimizedDims: dims,
        savingsPercent: file.size > 0 ? Number((((file.size - r.blob.size) / file.size) * 100).toFixed(2)) : 0,
        format: r.format === 'jpeg' ? 'JPG' : r.format.toUpperCase(),
        warnings: r.keptOriginal ? r.notes : [],
        notes: r.keptOriginal ? [] : r.notes,
        seconds: (performance.now() - t0) / 1000,
      });
    } catch (err) {
      setCompareState(null);
      setError(err instanceof Error ? err.message : 'Compression failed.');
    } finally {
      setBusy(false);
    }
  }

  // SVG is compress-only: SVG files stay SVG, other images never become SVG.
  const inputSvg = Boolean(selectedFile && isSvgFile(selectedFile, selectedFile.name));
  const svgWork = inputSvg;
  const convertFormats = inputSvg ? (['svg'] as LocalFormat[]) : FORMATS.filter((f) => f !== 'svg');
  useEffect(() => {
    if (inputSvg && format !== 'svg') setFormat('svg');
    if (!inputSvg && format === 'svg') setFormat('webp');
  }, [inputSvg, format]);

  async function handleOptimize() {
    if (!selectedFile) {
      setError('Choose an image first.');
      return;
    }
    setBusy(true);
    setError(null);
    const t0 = performance.now();

    try {
      // Width for the cloud (it keeps the aspect ratio itself).
      const parsedWidth = outSize && (customSize.width || customSize.height) ? outSize.width : customSize.width;

      // SVG work always runs in the browser: it's instant and keeps vectors private.
      // Clarity sharpening is done in the browser too.
      if (mode === 'local' || svgWork || clarity > 1) {
        const result = await optimizeInBrowser(selectedFile, {
          format,
          quality,
          ...customSize,
          clarity,
          lossless,
        });
        setCompareState({
          originalUrl: result.originalUrl,
          optimizedUrl: result.variant.url,
          originalBytes: selectedFile.size,
          optimizedBytes: result.variant.sizeBytes,
          originalDims: `${result.originalWidth}×${result.originalHeight}`,
          optimizedDims: `${result.variant.width}×${result.variant.height}`,
          savingsPercent: result.variant.savingsPercent,
          format: result.variant.format.toUpperCase(),
          notes: [...(result.notes ?? [])],
          warnings: [
            ...(result.variant.sizeBytes > selectedFile.size
              ? [`The new file is bigger than the original. ${format === 'svg' ? 'This SVG is already well optimized.' : 'Try a lower quality or another format.'}`]
              : []),
          ],
          seconds: (performance.now() - t0) / 1000,
        });
        return;
      }

      const form = new FormData();
      form.append('image', selectedFile);
      form.append('format', format as ImageFormat);
      form.append('quality', String(quality));
      if (parsedWidth) form.append('width', String(parsedWidth));
      form.append('generateRetina', String(Boolean(generateRetina && parsedWidth)));
      form.append('lossless', String(lossless));
      form.append('preserveExif', String(preserveExif));

      const procRes = await fetch(apiUrl('/v1/images/process'), { method: 'POST', body: form });
      if (!procRes.ok) {
        if (procRes.status === 413) {
          throw new Error('This file is over the 4.5 MB cloud limit. Switch to “In your browser” instead.');
        }
        const body = await procRes.json().catch(() => ({}));
        throw new Error(body.error || `Cloud optimization failed (HTTP ${procRes.status}).`);
      }

      const payload = (await procRes.json()) as { image: ImageRecord; primaryDataUrl: string | null };
      const optimized = payload.image;
      rememberMyImageId(optimized.id);
      const primary = optimized.variants[0];
      if (!primary) throw new Error('No output was generated.');

      const srcset =
        optimized.variants.length > 1
          ? optimized.variants.map((v) => `${apiUrl(v.url || '')} ${v.dpr}x`).join(', ')
          : undefined;
      const primaryUrl = apiUrl(primary.url || `/v1/cdn/${optimized.id}?format=${primary.format}`);

      let previewOptimizedUrl = primaryUrl;
      if (payload.primaryDataUrl) {
        const optBlob = await (await fetch(payload.primaryDataUrl)).blob();
        previewOptimizedUrl = URL.createObjectURL(optBlob);
      }

      setCompareState({
        originalUrl: URL.createObjectURL(selectedFile),
        optimizedUrl: previewOptimizedUrl,
        originalBytes: optimized.originalSize,
        optimizedBytes: primary.sizeBytes,
        originalDims: `${optimized.originalWidth}×${optimized.originalHeight}`,
        optimizedDims: `${primary.width}×${primary.height}`,
        savingsPercent: primary.savingsPercent,
        format: primary.format.toUpperCase(),
        warnings: [
          ...(optimized.warnings ?? []),
          ...(primary.sizeBytes > optimized.originalSize
            ? ['The new file is bigger than the original. Try a lower quality or another format.']
            : []),
        ],
        srcSetSnippet: srcset
          ? `<img src="${primaryUrl}" srcset="${srcset}" alt="" width="${primary.width}" height="${primary.height}" />`
          : undefined,
        seconds: (performance.now() - t0) / 1000,
      });
      // Update the Library in the background; the result is already shown.
      void refreshCloudData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Optimization failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddWebsite(e: React.FormEvent) {
    e.preventDefault();
    if (!newDomain.trim()) return;
    const res = await fetch(apiUrl('/v1/websites'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: newDomain.trim(), platform: newPlatform, processingMode: mode }),
    });
    if (res.ok) {
      const site = (await res.json()) as WebsiteRecord;
      rememberMyId(MY_SITES_KEY, site.id);
      setSiteError(null);
      setNewDomain('');
      await refreshCloudData();
    } else {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setSiteError(body.error || `Could not add the website (HTTP ${res.status}).`);
    }
  }

  async function handleOpenFigma(e: React.FormEvent) {
    e.preventDefault();
    setFigmaError(null);
    setFigmaSuccess(null);

    let cleanUrl: string;
    try {
      cleanUrl = parseFigmaUrl(figmaUrl).url;
    } catch (err) {
      setFigmaError(err instanceof Error ? err.message : 'Enter a valid Figma link.');
      return;
    }

    const cleanToken = figmaToken.trim();
    if (!cleanToken && !extDetected) {
      setFigmaError('Install the Chrome extension first, or paste your Figma token.');
      return;
    }

    // Open straight away, while the click still counts as a user action (avoids popup blockers).
    window.open(cleanUrl, '_blank', 'noopener,noreferrer');

    if (!cleanToken) {
      setFigmaSuccess('Opened in a new tab. Select a frame there and use the PixelSmart box to export.');
      return;
    }

    setFigmaBusy(true);
    const synced = await new Promise<boolean>((resolve) => {
      const onAck = (event: MessageEvent) => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        if (event.data?.type === 'PIXELSMART_FIGMA_CONNECTED') {
          window.clearTimeout(timer);
          window.removeEventListener('message', onAck);
          resolve(true);
        }
      };
      const timer = window.setTimeout(() => {
        window.removeEventListener('message', onAck);
        resolve(false);
      }, 1500);
      window.addEventListener('message', onAck);
      window.postMessage({ type: 'PIXELSMART_CONNECT_FIGMA', token: cleanToken }, window.location.origin);
    });
    setFigmaBusy(false);
    setFigmaToken('');

    if (synced) {
      setExtDetected(true);
      setFigmaSuccess('Token saved to the extension and Figma opened in a new tab. Select a frame there and use the PixelSmart box to export.');
    } else {
      setFigmaError('Figma opened, but the extension did not respond. Install or reload it, refresh this page, then try again.');
    }
  }

  return (
    <div className="shell">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="topbar">
        <div className="brand">
          <BrandMark size={44} />
          <div>
            <h1>
              <span className="brand-name">PixelSmart</span>{' '}
              <span className="brand-tag">Free image compressor &amp; converter: smaller files, same quality</span>
            </h1>
          </div>
        </div>
        <nav className="nav" aria-label="Sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={tab === t.id ? 'active' : ''}
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => setTab(t.id)}
            >
              <Icon name={t.icon} size={15} />
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main id="main">
        {tab === 'optimize' && (
          <div className="grid-two">
            <section className="panel" aria-labelledby="opt-settings">
              <h2 id="opt-settings"><Icon name="image" /> {tool === 'compress' ? 'Compress an image' : 'Convert an image'}</h2>

              <div className="tool-switch" role="group" aria-label="What do you want to do?">
                <button
                  type="button"
                  className={tool === 'compress' ? 'active' : ''}
                  aria-pressed={tool === 'compress'}
                  onClick={() => { setTool('compress'); setError(null); setCompareState(null); }}
                >
                  <Icon name="archive" size={16} />
                  <span><strong>Compress</strong><small>Same format, smaller file</small></span>
                </button>
                <button
                  type="button"
                  className={tool === 'convert' ? 'active' : ''}
                  aria-pressed={tool === 'convert'}
                  onClick={() => { setTool('convert'); setError(null); setCompareState(null); }}
                >
                  <Icon name="refresh" size={16} />
                  <span><strong>Convert</strong><small>Change to WebP, AVIF, JPEG…</small></span>
                </button>
              </div>

              <label
                className={`dropzone${dragOver ? ' over' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  pickFile(e.dataTransfer.files[0]);
                }}
              >
                <input
                  className="visually-hidden"
                  type="file"
                  accept="image/*,.svg"
                  onChange={(e) => pickFile(e.target.files?.[0])}
                />
                <span className="drop-icon"><Icon name={selectedFile ? 'image' : 'upload'} size={22} /></span>
                {selectedFile ? (
                  <span>
                    <strong className="file-name">{selectedFile.name}</strong>
                    <small>{formatBytes(selectedFile.size)} · Click to choose another</small>
                  </span>
                ) : (
                  <span>
                    <strong>Drop an image or click to choose</strong>
                    <small>PNG, JPEG, WebP, AVIF or SVG</small>
                  </span>
                )}
              </label>

              {tool === 'compress' && (
                <>
                  <div className="ctl-grid">
                    {claritySelect}
                    {qualitySlider()}
                  </div>
                  {sizeRow}
                  {sizePreview}
                  <p className="field-hint">
                    <Icon name="lock" size={14} /> Keeps your format (PNG stays PNG…), runs in your browser, starts when you add a file.
                  </p>
                </>
              )}

              {tool === 'convert' && (
              <>
              <div className="ctl-grid">
                <label className="ctl">
                  <span className="ctl-label">Format</span>
                  <select value={format} onChange={(e) => { setFormat(e.target.value as LocalFormat); setError(null); }}>
                    {convertFormats.map((f) => (
                      <option key={f} value={f}>{f === 'jpeg' ? 'JPEG' : f === 'svg' ? 'SVG (compress only)' : f.toUpperCase()}</option>
                    ))}
                  </select>
                </label>
                {format === 'svg' ? qualitySlider('Quality') : claritySelect}
              </div>
              {format === 'svg' && (
                <p className="field-hint">
                  <Icon name="help" size={14} />
                  SVG files are only compressed: cleans the code and recompresses pictures inside.
                </p>
              )}

              {sizeRow}
              {format !== 'svg' && qualitySlider()}
              {sizePreview}

              {!svgWork && (
                <div className="mode-toggle compact" role="group" aria-label="Where to process">
                  <button
                    type="button"
                    className={mode === 'local' ? 'active' : ''}
                    aria-pressed={mode === 'local'}
                    onClick={() => setMode('local')}
                    title="Private: nothing is uploaded"
                  >
                    <span className="mode-title"><Icon name="lock" size={15} /> In your browser</span>
                  </button>
                  <button
                    type="button"
                    className={mode === 'cloud' ? 'active' : ''}
                    aria-pressed={mode === 'cloud'}
                    onClick={() => setMode('cloud')}
                    title="Retina sizes, files up to 4.5 MB"
                  >
                    <span className="mode-title"><Icon name="cloud" size={15} /> Cloud</span>
                  </button>
                </div>
              )}
              {svgWork && (
                <p className="field-hint">
                  <Icon name="lock" size={14} /> SVG work runs in your browser. Nothing is uploaded.
                </p>
              )}

              <details className="advanced">
                <summary><Icon name="settings" size={14} /> More options</summary>
                <div className="checks">
                  <label>
                    <input type="checkbox" checked={lossless} onChange={(e) => setLossless(e.target.checked)} />
                    Lossless compression
                  </label>
                  {mode === 'cloud' && (
                    <>
                      <label>
                        <input
                          type="checkbox"
                          checked={generateRetina}
                          onChange={(e) => setGenerateRetina(e.target.checked)}
                        />
                        Also create 2x and 3x versions
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={preserveExif}
                          onChange={(e) => setPreserveExif(e.target.checked)}
                        />
                        Keep EXIF metadata
                      </label>
                    </>
                  )}
                </div>
              </details>
              </>
              )}

              {error && <p className="error" role="alert"><Icon name="alert" size={15} /> {error}</p>}

              {tool === 'compress' ? (
                <button className="primary block" onClick={() => void runCompress()} disabled={busy || !selectedFile}>
                  <Icon name="archive" size={16} />
                  {busy ? `Compressing… ${elapsed}s` : !selectedFile ? 'Choose an image first' : compareState ? 'Compress again' : 'Compress'}
                </button>
              ) : (
                <button className="primary block" onClick={handleOptimize} disabled={busy || !selectedFile}>
                  <Icon name="logo" size={16} />
                  {busy ? `Converting… ${elapsed}s` : selectedFile ? `Convert to ${format.toUpperCase()}` : 'Choose an image first'}
                </button>
              )}
            </section>

            <section className="panel" aria-labelledby="opt-result" aria-live="polite">
              <h2 id="opt-result"><Icon name="eye" /> Result</h2>
              {compareState ? (
                <>
                  <CompareSlider
                    originalUrl={compareState.originalUrl}
                    optimizedUrl={compareState.optimizedUrl}
                    originalLabel={`Original · ${formatBytes(compareState.originalBytes)}`}
                    optimizedLabel={`${compareState.format} · ${formatBytes(compareState.optimizedBytes)}`}
                  />
                  <div className="results-bar">
                    <div>
                      <span>Size</span>
                      <strong className={compareState.savingsPercent >= 0 ? 'savings' : 'savings worse'}>
                        {compareState.savingsPercent >= 0
                          ? `${compareState.savingsPercent}% smaller`
                          : `${Math.abs(compareState.savingsPercent)}% larger`}
                      </strong>
                    </div>
                    {compareState.seconds !== undefined && (
                      <div>
                        <span>Time</span>
                        <strong>{compareState.seconds < 1 ? `${Math.round(compareState.seconds * 1000)} ms` : `${compareState.seconds.toFixed(1)} s`}</strong>
                      </div>
                    )}
                    <div>
                      <span>Dimensions</span>
                      <strong>
                        {compareState.originalDims} → {compareState.optimizedDims}
                      </strong>
                    </div>
                    <a
                      className="download-btn"
                      href={compareState.optimizedUrl}
                      download={`${(selectedFile?.name || 'image').replace(/\.[^.]+$/, '')}-min.${compareState.format.toLowerCase() === 'jpeg' ? 'jpg' : compareState.format.toLowerCase()}`}
                    >
                      <Icon name="download" size={15} /> Download
                    </a>
                  </div>
                  {(compareState.notes ?? []).map((n) => (
                    <p key={n} className="info-note" role="status">
                      <Icon name="checkCircle" size={16} /> <span>{n}</span>
                    </p>
                  ))}
                  {compareState.warnings.map((w) => (
                    <p key={w} className="warn-note" role="alert">
                      <Icon name="alert" size={16} /> <span>{w}</span>
                    </p>
                  ))}
                  {compareState.srcSetSnippet && (
                    <>
                      <h3 className="sub">Responsive HTML</h3>
                      <pre className="code-block">{compareState.srcSetSnippet}</pre>
                    </>
                  )}
                </>
              ) : (
                <div className="empty-state"><Icon name="image" size={28} /><span>Your before/after comparison will appear here.</span></div>
              )}
            </section>
          </div>
        )}

        {tab === 'figma' && (
          <>
          <div className="grid-two">
            <section className="panel" aria-labelledby="figma-web">
              <h2 id="figma-web"><Icon name="chrome" /> Inside figma.com (extension)</h2>
              <p className="hint">Shows a PixelSmart box right inside figma.com. Needs the Chrome extension.</p>

              {extDetected ? (
                <span className="status-pill ok"><Icon name="checkCircle" size={14} /> Extension connected</span>
              ) : (
                <span className="status-pill warn">
                  <Icon name="alert" size={14} /> Extension not found —{' '}
                  <button type="button" className="text-btn" onClick={() => setTab('downloads')}>
                    install it
                  </button>
                </span>
              )}

              {!extDetected && (
                <div className="info-note" role="status">
                  <Icon name="help" size={16} />
                  <span>
                    No extension in this browser (incognito windows turn extensions off unless “Allow in Incognito” is on).{' '}
                    <button type="button" className="text-btn" onClick={() => setTab('downloads')}>
                      Download the extension
                    </button>{' '}
                    to export from figma.com.
                  </span>
                </div>
              )}

              <form className="stack" onSubmit={handleOpenFigma} noValidate>
                <label>
                  Figma link
                  <input
                    type="text"
                    inputMode="url"
                    placeholder="figma.com/design/…"
                    value={figmaUrl}
                    onChange={(e) => setFigmaUrl(e.target.value)}
                    autoComplete="off"
                  />
                </label>
                <label>
                  Figma token <span className="optional">(only needed the first time)</span>
                  <input
                    type="password"
                    placeholder="figd_…"
                    value={figmaToken}
                    onChange={(e) => setFigmaToken(e.target.value)}
                    autoComplete="off"
                  />
                </label>
                <button type="submit" className="primary" disabled={figmaBusy}>
                  <Icon name="external" size={15} /> {figmaBusy ? 'Connecting…' : 'Open in Figma'}
                </button>
              </form>

              {figmaError && <p className="error" role="alert"><Icon name="alert" size={15} /> {figmaError}</p>}
              {figmaSuccess && <div className="success-box" role="status"><Icon name="checkCircle" size={15} /> {figmaSuccess}</div>}

              <ol className="steps">
                <li>Paste the file link and click <strong>Open in Figma</strong>.</li>
                <li>Click a frame in Figma. The <strong>PixelSmart</strong> box shows on the right.</li>
                <li>Choose a format, size and clarity, then click <strong>Export</strong>.</li>
              </ol>

              <details className="advanced">
                <summary><Icon name="help" size={14} /> Having trouble?</summary>
                <ul className="steps">
                  <li>
                    <strong>Get a token:</strong> Figma → Settings → Security → Personal access tokens. Give it the{' '}
                    <em>File content: read</em> scope.
                  </li>
                  <li>
                    <strong>Link opens the desktop app:</strong> in Figma, turn off <em>Open links in desktop app</em>, or use the
                    desktop plugin on the right.
                  </li>
                  <li>
                    <strong>No PixelSmart box:</strong> reload the extension in <code>chrome://extensions</code>, then refresh the Figma tab.
                  </li>
                  <li>
                    <strong>“Rate limit reached”:</strong> Figma limits API exports per account, not per token, so a new token will not help. Free plans and View/Collab seats get only a few a month. Use the desktop plugin, which has no limit.
                  </li>
                </ul>
              </details>
            </section>

            <section className="panel" aria-labelledby="figma-desktop">
              <h2 id="figma-desktop"><Icon name="layers" /> Figma desktop app</h2>
              <p className="hint">Use the plugin when you work in the Figma desktop app. No token needed.</p>
              <ol className="steps">
                <li>Download the plugin and unzip it.</li>
                <li>
                  In Figma: <strong>Plugins → Development → Import plugin from manifest…</strong> and choose <code>manifest.json</code>.
                </li>
                <li>Select frames and run <strong>PixelSmart</strong>.</li>
              </ol>
              <a className="download-btn" href="/downloads/pixelsmart-figma-plugin.zip" download>
                <Icon name="download" size={15} /> Download Figma plugin
              </a>
            </section>
          </div>
          </>
        )}

        {tab === 'downloads' && (
          <section className="panel" aria-labelledby="dl-title">
            <h2 id="dl-title"><Icon name="download" /> Downloads</h2>
            <div className="addon-grid">
              <article className="addon-card">
                <h3><span className="card-icon"><Icon name="chrome" /></span> Chrome / Edge extension</h3>
                <p>Optimize images on any web page and export frames from figma.com.</p>
                <ol className="steps">
                  <li>Download and unzip.</li>
                  <li>Open <code>chrome://extensions</code> and turn on <strong>Developer mode</strong>.</li>
                  <li>Click <strong>Load unpacked</strong> and choose the unzipped folder.</li>
                </ol>
                <a className="download-btn" href="/downloads/pixelsmart-extension.zip" download>
                  <Icon name="download" size={15} /> Download extension
                </a>
              </article>

              <article className="addon-card">
                <h3><span className="card-icon"><Icon name="pen" /></span> Figma plugin</h3>
                <p>Export frames as WebP, AVIF, JPEG or PNG from the Figma desktop app.</p>
                <a className="download-btn" href="/downloads/pixelsmart-figma-plugin.zip" download>
                  <Icon name="download" size={15} /> Download plugin
                </a>
                <button type="button" className="text-btn" onClick={() => setTab('figma')}>
                  Setup steps →
                </button>
              </article>

              <article className="addon-card">
                <h3><span className="card-icon"><Icon name="globe" /></span> WordPress plugin</h3>
                <p>Converts uploads to WebP/AVIF automatically.</p>
                <ol className="steps">
                  <li>WP Admin → Plugins → Add New → <strong>Upload Plugin</strong>.</li>
                  <li>Choose the ZIP and activate.</li>
                </ol>
                <a className="download-btn" href="/downloads/pixelsmart-wordpress.zip" download>
                  <Icon name="download" size={15} /> Download plugin
                </a>
              </article>
            </div>
          </section>
        )}

        {tab === 'library' && (
          <section className="panel" aria-labelledby="lib-title">
            <h2 id="lib-title"><Icon name="grid" /> Cloud library</h2>
            <div className="kpis">
              <div className="kpi-card">
                <span>Images</span>
                <strong>{usage?.totalImages ?? 0}</strong>
              </div>
              <div className="kpi-card">
                <span>Optimized</span>
                <strong>{usage?.optimizedImages ?? 0}</strong>
              </div>
              <div className="kpi-card">
                <span>Average saving</span>
                <strong>{usage ? `${usage.averageSavingsPercent}%` : '—'}</strong>
              </div>
              <div className="kpi-card">
                <span>Total saved</span>
                <strong>{usage ? formatBytes(usage.bytesSaved) : '—'}</strong>
              </div>
            </div>
            {images.length === 0 ? (
              <p className="empty-state">No cloud images yet. Images you optimize in Cloud mode from this browser show up here. Only you can see them.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Dimensions</th>
                      <th scope="col">Original</th>
                      <th scope="col">Versions</th>
                      <th scope="col">Best saving</th>
                    </tr>
                  </thead>
                  <tbody>
                    {images.map((img) => {
                      const best = img.variants.reduce<number>((max, v) => Math.max(max, v.savingsPercent), 0);
                      return (
                        <tr key={img.id}>
                          <td>{img.originalName}</td>
                          <td>{img.originalWidth}×{img.originalHeight}</td>
                          <td>{formatBytes(img.originalSize)}</td>
                          <td>{img.variants.map((v) => `${v.format} ${v.dpr}x`).join(', ') || '—'}</td>
                          <td>{best}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === 'developers' && (
          <section className="panel" aria-labelledby="dev-title">
            <h2 id="dev-title"><Icon name="code" /> Developers</h2>

            <h3 className="sub">REST API</h3>
            <pre className="code-block">{`POST /v1/images/process        # Upload + optimize in one call
GET  /v1/images/:id/compare    # Before/after size and variant URLs
GET  /v1/cdn/:id?w=1200&q=80&format=auto&dpr=2`}</pre>

            <h3 className="sub">Next.js loader</h3>
            <pre className="code-block">{`import { pixelSmartNextLoader } from '@pixelsmart/sdk';

<Image src="img_001" width={600} height={400} alt="Product"
  loader={pixelSmartNextLoader('https://pixelsmart.vercel.app/v1/cdn')} />`}</pre>

            <h3 className="sub">Connected websites</h3>
            <form className="inline-form" onSubmit={handleAddWebsite}>
              <label className="visually-hidden" htmlFor="site-domain">Domain</label>
              <input
                id="site-domain"
                type="text"
                placeholder="example.com"
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
              />
              <label className="visually-hidden" htmlFor="site-platform">Platform</label>
              <select
                id="site-platform"
                value={newPlatform}
                onChange={(e) => setNewPlatform(e.target.value as WebsiteRecord['platform'])}
              >
                <option value="nextjs">Next.js</option>
                <option value="wordpress">WordPress</option>
                <option value="shopify">Shopify</option>
                <option value="astro">Astro</option>
                <option value="laravel">Laravel</option>
                <option value="figma">Figma</option>
                <option value="html">Plain HTML</option>
              </select>
              <button type="submit" className="primary"><Icon name="check" size={15} /> Add</button>
            </form>
            {siteError && <p className="error" role="alert"><Icon name="alert" size={15} /> {siteError}</p>}
            <p className="field-hint">
              <Icon name="lock" size={14} /> Only you can see the websites you add here (saved in this browser).
            </p>
            {websites.length > 0 && (
              <ul className="site-list">
                {websites.map((w) => (
                  <li key={w.id}>
                    <strong>{w.domain}</strong> · {w.platform}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>

      <CompressBanner />
      <FaqSection />
      <footer className="site-foot">
        <a href="/privacy">Privacy policy</a>
        <span aria-hidden="true">·</span>
        <span>PixelSmart · free image compressor</span>
      </footer>
    </div>
  );
}
