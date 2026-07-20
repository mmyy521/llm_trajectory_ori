import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // Browser requests stay same-origin; Vite forwards them to the
      // OpenAI-compatible upstream, avoiding providers without CORS headers.
      '/llm-api': {
        target: 'https://www.juaiapi.com',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/llm-api/, ''),
      },
      '/yolo-api': {
        target: 'http://127.0.0.1:8001',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/yolo-api/, ''),
      },
    },
  },
  build: {
    target: 'esnext',
  },
})
