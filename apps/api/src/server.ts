import path from 'node:path';
import { createApp } from './app.js';
import { ImageStore, LocalStore } from './store.js';
import { SupabaseStore } from './supabaseStore.js';

const PORT = Number(process.env.PORT ?? 4100);
const STORAGE_DIR =
  process.env.PIXELSMART_STORAGE_DIR ??
  path.resolve(process.cwd(), '.pixelsmart-storage');

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY?.trim();

  let store: ImageStore;
  if (supabaseUrl && supabaseSecretKey) {
    store = new SupabaseStore(supabaseUrl, supabaseSecretKey);
    await store.init();
    console.log(`Connected to Supabase Postgres + Storage (${supabaseUrl})`);
  } else {
    store = new LocalStore(STORAGE_DIR);
    await store.init();
    console.log(`Using local disk storage: ${STORAGE_DIR}`);
  }

  const app = createApp(store);
  app.listen(PORT, () => {
    console.log(`PixelSmart API & CDN listening on http://localhost:${PORT}`);
  });
}

main().catch((err) => {
  console.error('Failed to start PixelSmart API:', err);
  process.exit(1);
});
