import { defineConfig, loadEnv, transformWithOxc } from 'vite'
import react from '@vitejs/plugin-react'
import { existsSync } from 'node:fs'
import { version } from './version.mjs'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['REACT_APP_GIPHY_API_KEY', 'VITE_ENABLE_GIPHY'])
  return {
    plugins: [
      {
        name: 'chat-jsx',
        enforce: 'pre',
        transform(code, id) {
          if (/\/src\/.*\.js$/.test(id) && !id.includes('/node_modules/')) {
            return transformWithOxc(code, id + 'x', { jsx: { runtime: 'automatic' } })
          }
        }
      },
      react()
    ],
    define: {
      'import.meta.env.APP_VERSION': JSON.stringify(version()),
      'import.meta.env.FCM_CONFIGURED': JSON.stringify(existsSync('android/app/google-services.json')),
      global: 'globalThis',
      'import.meta.env.GIPHY_API_KEY': JSON.stringify(env.VITE_ENABLE_GIPHY === 'true' ? env.REACT_APP_GIPHY_API_KEY || '' : '')
    },
    optimizeDeps: { rolldownOptions: { moduleTypes: { '.js': 'jsx' } } },
    resolve: { alias: { buffer: 'buffer/', events: 'events/' } },
    server: { host: '127.0.0.1', port: 3000, strictPort: true },
    build: { outDir: 'build', sourcemap: false },
    test: { environment: 'jsdom', globals: true, setupFiles: ['./src/setupTests.js'] }
  }
})
