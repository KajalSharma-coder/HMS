import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const testMode = mode === 'phase8b'
  const requiredApiBase = 'http://127.0.0.1:5100/api/v1'
  if (testMode && env.VITE_API_URL !== requiredApiBase) {
    throw new Error('Phase 8B mode requires VITE_API_URL=http://127.0.0.1:5100/api/v1')
  }
  const proxyTarget = env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:5050'
  return {
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/src/i18n/')) return 'i18n'
          if (id.includes('node_modules/recharts')) return 'vendor-charts'
          if (id.includes('node_modules/d3-')) return 'vendor-d3'
          if (id.includes('node_modules/lucide-react')) return 'vendor-icons'
          if (id.includes('node_modules/react-router')) return 'vendor-router'
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) return 'vendor-react'
          if (id.includes('node_modules/')) return 'vendor-misc'
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: testMode ? 5173 : 3000,
    allowedHosts: true,
    strictPort: testMode,
    proxy: testMode ? undefined : {
      '/api': {
        target: proxyTarget,
        changeOrigin: true,
      }
    }
  }
  }
})
