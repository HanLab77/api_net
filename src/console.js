// 실행 결과 콘솔: 출력을 프레임 단위로 모아서 그려 많은 출력에도 화면이 멈추지 않게 합니다.
const MAX_CHARS = 60_000

export function createConsole(el) {
  let pre = null
  let queue = []
  let frame = 0
  let size = 0
  let truncated = false

  function scrollToEnd() {
    el.scrollTop = el.scrollHeight
  }

  function flush() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    if (!queue.length) return
    if (!pre) {
      pre = document.createElement('pre')
      pre.className = 'console-output'
      el.append(pre)
    }
    for (const [kind, text] of queue) {
      if (truncated) break
      let chunk = text
      if (size + chunk.length > MAX_CHARS) {
        chunk = chunk.slice(0, MAX_CHARS - size)
        truncated = true
      }
      size += chunk.length
      const last = pre.lastElementChild
      if (last && last.dataset.kind === kind) {
        last.firstChild.appendData(chunk)
      } else {
        const span = document.createElement('span')
        span.dataset.kind = kind
        span.className = `out-${kind}`
        span.append(document.createTextNode(chunk))
        pre.append(span)
      }
      if (truncated) {
        const note = document.createElement('span')
        note.className = 'out-note'
        note.textContent = '\n… 출력이 너무 길어 이후 내용은 생략했어요.'
        pre.append(note)
      }
    }
    queue = []
    scrollToEnd()
  }

  return {
    /** @param {'stdout' | 'stderr' | 'stdin'} kind */
    write(kind, text) {
      queue.push([kind, text])
      if (!frame) frame = requestAnimationFrame(flush)
    },
    /** 출력 아래에 안내·오류 블록을 붙입니다. 이후 출력은 새 블록에 이어집니다. */
    append(node) {
      flush()
      pre = null
      el.append(node)
      // 결과 카드가 결과창보다 길면 카드의 시작 부분(제목)이 보이도록 스크롤
      if (node.offsetHeight > el.clientHeight) el.scrollTop = node.offsetTop - 12
      else scrollToEnd()
    },
    hasOutput: () => size > 0 || queue.length > 0,
    flush,
    clear() {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      queue = []
      pre = null
      size = 0
      truncated = false
      el.replaceChildren()
    },
  }
}
