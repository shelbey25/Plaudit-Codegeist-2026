import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { previewBackend } from './server.ts';

// LOCAL PREVIEW ONLY. Runs the real resolvers against synthetic data, with an
// in-memory store in place of Forge. `npm run build` does not use this file.
const root = path.resolve(import.meta.dirname, '..');
export default defineConfig({
  root,
  plugins: [react(), previewBackend()],
  define: { __PLAUDIT_PREVIEW__: 'true' },
  resolve: { alias: { '@forge/bridge': path.resolve(root, 'dev/bridge.ts') } },
  server: { port: 5178, strictPort: true, host: '127.0.0.1', fs: { allow: [path.resolve(root, '../..')] } },
});
