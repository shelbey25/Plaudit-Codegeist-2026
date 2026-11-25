import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Production build, deployed with the Forge app.
export default defineConfig({
  // Forge serves Custom UI from a nested path, so asset URLs must be relative.
  base: './',
  plugins: [react()],
  define: { __PLAUDIT_PREVIEW__: 'false' },
  build: { outDir: 'build', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/testSetup.ts'],
    server: { deps: { inline: [/@atlaskit/] } },
    css: false,
  },
});
