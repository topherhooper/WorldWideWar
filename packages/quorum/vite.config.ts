import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    // 5174 so it can run beside play's dev server on 5173.
    port: 5174,
    proxy: { '/api': 'http://localhost:3001' },
  },
});
