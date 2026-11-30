// 교사 대시보드 · 집중 순찰 (규칙 기반)
// 접속 상태(presence)와 최근 실습 활동(activity)으로 집중하지 못하거나
// 미션을 제대로 수행하지 못하는 것으로 보이는 학생을 찾아냅니다.
// 교사는 '순찰 설정'에서 강도 · 주의 기준 점수 · 조건(켜기/끄기 · 기준값 · 가중치 · 추가/삭제)을 조절할 수 있습니다.
import { STUCK_THRESHOLD } from './settings.js'

const MIN = 60000
const BEAT_STALE = 3 * MIN // 신호가 3분 넘게 없으면 접속 종료로 봄
const IDLE_AFTER = 3 * MIN // 학생 화면은 입력이 3분 없으면 idle로 바뀜

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const mins = (ms) => Math.max(1, Math.round(ms / MIN))

/** 순찰 강도: 시간·횟수 기준에 곱하는 값 (작을수록 빨리 잡아냄) */
export const PATROL_SENSITIVITY = {
  gentle: { label: '느슨하게', factor: 1.5, desc: '기준을 1.5배로 늘려 꼭 필요한 학생만 알려 줘요.' },
  normal: { label: '보통', factor: 1, desc: '기본 기준으로 순찰해요.' },
  strict: { label: '엄격하게', factor: 0.7, desc: '기준을 0.7배로 줄여 조금만 흐트러져도 알려 줘요.' },
}

/** 조건별 가중치 (점수에 곱함) */
export const PATROL_WEIGHTS = [
  { value: 0.5, label: '약' },
  { value: 1, label: '보통' },
  { value: 1.5, label: '강' },
  { value: 2, label: '최강' },
]

/**
 * 순찰 조건 종류
 * - params: 교사가 조절하는 기준값 (scale: 순찰 강도를 곱하는 값)
 * - check(ctx, p): 조건에 맞으면 { detail, score } (score는 가중치 곱하기 전)
 */
export const PATROL_TYPES = {
  away: {
    label: '화면 이탈',
    icon: 'external',
    group: '집중',
    params: [{ key: 'min', label: '이탈 시간', unit: '분', min: 1, max: 30, def: 2, scale: true }],
    desc: (p) => `수업 화면을 벗어나 다른 탭·창을 ${p.min}분 넘게 보고 있어요.`,
    check: ({ pr }, p) => (pr.state === 'away' && pr.forMs >= p.min * MIN ? { detail: `${mins(pr.forMs)}분째 다른 화면`, score: 25 + Math.min(mins(pr.forMs), 10) * 5 } : null),
  },
  idle: {
    label: '무반응',
    icon: 'clock',
    group: '집중',
    params: [{ key: 'min', label: '입력 없는 시간', unit: '분', min: 3, max: 30, def: 5, scale: true }],
    desc: (p) => `화면은 켜져 있지만 ${p.min}분 넘게 아무 입력이 없어요.`,
    check: ({ pr }, p) => (pr.state === 'idle' && pr.forMs >= p.min * MIN ? { detail: `${mins(pr.forMs)}분째 입력 없음`, score: 20 + Math.min(mins(pr.forMs), 15) * 2 } : null),
  },
  frequent: {
    label: '잦은 이탈',
    icon: 'refresh',
    group: '집중',
    params: [
      { key: 'count', label: '오늘 이탈 횟수', unit: '번', min: 2, max: 30, def: 5, scale: true },
      { key: 'total', label: '또는 이탈 합계', unit: '분', min: 2, max: 60, def: 10, scale: true },
    ],
    desc: (p) => `오늘 화면 이탈이 ${p.count}번 이상이거나 합계 ${p.total}분 이상이에요.`,
    check: ({ pr }, p) => (pr.awayCount >= p.count || pr.awayMs >= p.total * MIN ? { detail: `오늘 ${pr.awayCount}번 · ${mins(pr.awayMs)}분`, score: 15 + Math.min(pr.awayCount, 10) } : null),
  },
  stall: {
    label: '진행 정체',
    icon: 'hand',
    group: '미션',
    params: [{ key: 'min', label: '실행·채점 없는 시간', unit: '분', min: 3, max: 40, def: 10, scale: true }],
    desc: (p) => `접속한 지 ${p.min}분이 지났는데 최근 ${p.min}분간 코드 실행·채점이 없어요.`,
    check: ({ s, pr, acts, now }, p) => {
      const onlineFor = s.lastLogin ? now - s.lastLogin : 0
      const lastWork = acts.find((a) => a.type === 'run' || a.type === 'grade')
      const allDone = s.doneCount >= (s.lessonCount ?? 9)
      if (allDone || pr.state === 'away' || onlineFor < p.min * MIN || (lastWork && now - lastWork.at < p.min * MIN)) return null
      return { detail: lastWork ? `${mins(now - lastWork.at)}분째 실행 없음` : '접속 후 실행 없음', score: 25 }
    },
  },
  repeat: {
    label: '같은 오류 반복',
    icon: 'bug',
    group: '미션',
    params: [
      { key: 'window', label: '살펴볼 시간', unit: '분', min: 5, max: 60, def: 15 },
      { key: 'count', label: '같은 오류', unit: '번', min: 2, max: 20, def: 4, scale: true },
    ],
    desc: (p) => `${p.window}분 안에 같은 오류를 ${p.count}번 이상 냈어요. 원인을 찾지 못하고 있을 수 있어요.`,
    check: ({ within }, p) => {
      const counts = new Map()
      within(p.window)
        .filter((a) => a.type === 'run' && !a.ok && a.errorType && a.errorType !== 'Stopped')
        .forEach((a) => counts.set(a.errorType, (counts.get(a.errorType) ?? 0) + 1))
      const [top, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? []
      return n >= p.count ? { detail: `${top} ${n}번`, score: 20 + n * 2 } : null
    },
  },
  guess: {
    label: '무작정 채점',
    icon: 'clipboard',
    group: '미션',
    params: [
      { key: 'window', label: '살펴볼 시간', unit: '분', min: 3, max: 60, def: 10 },
      { key: 'count', label: '채점 실패', unit: '번', min: 2, max: 20, def: 4, scale: true },
    ],
    desc: (p) => `${p.window}분 안에 채점을 ${p.count}번 이상 실패했어요. 생각 없이 고쳐 보고 있을 수 있어요.`,
    check: ({ within }, p) => {
      const n = within(p.window).filter((a) => a.type === 'grade' && !a.ok).length
      return n >= p.count ? { detail: `${p.window}분간 실패 ${n}번`, score: 20 + n * 2 } : null
    },
  },
  silent: {
    label: '혼자 막힘',
    icon: 'help',
    group: '도움',
    params: [
      { key: 'stuck', label: '막힘 횟수', unit: '회', min: 1, max: 20, def: STUCK_THRESHOLD, scale: true },
      { key: 'window', label: '도움 요청 없는 시간', unit: '분', min: 5, max: 60, def: 15 },
    ],
    desc: (p) => `막힘이 ${p.stuck}회 이상인데 최근 ${p.window}분간 AI 질문·선생님 호출이 없어요.`,
    check: ({ s, within }, p) => {
      const asked = within(p.window).some((a) => a.type === 'ask' || a.type === 'teacherCall')
      return s.currentStuck >= p.stuck && !asked && !s.teacherCall ? { detail: `막힘 ${s.currentStuck}번 · 도움 요청 없음`, score: 25 } : null
    },
  },
  // ---------- 추가할 수 있는 조건 (기본은 꺼져 있음) ----------
  runSpam: {
    label: '무작정 실행',
    icon: 'play',
    group: '미션',
    extra: true,
    params: [
      { key: 'window', label: '살펴볼 시간', unit: '분', min: 2, max: 30, def: 5 },
      { key: 'count', label: '실행', unit: '번', min: 3, max: 50, def: 10, scale: true },
    ],
    desc: (p) => `${p.window}분 안에 코드를 ${p.count}번 이상 실행했어요. 고민 없이 실행 버튼만 누르고 있을 수 있어요.`,
    check: ({ within }, p) => {
      const n = within(p.window).filter((a) => a.type === 'run').length
      return n >= p.count ? { detail: `${p.window}분간 실행 ${n}번`, score: 15 + n } : null
    },
  },
  errorBurst: {
    label: '오류 연발',
    icon: 'alert',
    group: '미션',
    extra: true,
    params: [
      { key: 'window', label: '살펴볼 시간', unit: '분', min: 3, max: 60, def: 10 },
      { key: 'count', label: '오류', unit: '번', min: 2, max: 30, def: 6, scale: true },
    ],
    desc: (p) => `${p.window}분 안에 종류와 상관없이 실행 오류가 ${p.count}번 이상 났어요.`,
    check: ({ within }, p) => {
      const n = within(p.window).filter((a) => a.type === 'run' && !a.ok && a.errorType !== 'Stopped').length
      return n >= p.count ? { detail: `${p.window}분간 오류 ${n}번`, score: 20 + n * 2 } : null
    },
  },
  aiReliance: {
    label: 'AI 의존',
    icon: 'bot',
    group: '도움',
    extra: true,
    params: [
      { key: 'window', label: '살펴볼 시간', unit: '분', min: 3, max: 60, def: 10 },
      { key: 'count', label: 'AI 질문', unit: '번', min: 2, max: 30, def: 5, scale: true },
    ],
    desc: (p) => `${p.window}분 안에 AI 튜터에게 ${p.count}번 이상 질문했어요. 스스로 생각하지 않고 있을 수 있어요.`,
    check: ({ within }, p) => {
      const n = within(p.window).filter((a) => a.type === 'ask').length
      return n >= p.count ? { detail: `${p.window}분간 질문 ${n}번`, score: 20 + n * 2 } : null
    },
  },
  longLesson: {
    label: '한 차시 오래 머묾',
    icon: 'milestone',
    group: '미션',
    extra: true,
    params: [{ key: 'min', label: '같은 차시', unit: '분', min: 5, max: 90, def: 25, scale: true }],
    desc: (p) => `오늘 지금 차시를 ${p.min}분 넘게 붙잡고 있는데 아직 통과하지 못했어요.`,
    check: ({ s, acts, now }, p) => {
      if (s.progress?.[s.currentLesson]?.done) return null
      const start = new Date(now)
      start.setHours(0, 0, 0, 0)
      const first = acts.filter((a) => a.lessonId === s.currentLesson && a.at >= start.getTime()).at(-1)
      return first && now - first.at >= p.min * MIN ? { detail: `${mins(now - first.at)}분째 같은 차시`, score: 20 + Math.min(mins(now - first.at) - p.min, 20) } : null
    },
  },
  behind: {
    label: '진도 뒤처짐',
    icon: 'map',
    group: '미션',
    extra: true,
    params: [{ key: 'lessons', label: '반 가운데 값보다', unit: '차시', min: 1, max: 8, def: 2 }],
    desc: (p) => `완료한 차시가 함께 접속한 학생들의 가운데 값보다 ${p.lessons}차시 이상 적어요.`,
    check: ({ s, median }, p) => {
      const gap = median - (s.doneCount ?? 0)
      return median != null && gap >= p.lessons ? { detail: `가운데 값보다 ${gap}차시 뒤`, score: 15 + gap * 5 } : null
    },
  },
}

const BUILTIN = ['away', 'idle', 'frequent', 'stall', 'repeat', 'guess', 'silent']

const defaultParams = (type) => Object.fromEntries(PATROL_TYPES[type].params.map((p) => [p.key, p.def]))

/** 새 조건 하나 */
export function newPatrolRule(type) {
  return { id: type, type, enabled: true, weight: 1, params: defaultParams(type) }
}

export const DEFAULT_PATROL_CONFIG = Object.freeze({
  sensitivity: 'normal',
  highScore: 50, // 점수가 이 값 이상이면 '주의'
  snoozeMin: 10, // '괜찮아요'로 숨기는 시간
  rules: BUILTIN.map(newPatrolRule),
})

const clamp = (v, min, max, def) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def
}

/** 저장된 설정 → 안전한 값 */
export function normalizePatrolConfig(raw) {
  const d = DEFAULT_PATROL_CONFIG
  if (!raw || typeof raw !== 'object') return structuredClone(d)
  const seen = new Set()
  const rules = (Array.isArray(raw.rules) ? raw.rules : d.rules)
    .filter((r) => r && PATROL_TYPES[r.type] && !seen.has(r.type) && seen.add(r.type))
    .map((r) => ({
      id: r.type,
      type: r.type,
      enabled: r.enabled !== false,
      weight: PATROL_WEIGHTS.some((w) => w.value === r.weight) ? r.weight : 1,
      params: Object.fromEntries(PATROL_TYPES[r.type].params.map((p) => [p.key, clamp(r.params?.[p.key], p.min, p.max, p.def)])),
    }))
  return {
    sensitivity: Object.hasOwn(PATROL_SENSITIVITY, raw.sensitivity) ? raw.sensitivity : d.sensitivity,
    highScore: clamp(raw.highScore, 20, 120, d.highScore),
    snoozeMin: clamp(raw.snoozeMin, 1, 60, d.snoozeMin),
    rules,
  }
}

/** 순찰 강도를 반영한 실제 기준값 */
export function effectiveParams(rule, sensitivity = 'normal') {
  const factor = PATROL_SENSITIVITY[sensitivity]?.factor ?? 1
  const out = {}
  for (const p of PATROL_TYPES[rule.type].params) {
    const v = rule.params[p.key] ?? p.def
    out[p.key] = p.scale ? Math.max(p.min, Math.round(v * factor)) : v
  }
  return out
}

/** 조건 설명 (실제 기준값으로) */
export function ruleDescription(rule, sensitivity) {
  return PATROL_TYPES[rule.type].desc(effectiveParams(rule, sensitivity))
}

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

const isOnline = (pr) => pr.state !== 'offline' && pr.state !== 'unknown'

/**
 * @param {object} s 학생
 * @param {object[]} activity 최근 활동 (최신순)
 * @param {number} now
 * @param {object} [config] 순찰 설정 (normalizePatrolConfig 결과)
 * @param {{ median?: number|null }} [extra] 함께 접속한 학생 정보
 * @returns {null | { s, flags: object[], score: number, level: 'high'|'mid', presence: object }}
 */
export function patrolStudent(s, activity, now = Date.now(), config = DEFAULT_PATROL_CONFIG, extra = {}) {
  const pr = presenceOf(s, now)
  if (!isOnline(pr)) return null // 지금 접속 중인 학생만

  const acts = activity.filter((a) => a.uid === s.uid && a.at)
  const ctx = { s, pr, acts, now, median: extra.median ?? null, within: (m) => acts.filter((a) => now - a.at <= m * MIN) }

  const flags = []
  for (const rule of config.rules) {
    if (!rule.enabled) continue
    const type = PATROL_TYPES[rule.type]
    const hit = type.check(ctx, effectiveParams(rule, config.sensitivity))
    if (hit) flags.push({ id: rule.id, label: type.label, icon: type.icon, detail: hit.detail, score: Math.round(hit.score * rule.weight) })
  }

  if (!flags.length) return null
  const score = flags.reduce((n, f) => n + f.score, 0)
  return { s, flags: flags.sort((a, b) => b.score - a.score), score, level: score >= config.highScore ? 'high' : 'mid', presence: pr }
}

/** 접속 중인 학생 전체 순찰 결과 */
export function patrolAll(students, activity, now = Date.now(), config = DEFAULT_PATROL_CONFIG) {
  const online = students.filter((s) => isOnline(presenceOf(s, now)))
  const done = online.map((s) => s.doneCount ?? 0).sort((a, b) => a - b)
  const median = done.length >= 3 ? done[Math.floor((done.length - 1) / 2)] : null // 3명 이상일 때만 비교
  const results = students
    .map((s) => patrolStudent(s, activity, now, config, { median }))
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
  const counts = Object.fromEntries(config.rules.map((r) => [r.id, results.filter((x) => x.flags.some((f) => f.id === r.id)).length]))
  return { online: online.length, focused: online.length - results.length, results, counts }
}
