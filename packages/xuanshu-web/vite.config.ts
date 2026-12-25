import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:4318'
const CHUNK_BUDGET_BYTES = 500_000

function chunkBudgetPlugin(): Plugin {
  return {
    name: 'xuanshu-chunk-budget',
    apply: 'build',
    generateBundle(_options, bundle) {
      const jsChunks = Object.values(bundle).filter((item) => item.type === 'chunk')
      if (jsChunks.length <= 1) {
        this.error('Expected route-level lazy chunks, but emitted <= 1 JS chunk.')
      }
      const encoder = new TextEncoder()
      const oversized = jsChunks
        .map((chunk) => ({ fileName: chunk.fileName, bytes: encoder.encode(chunk.code).byteLength }))
        .filter((entry) => entry.bytes > CHUNK_BUDGET_BYTES)
      if (oversized.length > 0) {
        const detail = oversized.map((e) => `${e.fileName} (${(e.bytes / 1000).toFixed(1)} kB)`).join(', ')
        this.error(`Chunk size budget exceeded (> 500 kB): ${detail}`)
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), chunkBudgetPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
            return 'react-vendor'
          }
          if (/[\\/]node_modules[\\/]lucide-react[\\/]/.test(id)) {
            return 'icons'
          }
          if (
            /[\\/]node_modules[\\/](react-markdown|remark-gfm|remark-|rehype-|unified|mdast-|micromark|hast-|unist-|vfile|decode-named-character-reference|character-entities|property-information|space-separated-tokens|comma-separated-tokens|zwitch|html-url-attributes|bail|is-plain-obj|trough|trim-lines|ccount|escape-string-regexp|longest-streak|markdown-table|devlop)/.test(id)
          ) {
            return 'markdown-vendor'
          }
        },
      },
    },
  },
})
