// 학생 화면 · 주의 환기 이벤트 (뿅망치 · 기상 알람 · 집중 로켓)
// 선생님이 보낸 이벤트를 실시간으로 받아 화면 가운데에 재미있는 애니메이션과 소리로 보여 줍니다.
// '집중할게요!'를 누르면 확인 시각이 기록되어 선생님 화면에 표시됩니다.
import { ackNudge, watchNudges } from './cloud.js'

export const NUDGE_PRESETS = {
  hammer: { label: '뿅망치', shout: '뿅!', text: '잠깐! 수업에 다시 집중해 볼까요?' },
  alarm: { label: '기상 알람', shout: '따르릉!', text: '졸린 뇌를 깨울 시간이에요!' },
  rocket: { label: '집중 로켓', shout: '발사!', text: '집중 모드 발사! 다시 미션에 도전해 봐요!' },
}

const ART = {
  hammer: `
    <svg class="nudge-hammer" viewBox="0 0 200 200" aria-hidden="true">
      <rect x="92" y="70" width="18" height="120" rx="8" fill="#f5c26b" stroke="#b7791f" stroke-width="4" />
      <rect x="96" y="160" width="10" height="24" rx="4" fill="#e9a23b" />
      <rect x="28" y="22" width="146" height="64" rx="28" fill="#f43f5e" stroke="#9f1239" stroke-width="5" />
      <rect x="28" y="22" width="30" height="64" rx="15" fill="#fda4af" stroke="#9f1239" stroke-width="5" />
      <rect x="144" y="22" width="30" height="64" rx="15" fill="#fda4af" stroke="#9f1239" stroke-width="5" />
      <rect x="70" y="34" width="56" height="10" rx="5" fill="#fff" opacity="0.55" />
    </svg>`,
  alarm: `
    <svg class="nudge-alarm" viewBox="0 0 200 200" aria-hidden="true">
      <circle cx="58" cy="48" r="24" fill="#f59e0b" stroke="#92400e" stroke-width="5" />
      <circle cx="142" cy="48" r="24" fill="#f59e0b" stroke="#92400e" stroke-width="5" />
      <path d="M62 168 50 186M138 168 150 186" stroke="#92400e" stroke-width="8" stroke-linecap="round" />
      <circle cx="100" cy="110" r="66" fill="#fff" stroke="#6366f1" stroke-width="10" />
      <path d="M100 110V72M100 110l26 16" stroke="#1e293b" stroke-width="8" stroke-linecap="round" />
      <circle cx="100" cy="110" r="7" fill="#f43f5e" />
    </svg>`,
  rocket: `
    <svg class="nudge-rocket" viewBox="0 0 200 200" aria-hidden="true">
      <path d="M100 18c34 26 46 70 36 112H64C54 88 66 44 100 18Z" fill="#eef2ff" stroke="#4f46e5" stroke-width="6" />
      <circle cx="100" cy="78" r="16" fill="#06b6d4" stroke="#4f46e5" stroke-width="6" />
      <path d="M64 120 38 150l30-4M136 120l26 30-30-4" fill="#8b5cf6" stroke="#4f46e5" stroke-width="5" stroke-linejoin="round" />
      <path class="nudge-flame" d="M80 132c4 26 12 40 20 50 8-10 16-24 20-50Z" fill="#f59e0b" />
      <path class="nudge-flame" d="M90 132c2 16 6 26 10 32 4-6 8-16 10-32Z" fill="#fde68a" />
    </svg>`,
}

const BURST = `
  <svg class="nudge-burst" viewBox="0 0 200 200" aria-hidden="true">
    <path d="M100 8l16 50 50-22-26 46 52 18-52 18 26 46-50-22-16 50-16-50-50 22 26-46-52-18 52-18-26-46 50 22Z" fill="#fde047" stroke="#f59e0b" stroke-width="5" stroke-linejoin="round" />
  </svg>`

// ---------- 효과음 (Web Audio, 파일 불필요) ----------
let audio = null
function ctx() {
  audio ??= new (window.AudioContext || window.webkitAudioContext)()
  if (audio.state === 'suspended') audio.resume()
  return audio
}

function tone(type, from, to, start, dur, vol = 0.25) {
  const a = ctx()
  const t = a.currentTime + start
  const osc = a.createOscillator()
  const gain = a.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(from, t)
  osc.frequency.exponentialRampToValueAtTime(to, t + dur)
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(vol, t + 0.015)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(gain).connect(a.destination)
  osc.start(t)
  osc.stop(t + dur + 0.02)
}

function playSound(type) {
  try {
    if (type === 'hammer') {
      tone('square', 180, 60, 0.42, 0.12, 0.3) // 쿵
      tone('triangle', 900, 220, 0.46, 0.35, 0.28) // 보잉
      tone('sine', 1500, 1800, 0.6, 0.08, 0.15) // 뿅
    } else if (type === 'alarm') {
      for (let i = 0; i < 8; i++) tone('square', i % 2 ? 1320 : 1040, i % 2 ? 1320 : 1040, i * 0.09, 0.07, 0.12)
    } else {
      tone('sawtooth', 160, 1400, 0, 1.1, 0.12) // 슈웅
      tone('sine', 600, 1600, 0.9, 0.25, 0.15)
    }
  } catch {
    /* 소리를 낼 수 없는 환경 */
  }
}

// ---------- 화면 ----------
let overlay = null
const waiting = new Map() // 화면에 떠 있지만 아직 확인 안 한 이벤트 (id → 이벤트)

/** @param {{ preview?: boolean }} options preview: 교사 화면 미리보기 (확인 기록 안 함) */
function show(list, uid, { preview = false } = {}) {
  if (!preview) list.forEach((n) => waiting.set(n.id, n))
  const nudge = list[0] // 가장 최근 이벤트의 연출로 표시
  const preset = NUDGE_PRESETS[nudge.type] ?? NUDGE_PRESETS.hammer
  overlay?.remove()
  overlay = document.createElement('div')
  overlay.className = `nudge-overlay is-${nudge.type in ART ? nudge.type : 'hammer'}`
  overlay.setAttribute('role', 'alertdialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-labelledby', 'nudge-title')
  overlay.innerHTML = `
    <div class="nudge-stage">
      ${ART[nudge.type] ?? ART.hammer}
      ${BURST}
      <span class="nudge-shout">${preset.shout}</span>
      <span class="nudge-stars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
    </div>
    <div class="nudge-card">
      <p class="nudge-from"></p>
      <h2 class="nudge-title" id="nudge-title"></h2>
      <button type="button" class="btn btn-primary btn-lg nudge-ok">집중할게요!</button>
    </div>`
  overlay.querySelector('.nudge-from').textContent = `${nudge.fromName} 선생님의 ${preset.label}`
  overlay.querySelector('.nudge-title').textContent = nudge.text || preset.text
  document.body.append(overlay)
  playSound(nudge.type)

  // 뿅망치는 내려치는 순간 화면이 흔들림
  if (nudge.type === 'hammer') {
    setTimeout(() => {
      document.body.classList.add('nudge-shake')
      setTimeout(() => document.body.classList.remove('nudge-shake'), 500)
    }, 420)
  }

  const ok = overlay.querySelector('.nudge-ok')
  setTimeout(() => ok.focus(), 900)
  ok.addEventListener('click', () => {
    // 쌓여 있던 이벤트까지 모두 확인 처리
    if (!preview) {
      for (const id of waiting.keys()) ackNudge(uid, id).catch((err) => console.warn('이벤트 확인 기록 실패', err))
      waiting.clear()
    }
    overlay.classList.add('is-leaving')
    setTimeout(() => {
      overlay?.remove()
      overlay = null
    }, 250)
  })
}

/** 교사 화면에서 학생이 보게 될 연출을 미리 보기 */
export function previewNudge({ type, text, fromName }) {
  show([{ id: 'preview', type, text, fromName, at: Date.now() }], null, { preview: true })
}

/** @param {string} uid 로그인한 학생 UID */
export function startNudges(uid) {
  const handled = new Set()
  watchNudges(uid, (list) => {
    const pending = list.filter((n) => !n.ackAt && !handled.has(n.id))
    if (!pending.length) return
    pending.forEach((n) => handled.add(n.id))
    show(pending, uid)
  })
}
