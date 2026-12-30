/**
 * Visible FAQ. Keep the wording in sync with the FAQPage JSON-LD in index.html:
 * search engines only trust structured data that matches what visitors can see.
 */
const FAQ: Array<{ q: string; a: string }> = [
  { q: 'Is PixelSmart free?', a: 'Yes. The web app, the Chrome extension, the Figma plugin and the WordPress plugin are free to use.' },
  {
    q: 'Are my images uploaded to a server?',
    a: 'Not by default. Images are compressed in your own browser and never leave your computer. Cloud mode is optional: the image is sent over HTTPS to the PixelSmart server for processing and stored only temporarily.',
  },
  {
    q: 'Which image formats are supported?',
    a: 'You can compress and convert JPEG, PNG, WebP, AVIF and SVG. SVG files are cleaned and minified, pictures embedded inside SVGs are recompressed, and PNG or JPEG images can be traced into SVG vectors.',
  },
  {
    q: 'Will compression reduce image quality?',
    a: 'You choose the quality with a slider and compare before and after side by side. If a compressed file would not be smaller than the original, PixelSmart keeps your original.',
  },
  {
    q: 'Can I export images from Figma?',
    a: 'Yes. Use the PixelSmart Figma plugin, the Chrome extension on figma.com, or paste a Figma link and token on the website to export frames and layers as WebP, AVIF, JPEG, PNG or SVG.',
  },
  {
    q: 'What is the best image format for websites?',
    a: 'WebP works in every modern browser and is usually much smaller than JPEG or PNG. AVIF is often smaller still. Use SVG for logos and icons, and PNG only when you need lossless pixels.',
  },
];

export function FaqSection() {
  return (
    <section className="faq" aria-labelledby="faq-title">
      <h2 id="faq-title">Frequently asked questions</h2>
      <div className="faq-list">
        {FAQ.map((item) => (
          <details key={item.q} className="faq-item">
            <summary>
              <h3>{item.q}</h3>
            </summary>
            <p>{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
