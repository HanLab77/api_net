import { defineConfig, loadEnv } from 'vite'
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

// 빌드할 때 필요한 환경 변수가 비어 있으면 빌드 로그에 경고를 남깁니다.
// VITE_ 값은 빌드 시점에 코드에 들어가므로, Netlify에서는 사이트 설정의 Environment variables에
// 값을 등록한 뒤 다시 배포해야 합니다. (.env.local은 GitHub에 올라가지 않음)
const REQUIRED_ENV = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
  'VITE_OPENAI_API_KEY',
]

function checkEnv(mode) {
  return {
    name: 'check-env',
    apply: 'build',
    buildStart() {
      const env = loadEnv(mode, process.cwd(), 'VITE_')
      const missing = REQUIRED_ENV.filter((key) => !env[key]?.trim())
      if (missing.length) {
        this.warn(
          `환경 변수가 비어 있어요: ${missing.join(', ')}
` +
            '  → Netlify: Site configuration → Environment variables에 등록한 뒤 다시 배포하세요.',
        )
      }
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [pyodideRuntime(), checkEnv(mode)],
  optimizeDeps: { exclude: ['pyodide'] },
  worker: { format: 'es' },
  build: {
    // 두 페이지를 함께 빌드: 메인(학생) / 교사 모니터링
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        teacher: fileURLToPath(new URL('./teacherMonitor.html', import.meta.url)),
      },
    },
    // Pyodide·Firebase·CodeMirror가 커서 기본 경고 기준(500kB)을 넘지만 정상입니다.
    chunkSizeWarningLimit: 800,
  },
}))
