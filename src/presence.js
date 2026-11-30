// 학생 화면 · 접속 상태 기록 (교사 대시보드 '순찰'에서 사용)
// - active: 수업 화면을 보며 입력 중
// - idle:   화면은 켜져 있지만 3분 이상 입력 없음
// - away:   다른 탭·창으로 이동 (화면 이탈)
// 1분마다 신호(beatAt)를 보내고, 상태가 바뀌면 바로 기록합니다.
import { writePresence } from './cloud.js'

const IDLE_MS = 3 * 60000
const BEAT_MS = 60000

const dateKey = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** @param {string} uid 로그인한 학생 UID */
export function startPresence(uid) {
  const storeKey = `pylab:presence:${uid}`
  let saved = {}
  try {
    saved = JSON.parse(localStorage.getItem(storeKey)) ?? {}
  } catch {
    /* 무시 */
  }
  const today = dateKey()
  const p = {
    state: 'active',
    since: Date.now(),
    beatAt: Date.now(),
    date: today,
    awayCount: saved.date === today ? (saved.awayCount ?? 0) : 0,
    awayMs: saved.date === today ? (saved.awayMs ?? 0) : 0,
  }
  let lastInput = Date.now()
  let awayFrom = null // 이탈 시작(또는 마지막 누적) 시각

  function rollDay() {
    const d = dateKey()
    if (p.date === d) return
    p.date = d
    p.awayCount = 0
    p.awayMs = 0
  }

  function accumulateAway(now) {
    if (awayFrom) {
      p.awayMs += now - awayFrom
      awayFrom = now
    }
  }

  function send() {
    const now = Date.now()
    rollDay()
    accumulateAway(now)
    p.beatAt = now
    try {
      localStorage.setItem(storeKey, JSON.stringify({ date: p.date, awayCount: p.awayCount, awayMs: p.awayMs }))
    } catch {
      /* 무시 */
    }
    writePresence(uid, { ...p }).catch((err) => console.warn('접속 상태 기록 실패', err))
  }

  function currentState() {
    if (document.hidden || !document.hasFocus()) return 'away'
    return Date.now() - lastInput > IDLE_MS ? 'idle' : 'active'
  }

  function update() {
    const next = currentState()
    if (next === p.state) return
    const now = Date.now()
    rollDay()
    if (p.state === 'away') {
      accumulateAway(now)
      awayFrom = null
    }
    if (next === 'away') {
      p.awayCount += 1
      awayFrom = now
    }
    p.state = next
    p.since = now
    send()
  }

  // 입력이 있으면 '학습 중'
  let lastMove = 0
  const onInput = (event) => {
    if (event.type === 'mousemove') {
      const now = Date.now()
      if (now - lastMove < 2000) return
      lastMove = now
    }
    lastInput = Date.now()
    if (p.state !== 'active') update()
  }
  ;['keydown', 'pointerdown', 'wheel', 'touchstart', 'mousemove'].forEach((type) =>
    window.addEventListener(type, onInput, { passive: true, capture: true }),
  )
  document.addEventListener('visibilitychange', update)
  window.addEventListener('focus', update)
  window.addEventListener('blur', () => setTimeout(update, 0))
  window.addEventListener('pagehide', () => {
    p.state = 'offline'
    send()
  })

  setInterval(() => {
    update()
    send()
  }, BEAT_MS)

  p.state = currentState()
  if (p.state === 'away') awayFrom = Date.now()
  send()
}
