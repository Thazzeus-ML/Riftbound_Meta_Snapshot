import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In dev, /api is proxied to the FastAPI server (default port 8000).
// VITE_STATIC=1 builds the GitHub Pages version: no API server, analytics run in the
// browser over public/data/snapshot.json, and relative asset paths work under /<repo>/.
const isStatic = process.env.VITE_STATIC === '1'

export default defineConfig({
  base: isStatic ? './' : '/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': process.env.VITE_API_URL ?? 'http://127.0.0.1:8000' },
  },
  build: { chunkSizeWarningLimit: 1500 },
})
