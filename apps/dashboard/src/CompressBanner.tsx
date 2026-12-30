/** Bottom banner: a heavy photo goes through PixelSmart and comes out light (MB → KB). */
export function CompressBanner() {
  return (
    <section className="compress-banner" aria-label="How PixelSmart works">
      <svg
        viewBox="0 0 1100 300"
        role="img"
        aria-labelledby="cb-title cb-desc"
        preserveAspectRatio="xMidYMid meet"
      >
        <title id="cb-title">From megabytes to kilobytes</title>
        <desc id="cb-desc">
          An example photo of 2.4 MB is optimized by PixelSmart into a 186 KB WebP that looks the same.
        </desc>
        <defs>
          <linearGradient id="cb-sky" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#38bdf8" />
            <stop offset="0.55" stop-color="#6366f1" />
            <stop offset="1" stop-color="#ec4899" />
          </linearGradient>
          <linearGradient id="cb-sun" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#fde68a" />
            <stop offset="1" stop-color="#f97316" />
          </linearGradient>
          <linearGradient id="cb-brand" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#3b82f6" />
            <stop offset="0.55" stop-color="#4f46e5" />
            <stop offset="1" stop-color="#7c3aed" />
          </linearGradient>
          <linearGradient id="cb-flow" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stop-color="#fff" stop-opacity="0" />
            <stop offset="0.5" stop-color="#fff" stop-opacity="0.85" />
            <stop offset="1" stop-color="#fff" stop-opacity="0" />
          </linearGradient>
          <clipPath id="cb-big"><rect x="70" y="40" width="300" height="200" rx="18" /></clipPath>
          <clipPath id="cb-small"><rect x="790" y="85" width="165" height="110" rx="12" /></clipPath>
          <filter id="cb-shadow" x="-20%" y="-20%" width="140%" height="160%">
            <feDropShadow dx="0" dy="14" stdDeviation="16" floodColor="#0f172a" floodOpacity="0.35" />
          </filter>
        </defs>

        {/* Heavy original */}
        <g filter="url(#cb-shadow)">
          <rect x="70" y="40" width="300" height="200" rx="18" fill="#fff" />
          <g clipPath="url(#cb-big)">
            <rect x="70" y="40" width="300" height="200" fill="url(#cb-sky)" />
            <circle cx="300" cy="100" r="34" fill="url(#cb-sun)" />
            <path d="M70 200 Q160 140 250 190 T370 175 V240 H70z" fill="#14532d" />
            <path d="M70 220 Q180 180 290 215 T370 210 V240 H70z" fill="#052e16" />
          </g>
        </g>
        <rect x="96" y="218" width="120" height="44" rx="22" fill="#fff" filter="url(#cb-shadow)" />
        <text x="156" y="247" textAnchor="middle" fontSize="20" fontWeight="800" fill="#dc2626">2.4 MB</text>
        <text x="220" y="285" textAnchor="middle" fontSize="15" fill="#c7d2fe">photo.png</text>

        {/* Flow in */}
        <g className="cb-dots" fill="#fff">
          <circle cx="410" cy="140" r="5" opacity="0.5" />
          <circle cx="440" cy="140" r="5" opacity="0.7" />
          <circle cx="470" cy="140" r="5" opacity="0.9" />
        </g>
        <rect x="395" y="138" width="120" height="4" rx="2" fill="url(#cb-flow)" />

        {/* PixelSmart engine */}
        <g filter="url(#cb-shadow)">
          <rect x="500" y="60" width="160" height="160" rx="40" fill="url(#cb-brand)" />
          <g transform="translate(524 84) scale(0.21875)">
            <path
              fill="#fff"
              d="M150 104h212a46 46 0 0 1 46 46v68a24 24 0 0 1-24 24H266a24 24 0 0 0-24 24v118a24 24 0 0 1-24 24h-68a46 46 0 0 1-46-46V150a46 46 0 0 1 46-46z"
            />
            <rect x="282" y="282" width="126" height="126" rx="34" fill="#f59e0b" />
          </g>
        </g>
        <text x="580" y="250" textAnchor="middle" fontSize="16" fontWeight="700" fill="#fff">PixelSmart</text>

        {/* Flow out */}
        <rect x="660" y="138" width="120" height="4" rx="2" fill="url(#cb-flow)" />
        <path d="M748 126 L770 140 L748 154" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />

        {/* Light result: same picture, smaller file */}
        <g filter="url(#cb-shadow)">
          <rect x="790" y="85" width="165" height="110" rx="12" fill="#fff" />
          <g clipPath="url(#cb-small)">
            <rect x="790" y="85" width="165" height="110" fill="url(#cb-sky)" />
            <circle cx="917" cy="118" r="19" fill="url(#cb-sun)" />
            <path d="M790 173 Q840 140 890 168 T955 160 V195 H790z" fill="#14532d" />
            <path d="M790 184 Q850 162 910 182 T955 179 V195 H790z" fill="#052e16" />
          </g>
        </g>
        <rect x="812" y="176" width="120" height="44" rx="22" fill="#fff" filter="url(#cb-shadow)" />
        <text x="872" y="205" textAnchor="middle" fontSize="20" fontWeight="800" fill="#16a34a">186 KB</text>
        <text x="872" y="248" textAnchor="middle" fontSize="15" fill="#c7d2fe">photo.webp</text>

        {/* Result badge */}
        <g transform="translate(975 70)">
          <rect width="100" height="52" rx="14" fill="#fde68a" />
          <text x="50" y="25" textAnchor="middle" fontSize="20" fontWeight="800" fill="#78350f">−92%</text>
          <text x="50" y="43" textAnchor="middle" fontSize="11" fontWeight="600" fill="#92400e">same look</text>
        </g>
      </svg>
      <p className="compress-banner-note">
        Example: a 2.4 MB photo saved as a 186 KB WebP. Real savings depend on the image.
      </p>
    </section>
  );
}
