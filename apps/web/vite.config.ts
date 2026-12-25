import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { interfaceTexts } from './i18n/plugin.mjs';

// Ports are fixed for the demo (web 5273 → API 5080). The E2E suite runs an isolated stack on other ports.
const webPort = Number(process.env.WEB_PORT ?? 5273);
const apiUrl = process.env.API_URL ?? 'http://localhost:5080';

export default defineConfig({
  plugins: [interfaceTexts(), react()],
  server: {
    port: webPort,
    strictPort: true, // never fall back onto another project's port (e.g. 5173)
    proxy: { '/api': apiUrl, '/dev': apiUrl }, // /dev = development mailbox (Development only)
  },
  // Production preview (used by the demo launcher and the E2E suite) proxies the API the same way.
  preview: {
    port: webPort,
    strictPort: true,
    proxy: { '/api': apiUrl, '/dev': apiUrl }, // /dev = development mailbox (Development only)
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    include: ['src/**/*.test.{ts,tsx}'],
    testTimeout: 15000, // long user-event flows (booking wizard, visit) under full-suite load
    // jsdom suites are CPU-bound; one worker per logical CPU starves each other (and anything else
    // running on the machine) and turns slow user-event flows into timeouts. Half the CPUs is faster overall.
    maxWorkers: '50%',
  },
});
