import { defineConfig } from 'vite'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'

// Pyodide(브라우저용 파이썬) 런타임 파일을 CDN 없이 직접 제공합니다.
// - 개발 서버: /pyodide/* 요청을 node_modules/pyodide 파일로 응답
// - 빌드: dist/pyodide/ 로 복사
const PYODIDE_DIR = new URL('./node_modules/pyodide/', import.meta.url)
const PYODIDE_FILES = ['pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']
const MIME = {
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.zip': 'application/zip',
  '.json': 'application/json',
}

function pyodideRuntime() {
  return {
    name: 'pyodide-runtime',
    configureServer(server) {
      server.middlewares.use('/pyodide', (req, res, next) => {
        const file = decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '')
        if (!PYODIDE_FILES.includes(file)) return next()
        res.setHeader('Content-Type', MIME[extname(file)])
        createReadStream(fileURLToPath(new URL(file, PYODIDE_DIR))).pipe(res)
      })
    },
    async generateBundle() {
      for (const file of PYODIDE_FILES) {
        this.emitFile({
          type: 'asset',
          fileName: `pyodide/${file}`,
          source: await readFile(new URL(file, PYODIDE_DIR)),
        })
      }
    },
  }
}

export default defineConfig({
  plugins: [pyodideRuntime()],
  optimizeDeps: { exclude: ['pyodide'] },
  worker: { format: 'es' },
})
