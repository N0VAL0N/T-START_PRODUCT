import process from 'node:process'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// В dev весь /api проксируется на бэкенд (server/index.mjs, порт 8787).
// Бэкенд держит токены и проксирует T-Invest + Yandex AI (нет CORS, управляемый TLS).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiPort = Number(process.env.PORT || process.env.TSTART_PORT || env.PORT || env.TSTART_PORT || 8787)

  return {
    plugins: [
      react(),
      tailwindcss(),
    ],
    server: {
      proxy: {
        '/api': {
          // Тот же приоритет, что и у server/config.mjs: процесс → .env → 8787.
          target: `http://localhost:${apiPort}`,
          changeOrigin: true,
        },
      },
    },
  }
})