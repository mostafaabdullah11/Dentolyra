import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Ports are fixed for the demo (web 5273 → API 5080). The E2E suite runs an isolated stack on other ports.
const webPort = Number(process.env.WEB_PORT ?? 5273);
const apiUrl = process.env.API_URL ?? 'http://localhost:5080';

export default defineConfig({
  plugins: [react()],
  server: {
    port: webPort,
    strictPort: true, // never fall back onto another project's port (e.g. 5173)
    proxy: { '/api': apiUrl },
  },
  // Production preview (used by the demo launcher and the E2E suite) proxies the API the same way.
  preview: {
    port: webPort,
    strictPort: true,
    proxy: { '/api': apiUrl },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
