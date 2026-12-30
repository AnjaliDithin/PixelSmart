-- PixelSmart Isolated Schema for Supabase ("Shared Backend" / Multi-App Safe)
-- Follows Supabase Postgres & RLS best practices.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE SCHEMA IF NOT EXISTS pixelsmart;

CREATE TABLE IF NOT EXISTS pixelsmart.websites (
  id TEXT PRIMARY KEY,
  owner_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('wordpress', 'shopify', 'nextjs', 'astro', 'laravel', 'figma', 'html')),
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  processing_mode TEXT NOT NULL DEFAULT 'cloud' CHECK (processing_mode IN ('local', 'cloud')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ps_websites_owner ON pixelsmart.websites (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pixelsmart.api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  allowed_domains TEXT[] NOT NULL DEFAULT '{}',
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ps_api_keys_owner ON pixelsmart.api_keys (owner_id);

CREATE TABLE IF NOT EXISTS pixelsmart.images (
  id TEXT PRIMARY KEY,
  owner_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  website_id TEXT REFERENCES pixelsmart.websites(id) ON DELETE SET NULL,
  storage_key TEXT NOT NULL,
  original_name TEXT NOT NULL,
  original_format TEXT NOT NULL,
  original_width INTEGER NOT NULL,
  original_height INTEGER NOT NULL,
  original_size_bytes BIGINT NOT NULL,
  has_alpha BOOLEAN NOT NULL DEFAULT FALSE,
  sha256 CHAR(64) NOT NULL,
  status TEXT NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded', 'optimized', 'failed')),
  processing_mode TEXT NOT NULL DEFAULT 'cloud' CHECK (processing_mode IN ('local', 'cloud')),
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ps_images_owner_created ON pixelsmart.images (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ps_images_sha256 ON pixelsmart.images (sha256);

CREATE TABLE IF NOT EXISTS pixelsmart.image_variants (
  id TEXT PRIMARY KEY,
  image_id TEXT NOT NULL REFERENCES pixelsmart.images(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  cache_key TEXT NOT NULL UNIQUE,
  format TEXT NOT NULL CHECK (format IN ('avif', 'webp', 'jpeg', 'png')),
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  dpr SMALLINT NOT NULL DEFAULT 1 CHECK (dpr IN (1, 2, 3)),
  quality SMALLINT NOT NULL,
  lossless BOOLEAN NOT NULL DEFAULT FALSE,
  size_bytes BIGINT NOT NULL,
  savings_percent NUMERIC(6, 2) NOT NULL DEFAULT 0,
  url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ps_variants_image_id ON pixelsmart.image_variants (image_id);

CREATE TABLE IF NOT EXISTS pixelsmart.optimization_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  image_id TEXT NOT NULL REFERENCES pixelsmart.images(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  params JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ps_jobs_image_id ON pixelsmart.optimization_jobs (image_id);

CREATE TABLE IF NOT EXISTS pixelsmart.usage_logs (
  id BIGSERIAL PRIMARY KEY,
  owner_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  billing_month DATE NOT NULL,
  transformations_count INTEGER NOT NULL DEFAULT 0,
  failed_jobs_count INTEGER NOT NULL DEFAULT 0,
  storage_bytes BIGINT NOT NULL DEFAULT 0,
  bandwidth_bytes BIGINT NOT NULL DEFAULT 0,
  UNIQUE (owner_id, billing_month)
);

CREATE TABLE IF NOT EXISTS pixelsmart.settings (
  owner_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  default_format TEXT NOT NULL DEFAULT 'auto',
  default_quality SMALLINT NOT NULL DEFAULT 80,
  preserve_exif BOOLEAN NOT NULL DEFAULT FALSE,
  generate_retina BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable Row Level Security on every PixelSmart table
ALTER TABLE pixelsmart.websites ENABLE ROW LEVEL SECURITY;
ALTER TABLE pixelsmart.api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE pixelsmart.images ENABLE ROW LEVEL SECURITY;
ALTER TABLE pixelsmart.image_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE pixelsmart.optimization_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pixelsmart.usage_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pixelsmart.settings ENABLE ROW LEVEL SECURITY;

-- Tenant-scoped policies for authenticated users
CREATE POLICY "websites_owner_select" ON pixelsmart.websites
  FOR SELECT TO authenticated USING ((select auth.uid()) = owner_id);
CREATE POLICY "websites_owner_insert" ON pixelsmart.websites
  FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = owner_id);
CREATE POLICY "websites_owner_update" ON pixelsmart.websites
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = owner_id)
  WITH CHECK ((select auth.uid()) = owner_id);
CREATE POLICY "websites_owner_delete" ON pixelsmart.websites
  FOR DELETE TO authenticated USING ((select auth.uid()) = owner_id);

CREATE POLICY "api_keys_owner_all" ON pixelsmart.api_keys
  FOR ALL TO authenticated
  USING ((select auth.uid()) = owner_id)
  WITH CHECK ((select auth.uid()) = owner_id);

CREATE POLICY "images_owner_select" ON pixelsmart.images
  FOR SELECT TO authenticated USING ((select auth.uid()) = owner_id);
CREATE POLICY "images_owner_insert" ON pixelsmart.images
  FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = owner_id);
CREATE POLICY "images_owner_update" ON pixelsmart.images
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = owner_id)
  WITH CHECK ((select auth.uid()) = owner_id);
CREATE POLICY "images_owner_delete" ON pixelsmart.images
  FOR DELETE TO authenticated USING ((select auth.uid()) = owner_id);

CREATE POLICY "variants_owner_select" ON pixelsmart.image_variants
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM pixelsmart.images i
    WHERE i.id = image_id AND i.owner_id = (select auth.uid())
  ));

CREATE POLICY "jobs_owner_select" ON pixelsmart.optimization_jobs
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM pixelsmart.images i
    WHERE i.id = image_id AND i.owner_id = (select auth.uid())
  ));

CREATE POLICY "usage_owner_select" ON pixelsmart.usage_logs
  FOR SELECT TO authenticated USING ((select auth.uid()) = owner_id);

CREATE POLICY "settings_owner_all" ON pixelsmart.settings
  FOR ALL TO authenticated
  USING ((select auth.uid()) = owner_id)
  WITH CHECK ((select auth.uid()) = owner_id);

-- Private Storage bucket for PixelSmart originals & cached variants
INSERT INTO storage.buckets (id, name, public)
VALUES ('pixelsmart-images', 'pixelsmart-images', false)
ON CONFLICT (id) DO NOTHING;
