// 파이썬 실행 전용 Web Worker
// 학생 코드가 오래 걸려도 화면이 멈추지 않고, '중지' 시 워커를 통째로 종료할 수 있습니다.
import { loadPyodide } from 'pyodide'
import { createEngine } from './engine.js'

const INDEX_URL = new URL(`${import.meta.env.BASE_URL}pyodide/`, self.location.origin).href

let currentId = null

const enginePromise = loadPyodide({ indexURL: INDEX_URL }).then((py) =>
  createEngine(py, (kind, text) => {
    if (currentId !== null) postMessage({ type: 'output', id: currentId, kind, text })
  }),
)

enginePromise.then(
  (engine) => postMessage({ type: 'ready', version: engine.version }),
  (err) => postMessage({ type: 'load-error', message: String(err?.message ?? err) }),
)

self.onmessage = async ({ data }) => {
  if (data?.type !== 'run') return
  const engine = await enginePromise
  currentId = data.id
  const result = await engine.run(data.code, { stdin: data.stdin, silentInput: data.silentInput })
  currentId = null
  postMessage({ type: 'done', id: data.id, result })
}
