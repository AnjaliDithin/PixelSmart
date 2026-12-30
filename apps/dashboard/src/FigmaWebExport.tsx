import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { parseFigmaUrl } from './figmaImporter';
import { HANDOFF_KEY, TOKEN_KEY, workspaceHref } from './FigmaWorkspace';

function readSavedToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

/**
 * Opens the Figma file in a new PixelSmart tab (/figma?url=…) with the
 * PixelSmart box floating over it. No extension, any browser, any device.
 * The token is handed over through this site's own storage, never the URL.
 */
export function FigmaWebExport() {
  const [url, setUrl] = useState('');
  const [token, setToken] = useState(readSavedToken);
  const [remember, setRemember] = useState(() => readSavedToken() !== '');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (remember && token.trim()) localStorage.setItem(TOKEN_KEY, token.trim());
      else localStorage.removeItem(TOKEN_KEY);
    } catch {
      // storage blocked
    }
  }, [remember, token]);

  function handleOpen(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    let clean: string;
    try {
      clean = parseFigmaUrl(url).url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enter a valid Figma link.');
      return;
    }
    try {
      if (token.trim()) localStorage.setItem(HANDOFF_KEY, JSON.stringify({ token: token.trim(), at: Date.now() }));
    } catch {
      // storage blocked: the new tab will ask for the token
    }
    const win = window.open(workspaceHref(clean), '_blank');
    if (!win) window.location.href = workspaceHref(clean);
  }

  return (
    <section className="panel figma-web" aria-labelledby="figma-any">
      <h2 id="figma-any"><Icon name="globe" /> Export from Figma — any browser</h2>
      <p className="hint">
        Paste a Figma link and your token, then click Open. The file opens in a new tab with the PixelSmart box on it. Works in any
        browser, on any device: nothing to install.
      </p>

      <form className="figma-connect" onSubmit={handleOpen} noValidate>
        <label>
          Figma link
          <input
            type="text"
            inputMode="url"
            placeholder="figma.com/design/…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            autoComplete="off"
          />
        </label>
        <label>
          Figma token
          <input
            type="password"
            placeholder="figd_…"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
          />
        </label>
        <button type="submit" className="primary">
          <Icon name="external" size={15} /> Open
        </button>
      </form>
      <div className="figma-meta">
        <label className="inline-check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember token on this computer
        </label>
        <span className="field-hint inline">
          <Icon name="lock" size={14} /> Your token goes only to Figma. Images are optimized in this browser.
        </span>
      </div>

      {error && <p className="error" role="alert"><Icon name="alert" size={15} /> {error}</p>}

      <p className="field-hint">
        <Icon name="help" size={14} /> Shortcut: in any Figma link, replace <code>www.figma.com</code> with{' '}
        <code>pixelsmart.vercel.app/figma</code>.
      </p>

      <details className="advanced">
        <summary><Icon name="help" size={14} /> How to get a token</summary>
        <ul className="steps">
          <li>Figma → <strong>Settings → Security → Personal access tokens → Generate new token</strong>.</li>
          <li>Give it the <em>File content: read</em> scope and copy it (starts with <code>figd_</code>).</li>
          <li>Use a token from an account that can open the file.</li>
          <li>
            <strong>“Rate limit reached”:</strong> Figma limits API calls per account, not per token, so a new token will not help. Free
            plans and View/Collab seats get only a few a month; Full or Dev seats on a paid plan get far more. Use the desktop plugin,
            which has no limit.
          </li>
        </ul>
      </details>
    </section>
  );
}
