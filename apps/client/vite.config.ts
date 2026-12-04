// apps/client/vite.config.ts
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  
  return {
    base: '/',  
    define: {
      'process.env.VITE_API_URL': JSON.stringify(env.VITE_API_URL),
      'process.env.VITE_ENV': JSON.stringify(env.VITE_ENV),
    },
    build: {
      outDir: 'dist',
      sourcemap: true,
      assetsDir: 'assets',
      copyPublicDir: true
    },
    publicDir: 'public',
    plugins: [react()],
    server: {
      port: 3000,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
  };
});