import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5273,
    strictPort: true, // avoid colliding with other local clinic projects on Vite's default 5173
    // The ASP.NET Core API runs on :5080 in development (see src/Clinic.Api/Properties/launchSettings.json).
    proxy: { '/api': 'http://localhost:5080' },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
