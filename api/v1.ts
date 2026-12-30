import type { IncomingMessage, ServerResponse } from 'node:http';

type ExpressApp = (req: IncomingMessage, res: ServerResponse) => unknown;

let appPromise: Promise<ExpressApp> | null = null;

async function getApp(): Promise<ExpressApp> {
  if (!appPromise) {
    appPromise = (async () => {
      const [{ createApp }, { LocalStore }, { SupabaseStore }] = await Promise.all([
        import('../apps/api/dist/app.js'),
        import('../apps/api/dist/store.js'),
        import('../apps/api/dist/supabaseStore.js'),
      ]);

      const supabaseUrl = process.env.SUPABASE_URL?.trim();
      const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY?.trim();

      const store =
        supabaseUrl && supabaseSecretKey
          ? new SupabaseStore(supabaseUrl, supabaseSecretKey)
          : new LocalStore('/tmp/.pixelsmart-storage');

      await store.init();
      return createApp(store) as unknown as ExpressApp;
    })();
  }
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const rawUrl = req.url || '/';
  const parsed = new URL(rawUrl, 'http://localhost');
  const psPath = parsed.searchParams.get('__ps_path');
  if (psPath) {
    parsed.searchParams.delete('__ps_path');
    const rest = parsed.searchParams.toString();
    req.url = `${psPath}${rest ? `?${rest}` : ''}`;
  }

  const app = await getApp();
  return app(req, res);
}
