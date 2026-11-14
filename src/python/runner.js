// 메인 스레드에서 파이썬 워커를 관리합니다.
import { RUN_TIMEOUT_MS } from '../config.js'

/**
 * @param {{ onStatus: (state: 'loading' | 'ready' | 'error', detail?: string) => void }} options
 */
export function createRunner({ onStatus }) {
  let worker = null
  let ready = null
  let current = null
  let seq = 0

  function spawn() {
    onStatus('loading')
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
    ready = new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') {
          onStatus('ready', data.version)
          resolve()
        } else if (data.type === 'load-error') {
          onStatus('error', data.message)
          reject(new Error(data.message))
        } else {
          handle(data)
        }
      }
      worker.onerror = (event) => {
        const message = event.message || '파이썬 실행 환경을 불러오지 못했습니다.'
        onStatus('error', message)
        reject(new Error(message))
      }
    })
    ready.catch(() => {})
  }

  function handle(data) {
    if (!current || data.id !== current.id) return
    if (data.type === 'output') current.onOutput(data.kind, data.text)
    else if (data.type === 'done') finish(data.result)
  }

  function finish(result) {
    if (!current) return
    clearTimeout(current.timer)
    const { resolve } = current
    current = null
    resolve(result)
  }

  function restart() {
    worker?.terminate()
    spawn()
  }

  /**
   * @param {string} code
   * @param {{ stdin?: string, silentInput?: boolean, onOutput?: Function }} options
   */
  async function run(code, { stdin = '', silentInput = false, onOutput = () => {} } = {}) {
    if (current) throw new Error('이미 실행 중입니다.')
    await ready
    return new Promise((resolve) => {
      const id = ++seq
      current = {
        id,
        resolve,
        onOutput,
        timer: setTimeout(() => {
          finish({ ok: false, timeout: true, errorType: 'Timeout', elapsed: RUN_TIMEOUT_MS })
          restart()
        }, RUN_TIMEOUT_MS),
      }
      worker.postMessage({ type: 'run', id, code, stdin, silentInput })
    })
  }

  function stop() {
    if (!current) return
    finish({ ok: false, stopped: true, errorType: 'Stopped', elapsed: 0 })
    restart()
  }

  spawn()
  return { run, stop, isRunning: () => current !== null }
}
