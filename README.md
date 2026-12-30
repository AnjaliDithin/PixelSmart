# PixelSmart — Universal Image Optimization Platform

Upload an image once and optimize it across **Local** (browser, CLI, WordPress server) and **Cloud** (Sharp/libvips REST API + content-negotiated CDN) workflows.

## Monorepo Structure

- `packages/shared-types` — Shared TypeScript types, optimization profiles, `Accept`-header format negotiation, canonical cache keys, and `srcset` builders.
- `packages/image-engine` — Core **Sharp + libvips** processing engine (AVIF, WebP, JPEG, PNG, lossy/lossless, EXIF control, anti-decompression-bomb magic-byte & pixel guards, Retina `1x`/`2x`/`3x` without artificial upscaling) + `pixelsmart` local CLI.
- `packages/sdk` — JavaScript/TypeScript client, Next.js custom `<Image>` loader, and responsive `<picture>` builder.
- `apps/api` — Express REST API (`/v1/images/*`, `/v1/usage`, `/v1/websites`) and on-demand `/v1/cdn/:id` transformation & caching endpoint.
- `apps/dashboard` — React + Vite SaaS prototype with drag-and-drop upload, Local Browser vs. Cloud Engine toggle, interactive Before/After comparison slider, Retina `srcset` output, library, and integration snippets.
- `apps/extension` — Chrome / Edge / Firefox **Manifest V3** browser extension with right-click context menus, page image inspector, local browser compression, cloud mode, and ZIP batch export.
- `integrations/wordpress/pixelsmart` — WordPress plugin starter with true local Imagick/GD capability detection and explicit cloud toggle.
- `infrastructure/database/schema.sql` — PostgreSQL schema covering all 11 production tables.

## Quick Start

```bash
npm install
npm run build
npm test
```

Run the API/CDN server and Dashboard locally:

```bash
npm run dev:api       # http://localhost:4100
npm run dev:dashboard # http://localhost:4101
```

Load the Browser Extension (`apps/extension/dist`) via `chrome://extensions` → Developer mode → Load unpacked after running `npm run build:extension`.
