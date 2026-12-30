import { useEffect } from 'react';
import { BrandMark } from './Icon';

const CONTACT_EMAIL = 'anjukp95@gmail.com';
const UPDATED = '17 December 2026';

/**
 * Privacy policy for the PixelSmart website, Chrome extension, Figma plugin and
 * WordPress plugin. Keep it in step with what the code actually does.
 */
export function PrivacyPage() {
  useEffect(() => {
    document.title = 'Privacy policy — PixelSmart';
  }, []);

  return (
    <div className="legal-wrap">
      <main className="legal" id="main">
        <a className="legal-home" href="/">
          <BrandMark size={28} /> <span>PixelSmart</span>
        </a>

        <h1>Privacy policy</h1>
        <p className="legal-date">Last updated: {UPDATED}</p>

        <p>
          PixelSmart is a free image compressor and converter, published independently by its developer. This policy
          covers the PixelSmart website (pixelsmart.vercel.app), the PixelSmart Chrome extension, the PixelSmart Figma
          plugin and the PixelSmart WordPress plugin.
        </p>

        <section aria-labelledby="p-short">
          <h2 id="p-short">The short version</h2>
          <ul>
            <li>By default your images are processed <strong>on your own device</strong> and never uploaded.</li>
            <li>If you choose <strong>Cloud</strong>, the image is sent over HTTPS to our server only to process it, and is not kept permanently.</li>
            <li>Your Figma token stays on your device and is sent <strong>only to Figma</strong>.</li>
            <li>No ads, no analytics, no tracking cookies. We never sell or share your data.</li>
          </ul>
        </section>

        <section aria-labelledby="p-private">
          <h2 id="p-private">1. Private mode (“In your browser”)</h2>
          <p>
            When you compress or convert an image “In your browser” on the website, in the Chrome extension, or in
            Private mode in the Figma plugin, all processing happens on your device. The image is not uploaded to
            PixelSmart or to anyone else.
          </p>
        </section>

        <section aria-labelledby="p-cloud">
          <h2 id="p-cloud">2. Cloud mode</h2>
          <p>
            Cloud mode is optional. When you choose it (or when the Figma plugin needs it to create AVIF files), the
            image is sent over an encrypted HTTPS connection to the PixelSmart server, which is hosted by Vercel. We
            receive the image, its file name and basic details (format, size, dimensions and a fingerprint used to
            identify the file), and use them only to produce your optimized image.
          </p>
          <ul>
            <li>
              <strong>Chrome extension and Figma plugin:</strong> the uploaded image and its results are deleted from
              the server as soon as your result has been downloaded.
            </li>
            <li>
              <strong>Website:</strong> the image and its results are kept in the server’s temporary storage so they
              can appear in your Library. Only the browser that uploaded them can list them, using random IDs stored
              in that browser. Temporary storage is cleared automatically, and we keep no backups. To have an image
              removed sooner, email us.
            </li>
          </ul>
          <p>The Chrome extension and the website accept files up to 4.5 MB in Cloud mode.</p>
        </section>

        <section aria-labelledby="p-figma">
          <h2 id="p-figma">3. Figma access token</h2>
          <p>
            To export from Figma on the website or with the Chrome extension, you can paste a Figma personal access
            token. It is used only to read and export the frames and layers you choose, and it is sent only to
            Figma (api.figma.com), never to the PixelSmart server.
          </p>
          <ul>
            <li>
              <strong>Website:</strong> kept in memory, or in your browser’s storage only if you tick “Remember on this
              device”. When you open the Figma workspace in a new tab, the token is handed to that tab through your
              browser’s storage and removed within 60 seconds.
            </li>
            <li><strong>Chrome extension:</strong> kept in the extension’s local storage on your computer.</li>
            <li><strong>Figma plugin:</strong> does not need a token.</li>
          </ul>
          <p>You can remove it at any time with “Change token”, by clearing your browser data, or by removing the extension.</p>
        </section>

        <section aria-labelledby="p-device">
          <h2 id="p-device">4. Settings stored on your device</h2>
          <p>
            PixelSmart remembers your choices, such as format, sizes, quality and file-name style, on your device:
            in your browser’s storage, in the extension’s local storage, or in Figma’s plugin storage. These settings
            are never sent to us.
          </p>
        </section>

        <section aria-labelledby="p-sites">
          <h2 id="p-sites">5. Websites you add</h2>
          <p>
            If you add a website on the Websites tab, we store the domain and platform you enter so they can be shown
            back to you. Only the browser that added them can list them.
          </p>
        </section>

        <section aria-labelledby="p-tech">
          <h2 id="p-tech">6. Technical data</h2>
          <p>
            To protect the service from abuse, the server briefly uses your IP address in memory to limit how many
            requests can be made per minute. Our hosting provider, Vercel, keeps standard server logs (such as IP
            address, time and the page requested) under{' '}
            <a href="https://vercel.com/legal/privacy-policy" rel="noopener noreferrer" target="_blank">its own privacy policy</a>.
            PixelSmart uses no analytics, no advertising and no tracking cookies.
          </p>
        </section>

        <section aria-labelledby="p-wp">
          <h2 id="p-wp">7. WordPress plugin</h2>
          <p>
            The WordPress plugin converts images on your own WordPress server. It sends nothing to PixelSmart.
          </p>
        </section>

        <section aria-labelledby="p-ext">
          <h2 id="p-ext">8. Chrome extension permissions</h2>
          <ul>
            <li><strong>Access to websites (all URLs), activeTab and scripting:</strong> to find the images on the page you are viewing when you ask, and to show the export box on figma.com.</li>
            <li><strong>Context menus:</strong> to add “Optimize with PixelSmart” when you right-click an image.</li>
            <li><strong>Storage:</strong> to save your settings and Figma token on your computer.</li>
            <li><strong>Downloads:</strong> to save the optimized files you export.</li>
          </ul>
          <p>
            The extension does not collect your browsing history or the content of the pages you visit. The use of
            information by the extension complies with the Chrome Web Store User Data Policy, including the Limited Use
            requirements.
          </p>
        </section>

        <section aria-labelledby="p-share">
          <h2 id="p-share">9. Sharing</h2>
          <p>
            We do not sell, rent or trade your data, and we do not use your images for advertising or to train AI
            models. Data is only handled by the services needed to run PixelSmart: Vercel (hosting, for Cloud mode)
            and Figma (when you export from Figma with your token).
          </p>
        </section>

        <section aria-labelledby="p-rights">
          <h2 id="p-rights">10. Your choices</h2>
          <ul>
            <li>Use “In your browser” / Private mode to keep images on your device.</li>
            <li>Clear your browser data, or remove the extension or plugin, to delete everything stored on your device.</li>
            <li>Email us to ask about, or delete, anything held on the server.</li>
          </ul>
        </section>

        <section aria-labelledby="p-kids">
          <h2 id="p-kids">11. Children</h2>
          <p>PixelSmart is not directed at children under 13, and we do not knowingly collect their personal data.</p>
        </section>

        <section aria-labelledby="p-changes">
          <h2 id="p-changes">12. Changes</h2>
          <p>If this policy changes, we will update this page and the “Last updated” date above.</p>
        </section>

        <section aria-labelledby="p-contact">
          <h2 id="p-contact">13. Contact</h2>
          <p>
            Questions or requests: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          </p>
        </section>

        <p className="legal-back"><a href="/">← Back to PixelSmart</a></p>
      </main>
    </div>
  );
}
