import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
export default defineConfig({
  root: 'src/client',
  plugins: [vue()],
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 4096,
    rollupOptions: {
      onwarn(warning, warn) {
        // Zod uses this token as prose in two comments rather than an optimizer hint.
        if (
          warning.code === 'INVALID_ANNOTATION' &&
          warning.id?.includes('/node_modules/zod/v4/core/')
        )
          return;
        warn(warning);
      },
    },
  },
  server: { host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:4321' } },
});
