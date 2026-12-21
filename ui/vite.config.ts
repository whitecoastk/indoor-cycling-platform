import { defineConfig } from 'vite';

// En desarrollo, /bridge se redirige al servidor .NET (`icp ui`, puerto 5199).
export default defineConfig({
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0 },
  server: { proxy: { '/bridge': { target: 'ws://localhost:5199', ws: true } } },
});