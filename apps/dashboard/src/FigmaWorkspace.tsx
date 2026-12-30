import { useEffect, useMemo, useState } from 'react';
import { BrandMark, Icon } from './Icon';
import {
  buildFigmaAssetsZip,
  exportAndOptimizeFigmaFrames,
  fetchFigmaFrames,
  fetchFigmaLayers,
  fetchFigmaNodeInfo,
  parseFigmaUrl,
  type FigmaExportFormat,
  type FigmaFrameNode,
  type FigmaLayer,
  type FigmaOptimizedAsset,
} from './figmaImporter';
import { CLARITY_OPTIONS, parsePx, targetSize } from './resize';

export const TOKEN_KEY = 'pixelsmart.figmaToken';
/** One-time token hand-off from the PixelSmart tab that opened this one (never put in the URL). */
export const HANDOFF_KEY = 'pixelsmart.figmaTokenHandoff';

const FORMATS: FigmaExportFormat[] = ['webp', 'avif', 'jpeg', 'png', 'svg'];

/** Build the PixelSmart workspace link for a Figma file link. */
export function workspaceHref(figmaUrl: string): string {
  return `/figma?url=${encodeURIComponent(figmaUrl)}`;
}

/**
 * Accepts /figma?url=<link>, /figma/https://www.figma.com/design/… and the
 * short form /figma/design/KEY/Name?node-id=1-2 (swap figma.com for pixelsmart…/figma).
 */
export function figmaUrlFromLocation(loc: Location): string {
  const params = new URLSearchParams(loc.search);
  const direct = params.get('url');
  if (direct) return direct;
  let rest = decodeURIComponent(loc.pathname.replace(/^\/figma\/?/, ''));
  if (!rest) return '';
  rest = rest.replace(/^(https?):\/(?!\/)/i, '$1://'); // some servers collapse "//"
  if (/^(design|file|proto|board|make|slides|site|deck)\//i.test(rest)) rest = `https://www.figma.com/${rest}`;
  return rest + loc.search;
}

function embedSrc(fileUrl: string, nodeId?: string): string {
  const u = new URL(fileUrl);
  if (nodeId) u.searchParams.set('node-id', nodeId.replace(/:/g, '-'));
  return `https://www.figma.com/embed?embed_host=pixelsmart&url=${encodeURIComponent(u.toString())}`;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function initialToken(): string {
  try {
    const handoff = localStorage.getItem(HANDOFF_KEY);
    if (handoff) {
      localStorage.removeItem(HANDOFF_KEY);
      const { token, at } = JSON.parse(handoff) as { token?: string; at?: number };
      if (token && at && Date.now() - at < 60_000) return token;
    }
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

/** Full-screen page: the Figma file (official embed) with the PixelSmart box floating over it. */
export function FigmaWorkspace() {
  const rawUrl = useMemo(() => figmaUrlFromLocation(window.location), []);
  const parsed = useMemo(() => {
    try {
      return parseFigmaUrl(rawUrl);
    } catch (err) {
      return err instanceof Error ? err : new Error('Invalid Figma link.');
    }
  }, [rawUrl]);

  const [token, setToken] = useState(initialToken);
  const [tokenDraft, setTokenDraft] = useState('');
  const [remember, setRemember] = useState(() => {
    try {
      return !!localStorage.getItem(TOKEN_KEY);
    } catch {
      return false;
    }
  });
  const [nodeId, setNodeId] = useState<string | undefined>(() =>
    parsed instanceof Error || parsed.nodeId === '0:1' ? undefined : parsed.nodeId
  );
  const [viewer, setViewer] = useState(() => (parsed instanceof Error ? '' : embedSrc(parsed.url, nodeId)));
  const [frames, setFrames] = useState<FigmaLayer[] | null>(null);
  const [filter, setFilter] = useState<'images' | 'all'>('images');
  /** Layer picker: open while choosing, closed once a layer is picked (only the choice is shown). */
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [layerLink, setLayerLink] = useState('');
  const [fileName, setFileName] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [format, setFormat] = useState<FigmaExportFormat>('webp');
  // Exact output size (optional, aspect ratio kept) and clarity (Figma renders bigger, then shrinks).
  const [customW, setCustomW] = useState('');
  const [customH, setCustomH] = useState('');
  const [clarity, setClarity] = useState(2);
  const [quality, setQuality] = useState(80);
  const [busy, setBusy] = useState<'' | 'frames' | 'export'>('');
  const [progress, setProgress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [assets, setAssets] = useState<FigmaOptimizedAsset[]>([]);
  const [zipUrl, setZipUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const [linkDraft, setLinkDraft] = useState('');
  /** Real Figma name/size of the linked layer (looked up once the token is known). */
  const [nodeInfo, setNodeInfo] = useState<FigmaLayer | null>(null);

  useEffect(() => {
    document.title = 'PixelSmart — Figma export';
  }, []);

  useEffect(() => {
    try {
      if (remember && token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {
      // storage blocked: token stays in memory only
    }
  }, [remember, token]);

  useEffect(() => {
    setNodeInfo(null);
    if (parsed instanceof Error || !nodeId || !token) return;
    let cancelled = false;
    fetchFigmaNodeInfo(parsed.fileKey, nodeId, token)
      .then((r) => {
        if (cancelled) return;
        setNodeInfo(r.layer);
        setFileName((n) => n || r.fileName);
      })
      .catch(() => {
        // Name lookup is a nicety: keep showing the layer id if it fails.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId, token]);

  if (parsed instanceof Error) {
    return (
      <main className="ws-empty">
        <BrandMark size={48} />
        <h1>Open a Figma file</h1>
        <p>{rawUrl ? parsed.message : 'Paste a Figma link to open it with the PixelSmart box.'}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            try {
              window.location.href = workspaceHref(parseFigmaUrl(linkDraft).url);
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Invalid link.');
            }
          }}
        >
          <input
            type="text"
            inputMode="url"
            placeholder="figma.com/design/…"
            value={linkDraft}
            onChange={(e) => setLinkDraft(e.target.value)}
            aria-label="Figma link"
          />
          <button type="submit" className="primary">
            <Icon name="external" size={15} /> Open
          </button>
        </form>
        {error && <p className="error" role="alert"><Icon name="alert" size={15} /> {error}</p>}
        <a href="/">← Back to PixelSmart</a>
      </main>
    );
  }

  const fileUrl = parsed.url;
  const fileKey = parsed.fileKey;

  function clearResults() {
    assets.forEach((a) => URL.revokeObjectURL(a.url));
    if (zipUrl) URL.revokeObjectURL(zipUrl);
    setAssets([]);
    setZipUrl(null);
  }

  function connect() {
    const t = tokenDraft.trim();
    if (!t) {
      setError('Paste your Figma token first.');
      return;
    }
    setToken(t);
    setTokenDraft('');
    setError(null);
  }

  async function loadFrames() {
    setError(null);
    setBusy('frames');
    try {
      if (nodeId) {
        // Every layer and picture inside the linked frame (1 API call).
        const res = await fetchFigmaLayers(fileKey, nodeId, token);
        setFrames(res.layers);
        setFileName(res.fileName);
        setFilter(res.layers.some((l) => l.isImage) ? 'images' : 'all');
      } else {
        const pageOnly = new URL(fileUrl);
        pageOnly.searchParams.delete('node-id');
        const res = await fetchFigmaFrames(pageOnly.toString(), token);
        setFrames(res.frames.map((f) => ({ ...f, depth: 0, isImage: false })));
        setFileName(res.fileName);
        setFilter('all');
      }
      setSelected(new Set());
      setQuery('');
      setPickerOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not list frames.');
    } finally {
      setBusy('');
    }
  }

  const targets: FigmaFrameNode[] = frames
    ? frames.filter((f) => selected.has(f.id))
    : nodeId
      ? [nodeInfo && nodeInfo.id === nodeId
          ? nodeInfo
          : { id: nodeId, name: `layer-${nodeId.replace(/[:;]/g, '-')}`, pageName: '', type: 'NODE', width: 0, height: 0 }]
      : [];

  async function handleExport() {
    if (!token) {
      setError('Connect your Figma token first.');
      return;
    }
    setError(null);
    clearResults();
    setBusy('export');
    setProgress('Rendering in Figma…');
    try {
      const out = await exportAndOptimizeFigmaFrames({
        fileKey,
        token,
        frames: targets,
        width: parsePx(customW),
        height: parsePx(customH),
        clarity,
        format,
        quality,
        onProgress: (d, t) => setProgress(`Optimizing ${d} of ${t}…`),
      });
      setAssets(out);
      if (out.length > 1) setZipUrl(buildFigmaAssetsZip(out));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusy('');
      setProgress('');
    }
  }

  function showInViewer(id: string) {
    setViewer(embedSrc(fileUrl, id));
  }

  /** Switch to another layer by pasting its Figma link (right-click → Copy link to selection). */
  function applyLayerLink() {
    try {
      const p = parseFigmaUrl(layerLink);
      if (p.fileKey !== fileKey) throw new Error('That link is from another file. Open it from the PixelSmart home page.');
      if (!p.nodeId) throw new Error('That link has no layer. In Figma, right-click the layer → Copy link to selection.');
      setNodeId(p.nodeId);
      setViewer(embedSrc(fileUrl, p.nodeId));
      setFrames(null);
      setSelected(new Set());
      setPickerOpen(false);
      setLayerLink('');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid link.');
    }
  }

  const imageCount = frames ? frames.filter((l) => l.isImage).length : 0;
  const q = query.trim().toLowerCase();
  const visibleLayers = frames
    ? (filter === 'images' ? frames.filter((l) => l.isImage) : frames).filter((l) => !q || l.name.toLowerCase().includes(q))
    : [];

  const totalBefore = assets.reduce((s, a) => s + a.originalBytes, 0);
  const totalAfter = assets.reduce((s, a) => s + a.optimizedBytes, 0);
  const firstFrame = targets.find((f) => f.width > 0) ?? null;
  const outSize = firstFrame ? targetSize(firstFrame, { width: parsePx(customW), height: parsePx(customH) }) : null;
  let exportLabel = `Export ${format.toUpperCase()}${outSize ? ` ${outSize.width}×${outSize.height}` : ''}`;
  if (frames && targets.length > 1) exportLabel = `Export ${targets.length} as ${format.toUpperCase()}`;
  if (!token) exportLabel = 'Connect Figma to export';
  else if (targets.length === 0) exportLabel = frames ? 'Select frames to export' : 'Pick a frame first';
  if (busy === 'export') exportLabel = progress || 'Exporting…';

  return (
    <div className="ws">
      <iframe className="ws-frame" src={viewer} title="Figma file" allowFullScreen />

      {!open && (
        <button type="button" className="ws-tab" onClick={() => setOpen(true)}>
          <BrandMark size={22} /> PixelSmart
        </button>
      )}

      <aside className={`ws-box${open ? '' : ' closed'}`} aria-label="PixelSmart export">
        <div className="ps-box-head">
          <BrandMark size={28} />
          <span>
            <strong>PixelSmart</strong>
            <small>Export &amp; compress</small>
          </span>
          <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Minimize PixelSmart box">
            <Icon name="minus" size={16} />
          </button>
        </div>

        {!token && (
          <div className="ws-connect">
            <label>
              <span><Icon name="key" size={14} /> Figma token</span>
              <div className="ws-row">
                <input
                  type="password"
                  placeholder="figd_…"
                  value={tokenDraft}
                  onChange={(e) => setTokenDraft(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && connect()}
                  autoComplete="off"
                />
                <button type="button" className="primary" onClick={connect}>Connect</button>
              </div>
            </label>
            <label className="inline-check">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Remember on this device
            </label>
          </div>
        )}

        {(() => {
          const chosen = frames ? frames.filter((f) => selected.has(f.id)) : [];
          const one = chosen.length === 1 ? chosen[0] : null;
          const title = frames
            ? pickerOpen
              ? 'Choose a layer'
              : one
                ? one.name
                : `${chosen.length} layers selected`
            : nodeId
              ? nodeInfo?.name || `Layer ${nodeId}`
              : 'No frame in the link';
          const sub = frames
            ? one
              ? `${one.width}×${one.height}${fileName ? ` · ${fileName}` : ''}`
              : fileName || 'From your Figma link'
            : nodeInfo
              ? `${nodeInfo.pageName}${nodeInfo.width ? ` · ${nodeInfo.width}×${nodeInfo.height}` : ''}${fileName ? ` · ${fileName}` : ''}`
              : fileName || 'From your Figma link';
          return (
            <div className="ws-target">
              <Icon name="layers" size={18} />
              <span>
                <strong>{title}</strong>
                <small>{sub}</small>
              </span>
              {frames && !pickerOpen && (
                <button type="button" className="text-btn" onClick={() => setPickerOpen(true)}>
                  Change
                </button>
              )}
              {frames && pickerOpen && chosen.length > 0 && (
                <button type="button" className="text-btn" onClick={() => setPickerOpen(false)}>
                  Done
                </button>
              )}
            </div>
          );
        })()}

        {token && !frames && (
          <button type="button" className="ws-pick" onClick={() => void loadFrames()} disabled={busy !== ''}>
            <Icon name="image" size={16} />
            {busy === 'frames' ? 'Loading layers…' : nodeId ? 'Choose a layer or image inside' : 'Choose frames on this page'}
          </button>
        )}

        {frames && pickerOpen && (
          <div className="ws-picker">
            <input
              type="search"
              placeholder={`Search ${frames.length} layers…`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search layers"
              autoFocus
            />
            <div className="ws-filter">
              <button type="button" className={`format-pill${filter === 'images' ? ' active' : ''}`} onClick={() => setFilter('images')}>
                Images ({imageCount})
              </button>
              <button type="button" className={`format-pill${filter === 'all' ? ' active' : ''}`} onClick={() => setFilter('all')}>
                All ({frames.length})
              </button>
              {visibleLayers.length > 1 && (
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => {
                    setSelected(new Set(visibleLayers.map((l) => l.id)));
                    setPickerOpen(false);
                  }}
                >
                  Select all {visibleLayers.length}
                </button>
              )}
            </div>
            {visibleLayers.length === 0 && (
              <p className="field-hint">{query ? 'No layer matches that name.' : 'No images in this layer. Try “All”.'}</p>
            )}
            <ul className="frame-list ws-frames">
              {visibleLayers.slice(0, 300).map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    className={`ws-layer${selected.has(f.id) ? ' on' : ''}`}
                    onClick={() => {
                      setSelected(new Set([f.id]));
                      showInViewer(f.id);
                      setPickerOpen(false);
                    }}
                  >
                    <span className="frame-text">
                      <span className="frame-name">{f.name}</span>
                      <small>{f.width}×{f.height}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {visibleLayers.length > 300 && <p className="field-hint">Showing 300 of {visibleLayers.length}. Search to find others.</p>}
          </div>
        )}

        {!(frames && pickerOpen) && (
          <details className="ws-switch">
            <summary>Use a layer link instead</summary>
            <div className="ws-row ws-link">
              <input
                type="text"
                inputMode="url"
                placeholder="Paste a layer link…"
                value={layerLink}
                onChange={(e) => setLayerLink(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && applyLayerLink()}
                aria-label="Layer link"
              />
              <button type="button" className="icon-btn" onClick={applyLayerLink} aria-label="Use layer link" disabled={!layerLink.trim()}>
                <Icon name="check" size={15} />
              </button>
            </div>
            <p className="field-hint ws-tip">
              <Icon name="help" size={14} />
              <span>In Figma, right-click a layer → <em>Copy link to selection</em>, then paste it here.</span>
            </p>
          </details>
        )}

        <div className="ws-two">
          <label className="ws-section">
            <span className="ws-label">Format</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as FigmaExportFormat)}>
              {FORMATS.map((f) => (
                <option key={f} value={f}>{f === 'jpeg' ? 'JPEG' : f.toUpperCase()}</option>
              ))}
            </select>
          </label>
          {format !== 'svg' && (
            <label className="ws-section">
              <span className="ws-label">Clarity</span>
              <select value={clarity} onChange={(e) => setClarity(Number(e.target.value))}>
                {CLARITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="ws-section ws-size">
          <span className="ws-label">Size <small className="optional">optional, keeps the shape</small></span>
          <div className="ws-size-row">
            <input
              type="number"
              min={1}
              max={16000}
              inputMode="numeric"
              aria-label="Width in pixels"
              value={customW}
              placeholder={firstFrame ? `${Math.round(firstFrame.width)} (width)` : 'Width'}
              onChange={(e) => {
                const v = e.target.value;
                setCustomW(v);
                if (firstFrame && Number(v) > 0) setCustomH(String(Math.round((Number(v) * firstFrame.height) / firstFrame.width)));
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
              placeholder={firstFrame ? `${Math.round(firstFrame.height)} (height)` : 'Height'}
              onChange={(e) => {
                const v = e.target.value;
                setCustomH(v);
                if (firstFrame && Number(v) > 0) setCustomW(String(Math.round((Number(v) * firstFrame.width) / firstFrame.height)));
                else if (!v) setCustomW('');
              }}
            />
          </div>
        </div>

        <label className="ws-section ws-quality">
          <span className="ws-label">Quality <strong>{quality}</strong></span>
          <input type="range" min={10} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} />
        </label>

        {firstFrame && outSize && (
          <p className="field-hint ws-preview">
            <Icon name="image" size={14} />
            {Math.round(firstFrame.width)} × {Math.round(firstFrame.height)} → {outSize.width} × {outSize.height} px
            {format !== 'svg' && clarity > 1 ? ` · ${clarity}x clarity` : ''}
            {targets.length > 1 ? ` (first of ${targets.length})` : ''}
          </p>
        )}

        <button
          type="button"
          className="primary block"
          onClick={() => void handleExport()}
          disabled={busy !== '' || !token || targets.length === 0}
        >
          <Icon name="download" size={16} /> {exportLabel}
        </button>

        {error && <p className="error" role="alert"><Icon name="alert" size={15} /> {error}</p>}

        {assets.length > 0 && (
          <div className="figma-results" aria-live="polite">
            <p className="info-note">
              <Icon name="checkCircle" size={16} />
              <span>
                {formatBytes(totalBefore)} → {formatBytes(totalAfter)}
                {totalBefore > totalAfter ? ` (${Math.round(((totalBefore - totalAfter) / totalBefore) * 100)}% smaller)` : ''}
              </span>
            </p>
            {zipUrl && (
              <a className="download-btn ws-zip" href={zipUrl} download={`${fileName || 'figma'}-pixelsmart.zip`}>
                <Icon name="archive" size={15} /> Download all (ZIP)
              </a>
            )}
            <ul className="asset-list">
              {assets.map((a) => (
                <li key={a.id}>
                  <img src={a.url} alt={a.filename} />
                  <span className="frame-text">
                    <span className="frame-name">{a.filename}</span>
                    <small>
                      {a.width > 0 ? `${a.width}×${a.height} · ` : ''}
                      {formatBytes(a.optimizedBytes)}
                    </small>
                  </span>
                  <a className="download-btn sm" href={a.url} download={a.filename} aria-label={`Download ${a.filename}`}>
                    <Icon name="download" size={14} />
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="ws-foot">
          {token ? (
            <button type="button" className="text-btn" onClick={() => setToken('')}>
              <Icon name="key" size={13} /> Change token
            </button>
          ) : (
            <span><Icon name="lock" size={13} /> Token goes only to Figma</span>
          )}
          <a href="/">PixelSmart home</a>
        </div>
      </aside>
    </div>
  );
}
