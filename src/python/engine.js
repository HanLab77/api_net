// Pyodide 인스턴스에서 학생 코드를 실행하는 핵심 로직 (워커에서 사용)

const HELPERS = `
import builtins, sys
_pylab_original_input = builtins.input

def _pylab_silent_input(prompt=''):
    line = sys.stdin.readline()
    if not line:
        raise EOFError('EOF when reading a line')
    return line[:-1] if line.endswith('\\n') else line

def _pylab_set_input_mode(silent):
    builtins.input = _pylab_silent_input if silent else _pylab_original_input
`

const FLUSH = 'import sys\nsys.stdout.flush()\nsys.stderr.flush()'

/**
 * @param {object} py loadPyodide()로 만든 인스턴스
 * @param {(kind: 'stdout' | 'stderr' | 'stdin', text: string) => void} emit
 */
export function createEngine(py, emit) {
  const encoder = new TextEncoder()
  const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() }
  let stdinBytes = new Uint8Array(0)
  let stdinPos = 0
  let echoStdin = true

  const writer = (kind) => ({
    isatty: true, // 줄 단위로 바로 출력되도록 터미널처럼 동작
    write(buffer) {
      const text = decoders[kind].decode(buffer, { stream: true })
      if (text) emit(kind, text)
      return buffer.length
    },
  })

  py.setStdout(writer('stdout'))
  py.setStderr(writer('stderr'))
  // 입력값을 한 번에 한 줄씩 넘겨서 input() 한 번이 한 줄을 읽도록 합니다.
  py.setStdin({
    read(buffer) {
      if (stdinPos >= stdinBytes.length) return 0 // EOF
      const newline = stdinBytes.indexOf(10, stdinPos)
      const lineEnd = newline === -1 ? stdinBytes.length : newline + 1
      const end = Math.min(lineEnd, stdinPos + buffer.length)
      const chunk = stdinBytes.subarray(stdinPos, end)
      buffer.set(chunk)
      stdinPos = end
      if (echoStdin) emit('stdin', new TextDecoder().decode(chunk))
      return chunk.length
    },
  })

  py.runPython(HELPERS)
  const setInputMode = py.globals.get('_pylab_set_input_mode')
  const dictType = py.globals.get('dict')

  /**
   * @param {string} code
   * @param {{ stdin?: string, silentInput?: boolean }} options
   *   silentInput: 채점용. input()의 안내 문구와 입력값을 출력하지 않음
   */
  async function run(code, { stdin = '', silentInput = false } = {}) {
    let text = stdin.replace(/\r\n?/g, '\n')
    if (text && !text.endsWith('\n')) text += '\n'
    stdinBytes = encoder.encode(text)
    stdinPos = 0
    echoStdin = !silentInput
    setInputMode(silentInput)

    const ns = dictType()
    ns.set('__name__', '__main__')
    const started = performance.now()
    let result
    try {
      await py.runPythonAsync(code, { globals: ns, filename: 'main.py' })
      result = { ok: true }
    } catch (err) {
      result = { ok: false, ...describeError(err) }
    } finally {
      try {
        py.runPython(FLUSH)
      } catch {
        /* 출력 비우기 실패는 무시 */
      }
      for (const kind of ['stdout', 'stderr']) {
        const rest = decoders[kind].decode()
        if (rest) emit(kind, rest)
      }
      ns.destroy()
    }
    return { ...result, elapsed: performance.now() - started }
  }

  return { run, version: py.version }
}

function describeError(err) {
  const errorType = err?.type ?? err?.name ?? 'Error'
  const traceback = cleanTraceback(String(err?.message ?? err))
  const lines = [...traceback.matchAll(/File "main\.py", line (\d+)/g)]
  const line = lines.length ? Number(lines.at(-1)[1]) : null
  return { errorType, traceback, line }
}

// Pyodide 내부 프레임을 지우고 학생 코드(main.py)부터 보여 줍니다.
function cleanTraceback(message) {
  const all = message.trimEnd().split('\n')
  const first = all.findIndex((l) => l.includes('File "main.py"'))
  if (first === -1) return all.filter((l) => !/File "\/lib\//.test(l)).join('\n')
  return ['Traceback (most recent call last):', ...all.slice(first)].join('\n')
}
