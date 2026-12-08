import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { readFileSync, readdirSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

/** What the PDF viewer loads only when a document needs it (image decoders, fonts, character maps), served from our own address under /app/pdf/. */
const pdfFiles = {
  name: 'pdf-files', apply: 'build' as const,
  generateBundle(this: { emitFile: (f: { type: 'asset'; fileName: string; source: Uint8Array }) => unknown }) {
    const root = new URL('./node_modules/pdfjs-dist/', import.meta.url)
    for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
      for (const f of readdirSync(new URL(`${dir}/`, root))) {
        if (dir !== 'wasm' || /_nowasm_fallback\.js$|^LICENSE/.test(f)) this.emitFile({ type: 'asset', fileName: `pdf/${dir}/${f}`, source: readFileSync(new URL(`${dir}/${f}`, root)) })
      }
    }
  },
}

// The built app is served by FastAPI at /app, so every asset URL is under /app/.
export default defineConfig({
  base: '/app/',
  plugins: [react(), tailwindcss(), pdfFiles],
  server: { proxy: { '/api': 'http://localhost:8200' } },
  test: { environment: 'jsdom', globals: true, setupFiles: ['./src/test/setup.ts'], css: false },
})
