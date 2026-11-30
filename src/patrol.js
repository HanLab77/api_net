// 교사 대시보드 · 집중 순찰 (규칙 기반)
// 접속 상태(presence)와 최근 실습 활동(activity)으로 집중하지 못하거나
// 미션을 제대로 수행하지 못하는 것으로 보이는 학생을 찾아냅니다.
import { STUCK_THRESHOLD } from './settings.js'

const MIN = 60000
const BEAT_STALE = 3 * MIN // 신호가 3분 넘게 없으면 접속 종료로 봄
const IDLE_AFTER = 3 * MIN // 학생 화면은 입력이 3분 없으면 idle로 바뀜

/** 판단 기준 (화면의 '판단 기준 보기'에도 표시) */
export const PATROL_RULES = [
  { id: 'away', label: '화면 이탈', icon: 'external', desc: '수업 화면을 벗어나 다른 탭·창을 2분 넘게 보고 있어요.' },
  { id: 'idle', label: '무반응', icon: 'clock', desc: '화면은 켜져 있지만 5분 넘게 아무 입력이 없어요.' },
  { id: 'frequent', label: '잦은 이탈', icon: 'refresh', desc: '오늘 화면 이탈이 5번 이상이거나 합계 10분 이상이에요.' },
  { id: 'stall', label: '진행 정체', icon: 'hand', desc: '접속한 지 10분이 지났는데 최근 10분간 코드 실행·채점이 없어요.' },
  { id: 'repeat', label: '같은 오류 반복', icon: 'bug', desc: '15분 안에 같은 오류를 4번 이상 냈어요. 원인을 찾지 못하고 있을 수 있어요.' },
  { id: 'guess', label: '무작정 채점', icon: 'clipboard', desc: '10분 안에 채점을 4번 이상 실패했어요. 생각 없이 고쳐 보고 있을 수 있어요.' },
  { id: 'silent', label: '혼자 막힘', icon: 'help', desc: `막힘이 ${STUCK_THRESHOLD}회 이상인데 최근 15분간 AI 질문·선생님 호출이 없어요.` },
]

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const mins = (ms) => Math.max(1, Math.round(ms / MIN))

/**
 * 학생의 현재 접속 상태
 * @returns {{ state: 'active'|'idle'|'away'|'offline'|'unknown', forMs: number, awayCount: number, awayMs: number }}
 */
export function presenceOf(s, now = Date.now()) {
  const p = s.presence
  if (!p?.beatAt) return { state: 'unknown', forMs: 0, awayCount: 0, awayMs: 0 }
  const isToday = p.date === today()
  const base = { awayCount: isToday ? (p.awayCount ?? 0) : 0, awayMs: isToday ? (p.awayMs ?? 0) : 0 }
  if (p.state === 'offline' || now - p.beatAt > BEAT_STALE) return { state: 'offline', forMs: now - p.beatAt, ...base }
  const forMs = now - (p.since ?? p.beatAt)
  // idle은 입력이 3분 없을 때 시작되므로 실제 무반응 시간은 3분을 더함
  return { state: p.state, forMs: p.state === 'idle' ? forMs + IDLE_AFTER : forMs, ...base }
}

/** 현황판 등에 쓰는 짧은 접속 상태 문구 */
export function presenceLabel(pr) {
  if (pr.state === 'away') return { text: `화면 이탈 ${mins(pr.forMs)}분`, tone: 'rose' }
  if (pr.state === 'idle') return { text: `무반응 ${mins(pr.forMs)}분`, tone: 'orange' }
  if (pr.state === 'active') return { text: '화면 보는 중', tone: 'green' }
  return null
}

/**
 * @param {object} s 학생
 * @param {object[]} activity 최근 활동 (최신순)
 * @returns {null | { s, flags: object[], score: number, level: 'high'|'mid', presence: object }}
 */
export function patrolStudent(s, activity, now = Date.now()) {
  const pr = presenceOf(s, now)
  if (pr.state === 'offline' || pr.state === 'unknown') return null // 지금 접속 중인 학생만

  const flags = []
  const add = (id, detail, score) => {
    const rule = PATROL_RULES.find((r) => r.id === id)
    flags.push({ id, label: rule.label, icon: rule.icon, detail, score })
  }

  // 화면 이탈: 2분부터 '관찰', 5분 이상이면 이것만으로 '주의'(50점)
  if (pr.state === 'away' && pr.forMs >= 2 * MIN) add('away', `${mins(pr.forMs)}분째 다른 화면`, 25 + Math.min(mins(pr.forMs), 10) * 5)
  if (pr.state === 'idle' && pr.forMs >= 5 * MIN) add('idle', `${mins(pr.forMs)}분째 입력 없음`, 20 + Math.min(mins(pr.forMs), 15) * 2)
  if (pr.awayCount >= 5 || pr.awayMs >= 10 * MIN) add('frequent', `오늘 ${pr.awayCount}번 · ${mins(pr.awayMs)}분`, 15 + Math.min(pr.awayCount, 10))

  const acts = activity.filter((a) => a.uid === s.uid && a.at)
  const within = (m) => acts.filter((a) => now - a.at <= m * MIN)

  const onlineFor = s.lastLogin ? now - s.lastLogin : 0
  const lastWork = acts.find((a) => a.type === 'run' || a.type === 'grade')
  const allDone = s.doneCount >= (s.lessonCount ?? 9)
  if (!allDone && onlineFor >= 10 * MIN && (!lastWork || now - lastWork.at >= 10 * MIN) && pr.state !== 'away') {
    add('stall', lastWork ? `${mins(now - lastWork.at)}분째 실행 없음` : '접속 후 실행 없음', 25)
  }

  const errorCounts = new Map()
  within(15)
    .filter((a) => a.type === 'run' && !a.ok && a.errorType && a.errorType !== 'Stopped')
    .forEach((a) => errorCounts.set(a.errorType, (errorCounts.get(a.errorType) ?? 0) + 1))
  const [topError, topCount] = [...errorCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? []
  if (topCount >= 4) add('repeat', `${topError} ${topCount}번`, 20 + topCount * 2)

  const failedGrades = within(10).filter((a) => a.type === 'grade' && !a.ok).length
  if (failedGrades >= 4) add('guess', `10분간 실패 ${failedGrades}번`, 20 + failedGrades * 2)

  const askedRecently = within(15).some((a) => a.type === 'ask' || a.type === 'teacherCall')
  if (s.currentStuck >= STUCK_THRESHOLD && !askedRecently && !s.teacherCall) add('silent', `막힘 ${s.currentStuck}번 · 도움 요청 없음`, 25)

  if (!flags.length) return null
  const score = flags.reduce((n, f) => n + f.score, 0)
  return { s, flags: flags.sort((a, b) => b.score - a.score), score, level: score >= 50 ? 'high' : 'mid', presence: pr }
}

/** 접속 중인 학생 전체 순찰 결과 */
export function patrolAll(students, activity, now = Date.now()) {
  const online = students.filter((s) => {
    const st = presenceOf(s, now).state
    return st !== 'offline' && st !== 'unknown'
  })
  const results = students.map((s) => patrolStudent(s, activity, now)).filter(Boolean).sort((a, b) => b.score - a.score)
  const counts = Object.fromEntries(PATROL_RULES.map((r) => [r.id, results.filter((x) => x.flags.some((f) => f.id === r.id)).length]))
  return { online: online.length, focused: online.length - results.length, results, counts }
}
