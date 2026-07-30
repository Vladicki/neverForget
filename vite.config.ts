import { defineConfig } from 'vite'
import { resolve } from 'path'

export default defineConfig({
  server: {
    port: 5173,
    proxy: { '/v1': { target: 'http://localhost:8787', changeOrigin: true } },
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        collections: resolve(__dirname, 'collections.html'),
        connectors: resolve(__dirname, 'connectors.html'),
        item: resolve(__dirname, 'item.html'),
        workspace: resolve(__dirname, 'workspace.html'),
      },
    },
  },
})
