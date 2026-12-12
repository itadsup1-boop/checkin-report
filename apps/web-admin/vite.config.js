import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import process from 'node:process'

function releaseMetadata() {
  const build = Date.now()
  const kind = process.env.KPI_UPDATE || 'feature'
  if (!['patch', 'feature', 'required'].includes(kind)) throw new Error('Invalid KPI_UPDATE')
  const version = new Date(build + 7 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
  const notes = process.env.KPI_NOTES?.trim() || 'Đã có phiên bản ADSUP Agency mới.'
  return {
    name: 'kpi-release',
    apply: 'build',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'kpi-build', content: String(build) }, injectTo: 'head' }]
    },
    generateBundle() {
      this.emitFile({
        type: 'asset', fileName: 'version.json',
        source: JSON.stringify({ build, version, kind, notes }),
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    releaseMetadata(),
  ],
  server: {
    allowedHosts: ['manager.adsup.vn'],
  },
})
