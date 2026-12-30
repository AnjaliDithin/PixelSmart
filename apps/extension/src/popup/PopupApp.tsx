import React, { useEffect, useState } from 'react';
import type { ProcessingMode } from '@pixelsmart/shared-types';
import type { ContextTarget } from '../background';
import type { PageImageInfo } from '../content';
import {
  createZipArchive,
  ExtensionResultItem,
  type ImageFormat,
  optimizeItem,
  readImageSize,
  resolveFactor,
} from './optimizer';
import { brandMarkSvg, iconSvg, type IconName } from '../icons';

type Tab = 'optimize' | 'results';
type Source = 'files' | 'page';

const DEFAULT_API_URL = import.meta.env.VITE_API_URL || 'https://pixelsmart.vercel.app';

const FORMAT_OPTIONS: Array<{ value: ImageFormat; label: string }> = [
  { value: 'original', label: 'Same as file' },
  { value: 'webp', label: 'WebP' },
  { value: 'avif', label: 'AVIF' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG' },
];

/** Clarity level: sharpening strength. Never changes the pixel size. */
const SCALE_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1, label: '1x (normal)' },
  { value: 1.5, label: '1.5x' },
  { value: 2, label: '2x' },
  { value: 3, label: '3x' },
  { value: 4, label: '4x (max)' },
];

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '') || 'image';
}

export function PopupApp() {
  const [tab, setTab] = useState<Tab>('optimize');
  const [source, setSource] = useState<Source>('files');
  const [mode, setMode] = useState<ProcessingMode>('local');
  const apiBaseUrl = DEFAULT_API_URL;
  const [format, setFormat] = useState<ImageFormat>('original');
  const [quality, setQuality] = useState(80);
  const [scale, setScale] = useState(1);
  const [customW, setCustomW] = useState('');
  const [customH, setCustomH] = useState('');
  const [srcSize, setSrcSize] = useState<{ width: number; height: number } | null>(null);

  const [localFiles, setLocalFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [pageImages, setPageImages] = useState<PageImageInfo[]>([]);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<ExtensionResultItem[]>([]);
  const [onFigmaTab, setOnFigmaTab] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  function savePreferences(
    patch: Partial<{ mode: ProcessingMode; quality: number; scale: number }>
  ) {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      // Merge with stored prefs so values set elsewhere (e.g. the Figma token) are kept.
      chrome.storage.local.get('pixelsmartPrefs', (res) => {
        chrome.storage.local.set({
          pixelsmartPrefs: { ...(res.pixelsmartPrefs || {}), mode, quality, scale, ...patch },
        });
      });
    }
  }

  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get(['pendingContextTarget', 'pixelsmartPrefs'], (res) => {
        const prefs = res.pixelsmartPrefs as
          | { mode?: ProcessingMode; apiBaseUrl?: string; quality?: number; scale?: number }
          | undefined;
        if (prefs) {
          if (prefs.mode === 'local' || prefs.mode === 'cloud') setMode(prefs.mode);
          if (prefs.apiBaseUrl !== undefined) {
            // Cloud URL is no longer user-editable; drop any old custom value.
            const { apiBaseUrl: _old, ...rest } = prefs;
            chrome.storage.local.set({ pixelsmartPrefs: rest });
          }
          if (typeof prefs.quality === 'number') setQuality(prefs.quality);
          if (typeof prefs.scale === 'number' && SCALE_OPTIONS.some((o) => o.value === prefs.scale)) setScale(prefs.scale);
        }

        const target = res.pendingContextTarget as ContextTarget | undefined;
        if (target) {
          if (target.action === 'webp') setFormat('webp');
          if (target.action === 'avif') setFormat('avif');
          if (target.action === 'ai') {
            setMode('cloud');
            setStatus('AI enhancement uses PixelSmart Cloud API.');
          }
          setSelectedUrls(new Set([target.srcUrl]));
          setTab('optimize');
          setSource('page');
          void scanActiveTab({ keepUrl: target.srcUrl });
          chrome.storage.local.remove('pendingContextTarget');
        }
      });
    }
    if (typeof chrome !== 'undefined' && chrome.tabs) {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const activeUrl = tabs?.[0]?.url || '';
        if (/https:\/\/[^/]*figma\.com\/(?:design|file|proto|board|make|slides|site|deck)\//.test(activeUrl)) {
          setOnFigmaTab(true);
          const tabId = tabs[0]?.id;
          if (tabId) {
            chrome.tabs.sendMessage(tabId, { type: 'PIXELSMART_SHOW_FIGMA_BOX' }, () => {
              if (chrome.runtime.lastError && chrome.scripting?.executeScript) {
                void chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
              }
            });
          }
        }
      });
    }
  }, []);

  async function scanActiveTab(options?: { clearSelection?: boolean; keepUrl?: string }) {
    setStatus(null);
    setScanning(true);
    if (typeof chrome === 'undefined' || !chrome.tabs) {
      setPageImages([]);
      setSelectedUrls(new Set());
      setStatus('Chrome extension APIs unavailable outside browser extension context.');
      setScanning(false);
      return;
    }

    const [tabInfo] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabInfo?.id) {
      setPageImages([]);
      setSelectedUrls(new Set());
      setScanning(false);
      return;
    }

    const tabId = tabInfo.id;
    const queryTabImages = () =>
      new Promise<PageImageInfo[] | null>((resolve) => {
        chrome.tabs.sendMessage(
          tabId,
          { type: 'PIXELSMART_SCAN_IMAGES' },
          (response?: { images?: PageImageInfo[] }) => {
            if (chrome.runtime.lastError) {
              resolve(null);
              return;
            }
            resolve(response?.images ?? []);
          }
        );
      });

    let images = await queryTabImages();
    if (images === null && chrome.scripting?.executeScript) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['content.js'],
        });
        images = await queryTabImages();
      } catch {
        images = null;
      }
    }

    setScanning(false);

    if (images === null) {
      setPageImages([]);
      setSelectedUrls(new Set());
      setStatus('Could not inspect this page (Chrome blocks internal pages like chrome://).');
      return;
    }

    setPageImages(images);
    if (options?.clearSelection) {
      setSelectedUrls(new Set());
    } else {
      const validSrcs = new Set(images.map((i) => i.src));
      setSelectedUrls((prev) => {
        const next = new Set(Array.from(prev).filter((u) => validSrcs.has(u)));
        if (options?.keepUrl) next.add(options.keepUrl);
        return next;
      });
    }
  }

  async function runOptimization() {
    setBusy(true);
    setStatus(null);
    const out: ExtensionResultItem[] = [];
    const toPx = (v: string) => {
      const n = Math.round(Number(v));
      return Number.isFinite(n) && n >= 1 && n <= 16000 ? n : undefined;
    };
    const size = { scale, width: toPx(customW), height: toPx(customH) };
    let skipped = 0;
    let lastError: string | null = null;

    try {
      if (source === 'files') {
        for (const file of localFiles) {
          try {
            out.push(
              await optimizeItem(file, file.name, {
                mode,
                apiBaseUrl,
                format,
                quality,
                ...size,
              })
            );
          } catch (err) {
            skipped += 1;
            lastError = err instanceof Error ? err.message : 'Optimization failed.';
          }
        }
      } else {
        for (const url of selectedUrls) {
          try {
            const resp = await fetch(url);
            if (!resp.ok) {
              skipped += 1;
              continue;
            }
            const blob = await resp.blob();
            if (
              blob.size === 0 ||
              blob.type.startsWith('text/')
            ) {
              skipped += 1;
              continue;
            }
            const fileName = url.split('/').pop()?.split('?')[0] || 'page-image';
            out.push(
              await optimizeItem(blob, fileName, {
                mode,
                apiBaseUrl,
                format,
                quality,
                ...size,
              })
            );
          } catch (err) {
            skipped += 1;
            lastError = err instanceof Error ? err.message : 'Optimization failed.';
          }
        }
      }

      if (out.length === 0) {
        setStatus(lastError || 'No supported raster images could be processed.');
        return;
      }

      if (skipped > 0) {
        setStatus(`Optimized ${out.length} image(s). Skipped ${skipped} unsupported/unreadable item(s).`);
      }

      setResults(out);
      setTab('results');
    } finally {
      setBusy(false);
    }
  }

  function downloadZip() {
    if (results.length === 0) return;
    const zipBlob = createZipArchive(results);
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pixelsmart-optimized.zip';
    a.click();
  }

  function updateMode(next: ProcessingMode) {
    setMode(next);
    setStatus(null);
    savePreferences({ mode: next });
  }

  function updateQuality(next: number) {
    setQuality(next);
    savePreferences({ quality: next });
  }

  // Size of the first chosen image, for the "1200 × 675 → 2400 × 1350" preview.
  const firstPageImage = pageImages.find((i) => selectedUrls.has(i.src));
  useEffect(() => {
    let cancelled = false;
    if (source === 'page') {
      setSrcSize(
        firstPageImage && firstPageImage.naturalWidth > 0
          ? { width: firstPageImage.naturalWidth, height: firstPageImage.naturalHeight }
          : null
      );
      return;
    }
    const file = localFiles[0];
    if (!file) {
      setSrcSize(null);
      return;
    }
    readImageSize(file, file.name)
      .then((s) => !cancelled && setSrcSize(s.width > 0 ? s : null))
      .catch(() => !cancelled && setSrcSize(null));
    return () => {
      cancelled = true;
    };
  }, [source, localFiles, firstPageImage?.src]);

  function targetPreview(): { width: number; height: number } | null {
    if (!srcSize) return null;
    const f = resolveFactor(srcSize, {
      width: Number(customW) > 0 ? Number(customW) : undefined,
      height: Number(customH) > 0 ? Number(customH) : undefined,
    });
    return { width: Math.max(1, Math.round(srcSize.width * f)), height: Math.max(1, Math.round(srcSize.height * f)) };
  }

  const totalLocalBytes = localFiles.reduce((s, f) => s + f.size, 0);
  const totalOrigResults = results.reduce((s, r) => s + r.originalBytes, 0);
  const totalOptResults = results.reduce((s, r) => s + r.optimizedBytes, 0);
  const totalSavedPercent =
    totalOrigResults > 0
      ? Number((((totalOrigResults - totalOptResults) / totalOrigResults) * 100).toFixed(1))
      : 0;
  const allPageSelected = pageImages.length > 0 && selectedUrls.size === pageImages.length;
  const readyCount = source === 'files' ? localFiles.length : selectedUrls.size;

  function showFigmaBox() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tabId = tabs?.[0]?.id;
      if (!tabId) return;
      chrome.tabs.sendMessage(tabId, { type: 'PIXELSMART_SHOW_FIGMA_BOX' }, () => {
        if (chrome.runtime.lastError && chrome.scripting?.executeScript) {
          void chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
        }
      });
    });
  }

  return (
    <div className="ext-shell">
      <header className="ext-head">
        <div className="brand">
          <span className="ic-wrap" dangerouslySetInnerHTML={{ __html: brandMarkSvg(32) }} />
          <div>
            <strong>PixelSmart</strong>
            <small>Make images smaller</small>
          </div>
        </div>
      </header>

      {onFigmaTab && (
        <div className="banner">
          <Icon name="pen" />
          <span><strong>Figma file open</strong><small>Select a frame to export it.</small></span>
          <button type="button" className="btn sm" onClick={showFigmaBox}>
            <Icon name="eye" size={13} /> Show box
          </button>
        </div>
      )}

      <nav className="tabs" aria-label="Sections">
        <button
          type="button"
          className={tab === 'optimize' ? 'active' : ''}
          aria-current={tab === 'optimize' ? 'page' : undefined}
          onClick={() => setTab('optimize')}
        >
          <Icon name="image" size={14} /> Optimize
        </button>
        <button
          type="button"
          className={tab === 'results' ? 'active' : ''}
          aria-current={tab === 'results' ? 'page' : undefined}
          onClick={() => setTab('results')}
        >
          <Icon name="checkCircle" size={14} /> Results
          {results.length > 0 && <span className="count">{results.length}</span>}
        </button>
      </nav>

      {status && (
        <p className="alert" role="alert">
          <Icon name="alert" size={14} /> <span>{status}</span>
        </p>
      )}

      {tab === 'optimize' && (
        <div className="card">
          <div className="segmented" role="group" aria-label="Image source">
            <button
              type="button"
              className={source === 'files' ? 'active' : ''}
              aria-pressed={source === 'files'}
              onClick={() => setSource('files')}
            >
              <Icon name="upload" size={14} /> My files
            </button>
            <button
              type="button"
              className={source === 'page' ? 'active' : ''}
              aria-pressed={source === 'page'}
              onClick={() => {
                setSource('page');
                void scanActiveTab();
              }}
            >
              <Icon name="globe" size={14} /> This page
            </button>
          </div>

          {source === 'files' ? (
            <>
              <label
                className={`drop-box ${dragOver ? 'drag' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
                  if (files.length > 0) setLocalFiles(files);
                }}
              >
                <input
                  className="visually-hidden"
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={(e) => setLocalFiles(Array.from(e.target.files ?? []))}
                />
                <span className="drop-icon"><Icon name="upload" size={20} /></span>
                <strong>Drop images or click to choose</strong>
                <small>PNG, JPEG, WebP, AVIF or SVG</small>
              </label>

              {localFiles.length > 0 && (
                <div className="chip-row">
                  <Icon name="image" size={14} />
                  <span className="grow">
                    <strong>{localFiles.length === 1 ? localFiles[0].name : `${localFiles.length} images`}</strong>
                    <small> · {fmtBytes(totalLocalBytes)}</small>
                  </span>
                  <button type="button" className="icon-btn sm" aria-label="Clear files" title="Clear" onClick={() => setLocalFiles([])}>
                    <Icon name="x" size={13} />
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="row-between">
                <small>{pageImages.length} found · {selectedUrls.size} selected</small>
                <div className="row">
                  {pageImages.length > 0 && (
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() =>
                        setSelectedUrls(allPageSelected ? new Set() : new Set(pageImages.map((i) => i.src)))
                      }
                    >
                      <Icon name="check" size={13} /> {allPageSelected ? 'None' : 'All'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn ghost sm"
                    disabled={scanning}
                    onClick={() => void scanActiveTab({ clearSelection: true })}
                  >
                    <Icon name="refresh" size={13} /> {scanning ? 'Scanning…' : 'Rescan'}
                  </button>
                </div>
              </div>

              {pageImages.length === 0 ? (
                <div className="empty-box">
                  <Icon name="globe" size={22} />
                  <span>No images found. Open a web page and click <strong>Rescan</strong>.</span>
                </div>
              ) : (
                <ul className="img-grid">
                  {pageImages.map((img) => {
                    const checked = selectedUrls.has(img.src);
                    return (
                      <li key={img.src}>
                        <label className={checked ? 'on' : ''} title={`${img.naturalWidth}×${img.naturalHeight} · ${img.domain}`}>
                          <input
                            className="visually-hidden"
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = new Set(selectedUrls);
                              if (checked) next.delete(img.src);
                              else next.add(img.src);
                              setSelectedUrls(next);
                            }}
                          />
                          <img src={img.src} alt={img.alt || 'Page image'} />
                          <span className="tick"><Icon name="check" size={11} /></span>
                          <span className="dims">{img.naturalWidth}×{img.naturalHeight}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}

          <div className="opt-row two">
            <label className="field">
              <span className="field-label">Format</span>
              <select
                value={format}
                onChange={(e) => { setFormat(e.target.value as ImageFormat); setStatus(null); }}
              >
                {FORMAT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Clarity</span>
              <select
                value={scale}
                onChange={(e) => {
                  const s = Number(e.target.value);
                  setScale(s);
                  savePreferences({ scale: s });
                }}
              >
                {SCALE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
          </div>

          {(
            <div className="opt-row size-row">
              <label className="field">
                <span className="field-label">Width <small>(optional)</small></span>
                <input
                  type="number"
                  min={1}
                  max={16000}
                  inputMode="numeric"
                  value={customW}
                  placeholder={srcSize ? String(srcSize.width) : 'Auto'}
                  onChange={(e) => {
                    const v = e.target.value;
                    setCustomW(v);
                    // Keep the image's shape: fill height from width.
                    if (srcSize && Number(v) > 0) {
                      setCustomH(String(Math.round((Number(v) * srcSize.height) / srcSize.width)));
                    } else if (!v) setCustomH('');
                  }}
                />
              </label>
              <span className="times" aria-hidden="true">×</span>
              <label className="field">
                <span className="field-label">Height <small>(optional)</small></span>
                <input
                  type="number"
                  min={1}
                  max={16000}
                  inputMode="numeric"
                  value={customH}
                  placeholder={srcSize ? String(srcSize.height) : 'Auto'}
                  onChange={(e) => {
                    const v = e.target.value;
                    setCustomH(v);
                    if (srcSize && Number(v) > 0) {
                      setCustomW(String(Math.round((Number(v) * srcSize.width) / srcSize.height)));
                    } else if (!v) setCustomW('');
                  }}
                />
              </label>
            </div>
          )}

          {(() => {
            const notes: string[] = [];
            if (srcSize) {
              const t = targetPreview();
              if (t) notes.push(`${srcSize.width} × ${srcSize.height} → ${t.width} × ${t.height} px${scale !== 1 ? ` · ${scale}x clarity` : ''}${readyCount > 1 ? ' (first image)' : ''}`);
            }
            if (format === 'original') notes.push('Keeps each file’s format and makes it smaller, privately.');
            if (format === 'svg') notes.push('Compresses SVG files only; other images keep their format.');
            if (notes.length === 0) return null;
            return (
              <p className="hint-line">
                <Icon name="eye" size={13} />
                <span>{notes.join(' · ')}</span>
              </p>
            );
          })()}

          <div className="segmented" role="group" aria-label="Where to process" hidden={format === 'svg' || format === 'original'}>
            <button
              type="button"
              className={mode === 'local' ? 'active' : ''}
              aria-pressed={mode === 'local'}
              onClick={() => updateMode('local')}
              title="Runs on your computer. Nothing is uploaded."
            >
              <Icon name="lock" size={14} /> Private
            </button>
            <button
              type="button"
              className={mode === 'cloud' ? 'active' : ''}
              aria-pressed={mode === 'cloud'}
              onClick={() => updateMode('cloud')}
              title="Uses the PixelSmart cloud."
            >
              <Icon name="cloud" size={14} /> Cloud
            </button>
          </div>

          <label className="field">
            <span className="field-label row-between">
              Quality <output>{quality}</output>
            </span>
            <input
              type="range"
              min={10}
              max={100}
              value={quality}
              onChange={(e) => updateQuality(Number(e.target.value))}
            />
          </label>

          <button className="btn block lg" disabled={busy || readyCount === 0} onClick={() => void runOptimization()}>
            <Icon name="logo" size={15} />
            {busy
              ? `Converting…`
              : readyCount === 0
                ? 'Choose images first'
                : format === 'original' ? `Compress ${readyCount} (same format)` : `Convert ${readyCount} to ${format.toUpperCase()}`}
          </button>
        </div>
      )}

      {tab === 'results' && (
        <div className="card">
          {results.length === 0 ? (
            <div className="empty-box">
              <Icon name="image" size={22} />
              <span>Nothing yet. Optimized images show up here.</span>
            </div>
          ) : (
            <>
              <div className="summary">
                <Icon name="checkCircle" size={18} />
                <span className="grow">
                  <strong>{totalSavedPercent}% smaller</strong>
                  <small>{results.length} file{results.length > 1 ? 's' : ''} · {fmtBytes(totalOrigResults)} → {fmtBytes(totalOptResults)}</small>
                </span>
                <button type="button" className="icon-btn sm" aria-label="Clear results" title="Clear" onClick={() => setResults([])}>
                  <Icon name="trash" size={13} />
                </button>
              </div>
              {results.length > 1 && (
                <button className="btn block" onClick={downloadZip}>
                  <Icon name="archive" size={14} /> Download all (ZIP)
                </button>
              )}
              <ul className="res-list">
                {results.map((r) => {
                  const outFile = `${stripExt(r.name)}.${r.format}`;
                  return (
                    <li key={r.id}>
                      <img className="thumb" src={r.dataUrl} alt="" />
                      <div className="grow">
                        <strong>{outFile}</strong>
                        <small>
                          {fmtBytes(r.originalBytes)} → {fmtBytes(r.optimizedBytes)} · <b className="good">−{r.savingsPercent}%</b>
                        </small>
                        {r.note && <small className="note">{r.note}</small>}
                      </div>
                      <a className="icon-btn primary" href={r.dataUrl} download={outFile} aria-label={`Download ${outFile}`} title="Download">
                        <Icon name="download" size={14} />
                      </a>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  // ICONS holds static SVG markup only (no user data).
  return <span className="ic-wrap" dangerouslySetInnerHTML={{ __html: iconSvg(name, size) }} />;
}
