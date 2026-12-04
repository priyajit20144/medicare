import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

function createApiProxyConfig(target: string) {
  return {
    target,
    changeOrigin: true,
    configure: (proxy: any) => {
      proxy.on('error', (_err: any, _req: any, res: any) => {
        if (res && typeof res.writeHead === 'function' && !res.headersSent) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: false,
              message: 'Backend service is starting up, please retry shortly.',
            })
          );
        }
      });
    },
  };
}

export default defineConfig({
  envDir: path.resolve(__dirname, '..'),
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (
              id.includes('/node_modules/react/') ||
              id.includes('/node_modules/react-dom/') ||
              id.includes('/node_modules/react-router') ||
              id.includes('/node_modules/scheduler/')
            ) {
              return 'vendor-react';
            }
            if (id.includes('/node_modules/lucide-react/')) {
              return 'vendor-icons';
            }
            if (id.includes('/node_modules/framer-motion/')) {
              return 'vendor-motion';
            }
            if (
              id.includes('@rozoai') ||
              id.includes('wagmi') ||
              id.includes('viem') ||
              id.includes('@creit.tech') ||
              id.includes('@stellar') ||
              id.includes('@solana') ||
              id.includes('@reown') ||
              id.includes('@walletconnect')
            ) {
              return 'vendor-web3';
            }
            if (id.includes('@tanstack') || id.includes('zustand') || id.includes('zod')) {
              return 'vendor-state';
            }
          }
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': createApiProxyConfig('http://localhost:5000'),
      '/uploads': createApiProxyConfig('http://localhost:5000'),
    },
  },
});
