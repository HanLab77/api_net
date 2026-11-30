// 교사 대시보드 · 선생님 호출 알림
// - 새 호출이 들어오면 알림음 + 앱 안 알림 + (다른 창을 보고 있으면) 데스크톱 알림
// - 호출 중인 학생 수를 브라우저 탭 제목에 표시: "(2) 교사 대시보드 · Python Lab"
import { load, save } from './storage.js'

const BASE_TITLE = document.title

/**
 * @param {{ onNewCall: (students: object[]) => void }} options
 */
export function createCallAlerts({ onNewCall }) {
  let known = null // 이미 알고 있는 호출 (uid:호출시각)
  let enabled = load('adminCallAlerts', true)
  let audio = null

  function beep() {
    try {
      audio ??= new (window.AudioContext || window.webkitAudioContext)()
      const t = audio.currentTime
      // 두 번 울리는 짧은 알림음
      ;[0, 0.18].forEach((offset, i) => {
        const osc = audio.createOscillator()
        const gain = audio.createGain()
        osc.type = 'sine'
        osc.frequency.value = i ? 988 : 784
        gain.gain.setValueAtTime(0.0001, t + offset)
        gain.gain.exponentialRampToValueAtTime(0.25, t + offset + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, t + offset + 0.16)
        osc.connect(gain).connect(audio.destination)
        osc.start(t + offset)
        osc.stop(t + offset + 0.18)
      })
    } catch {
      /* 소리를 낼 수 없는 환경 */
    }
  }

  function notifyDesktop(list) {
    if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return
    const first = list[0]
    const body = list.length > 1 ? `${first.name} 외 ${list.length - 1}명이 도움을 요청했어요.` : `${first.name} 학생이 도움을 요청했어요.`
    try {
      const n = new Notification('선생님 호출 · Python Lab', { body, tag: 'pylab-call', renotify: true })
      n.onclick = () => {
        window.focus()
        n.close()
      }
    } catch {
      /* 무시 */
    }
  }

  /** 학생 목록이 바뀔 때마다 호출 */
  function update(students) {
    const calls = students.filter((s) => s.teacherCall)
    document.title = calls.length ? `(${calls.length}) ${BASE_TITLE}` : BASE_TITLE
    const keys = new Set(calls.map((s) => `${s.uid}:${s.teacherCall.at ?? ''}`))
    if (known === null) {
      known = keys // 처음 불러올 때는 알리지 않음
      return
    }
    const fresh = calls.filter((s) => !known.has(`${s.uid}:${s.teacherCall.at ?? ''}`))
    known = keys
    if (!fresh.length) return
    onNewCall(fresh)
    if (!enabled) return
    beep()
    notifyDesktop(fresh)
  }

  async function setEnabled(value) {
    enabled = value
    save('adminCallAlerts', value)
    if (value) {
      beep() // 알림음 미리 듣기 (브라우저 소리 권한도 함께 열림)
      if ('Notification' in window && Notification.permission === 'default') {
        try {
          await Notification.requestPermission()
        } catch {
          /* 무시 */
        }
      }
    }
  }

  return { update, setEnabled, isEnabled: () => enabled }
}
