import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    exclude: ["onnxruntime-web"]
  },
  worker: {
    format: "es"
  },
  server: {
    host: true,
    proxy: {
      "/api": {
        target: "http://localhost:9080",
        changeOrigin: true,
        xfwd: true
      },
      "/oauth2": {
        target: "http://localhost:9080",
        changeOrigin: true,
        xfwd: true
      },
      "/login/oauth2": {
        target: "http://localhost:9080",
        changeOrigin: true,
        xfwd: true
      }
    }
  }
})
