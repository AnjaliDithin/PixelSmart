# PixelSmart Deployment & Publishing Guide

## 1. Deploy Live Web App + API + CDN with Docker

> **Note:** Vercel hosts the static Dashboard (`https://pixelsmart.vercel.app`) via `vercel.json`, while the Sharp/libvips API (`infrastructure/docker/Dockerfile.api`) runs in Docker (on **Render**, **Railway**, **Fly.io**, or a **VPS**).

### Option A: Connect Docker API (Render or Railway) to Vercel
1. Push `PixelSmart` to GitHub.
2. Deploy the Docker API using the preconfigured [render.yaml](file:///D:/projects/Other%20projects/PixelSmart/render.yaml) (Render Blueprint) or [railway.toml](file:///D:/projects/Other%20projects/PixelSmart/railway.toml) (Railway), and paste your `SUPABASE_SECRET_KEY`.
3. Connect your Vercel Dashboard to that live Docker API URL:
   ```bash
   npx vercel env add VITE_API_URL production
   # paste your Docker API URL, e.g. https://pixelsmart-api.onrender.com
   npx vercel --prod --yes
   ```

### Option B: Self-Hosted Full Stack (`docker compose`)

1. Copy `.env.example` to `.env` and configure production values:
   ```bash
   cp .env.example .env
   ```
   - Set `SUPABASE_URL=https://dykdbwvmawerjpewsiou.supabase.co` and paste your `SUPABASE_SECRET_KEY` from Supabase Project Settings → API Keys (leave empty to use local disk storage).
   - Set `PIXELSMART_API_KEY` if you want to restrict uploads/optimizations to authorized clients.
   - Set `CORS_ORIGIN` if hosting the dashboard on a separate domain.

2. Build and start the containers:
   ```bash
   docker compose up -d --build
   ```
   - **Dashboard + Nginx proxy**: `http://your-server:8080` (proxies `/v1/*` to `api:4100`, 30 MB max upload body).
   - **API & Sharp Engine**: `http://your-server:4100` (persists images/cache in the `pixelsmart_storage` volume).
   - **Optional PostgreSQL + Redis**: run `docker compose --profile db up -d --build` (auto-applies `infrastructure/database/schema.sql`).

3. Put **Cloudflare** (or Caddy/Nginx with Let's Encrypt TLS) in front of port `8080` / `4100` so `/v1/cdn/:id` serves HTTPS and caches variants globally via `Vary: Accept`.

---

## 2. Build & Publish Store Packages

Generate all release ZIPs in `dist-packages/`:

```bash
VITE_API_URL=https://api.yourdomain.com npm run pack:releases
```

This creates:
- `dist-packages/pixelsmart-extension.zip` — Upload to **Chrome Web Store**, **Microsoft Edge Add-ons**, or **Firefox Add-ons**.
- `dist-packages/pixelsmart-figma-plugin.zip` — Import/publish in **Figma Desktop → Plugins → Manage plugins** (update `allowedDomains` in `integrations/figma/manifest.json` and API URL in `integrations/figma/ui.html` if enabling Cloud mode).
- `dist-packages/pixelsmart-wordpress.zip` — Upload in **WP Admin → Plugins → Add New → Upload Plugin**.

---

## 3. Publish npm SDK & Engine

Update the `@pixelsmart` scope to an npm org/scope you own and pin `"@pixelsmart/shared-types": "^0.1.0"` before running:

```bash
npm publish -w @pixelsmart/shared-types --access public
npm publish -w @pixelsmart/sdk --access public
npm publish -w @pixelsmart/image-engine --access public
```
