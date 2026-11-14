// 게이미피케이션: 경험치(XP) · 레벨 · 배지 · 연속 학습 · 오늘의 목표 · 알림
// 학습 기록(progress)과는 별도로 'pylab:game'에 저장하며, 기존 데이터 구조는 바꾸지 않습니다.
import { load, save } from './storage.js'
import { LESSONS, UNITS } from './data/lessons.js'

export const XP_RULES = {
  /** 실행 성공 1회당 */
  run: 2,
  /** 실행으로 하루에 받을 수 있는 최대 XP */
  runDailyCap: 20,
  /** 오늘의 목표를 모두 달성했을 때 보너스 */
  dailyBonus: 30,
}

export const DAILY_GOALS = [
  { id: 'runs', label: '코드 5번 실행하기', icon: 'play', tone: 'indigo', target: 5 },
  { id: 'passes', label: '새 미션 1개 통과하기', icon: 'target', tone: 'green', target: 1 },
  { id: 'asks', label: 'AI 튜터에게 질문하기', icon: 'bot', tone: 'purple', target: 1 },
]

export const BADGES = [
  { id: 'first-run', name: '첫 실행', desc: '처음으로 코드를 실행했어요', icon: 'rocket', tone: 'indigo' },
  { id: 'first-pass', name: '첫 미션 클리어', desc: '처음으로 미션을 통과했어요', icon: 'target', tone: 'green' },
  { id: 'one-shot', name: '원샷 클리어', desc: '채점 한 번 만에 미션 통과', icon: 'zap', tone: 'orange' },
  { id: 'self-solver', name: '자력 해결', desc: '힌트 없이 미션 통과', icon: 'brain', tone: 'purple' },
  { id: 'bug-hunter', name: '버그 사냥꾼', desc: '막혔던 미션을 끝내 해결', icon: 'bug', tone: 'rose' },
  { id: 'curious', name: '질문왕', desc: 'AI 튜터에게 10번 질문', icon: 'message', tone: 'cyan' },
  { id: 'streak-3', name: '3일 연속', desc: '3일 연속으로 학습', icon: 'flame', tone: 'orange' },
  { id: 'streak-7', name: '7일 연속', desc: '7일 연속으로 학습', icon: 'flame', tone: 'rose' },
  { id: 'halfway', name: '반환점', desc: '미션 5개 완료', icon: 'milestone', tone: 'cyan' },
  { id: 'master', name: '파이썬 기초 마스터', desc: '모든 미션 완료', icon: 'crown', tone: 'purple' },
]

const LEVEL_TITLES = ['파이썬 새싹', '코드 탐험가', '로직 빌더', '알고리즘 수련생', '파이써니스타', '코드 마스터']

/** 누적 XP → 레벨 정보. 레벨 L에서 L+1로 가려면 100 + 50×(L-1) XP 필요 */
export function levelInfo(xp) {
  let level = 1
  let floor = 0
  let need = 100
  while (xp >= floor + need) {
    floor += need
    level += 1
    need = 100 + 50 * (level - 1)
  }
  const current = xp - floor
  return {
    level,
    title: LEVEL_TITLES[Math.min(level - 1, LEVEL_TITLES.length - 1)],
    current,
    need,
    progress: current / need,
  }
}

const dateKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function yesterdayKey() {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  return dateKey(d)
}

const DEFAULTS = () => ({
  xp: 0,
  streak: { count: 0, last: null, best: 0 },
  daily: { date: null, runs: 0, passes: 0, asks: 0, runXp: 0, xp: 0, bonus: false },
  totals: { runs: 0, asks: 0 },
  badges: {},
  recent: [],
  notifications: [],
  profile: { name: '' },
})

/**
 * @param {{ onEvent: (event: object) => void }} options
 *   event.type: 'xp' | 'level' | 'badge' | 'daily'
 */
export function createGame({ onEvent = () => {} } = {}) {
  const saved = load('game', null) ?? {}
  const state = DEFAULTS()
  for (const key of Object.keys(state)) {
    if (saved[key] === undefined) continue
    state[key] = Array.isArray(state[key]) || typeof state[key] !== 'object' ? saved[key] : { ...state[key], ...saved[key] }
  }

  const persist = () => save('game', state)

  function ensureDaily() {
    const today = dateKey()
    if (state.daily.date !== today) {
      state.daily = { date: today, runs: 0, passes: 0, asks: 0, runXp: 0, xp: 0, bonus: false }
    }
  }

  function touchStreak() {
    const today = dateKey()
    const { streak } = state
    if (streak.last === today) return
    streak.count = streak.last === yesterdayKey() ? streak.count + 1 : 1
    streak.last = today
    streak.best = Math.max(streak.best, streak.count)
    if (streak.count >= 3) award('streak-3')
    if (streak.count >= 7) award('streak-7')
  }

  function notify(item) {
    state.notifications.unshift({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, at: Date.now(), read: false, ...item })
    state.notifications = state.notifications.slice(0, 30)
  }

  function addXp(amount, reason) {
    if (amount <= 0) return
    const before = levelInfo(state.xp).level
    state.xp += amount
    state.daily.xp += amount
    onEvent({ type: 'xp', amount, reason })
    const after = levelInfo(state.xp)
    if (after.level > before) {
      notify({ icon: 'trophy', tone: 'purple', title: `레벨 ${after.level} 달성!`, body: `'${after.title}' 칭호를 얻었어요.` })
      onEvent({ type: 'level', ...after })
    }
  }

  function award(id) {
    if (state.badges[id]) return
    const badge = BADGES.find((b) => b.id === id)
    if (!badge) return
    state.badges[id] = Date.now()
    notify({ icon: badge.icon, tone: badge.tone, title: `배지 획득: ${badge.name}`, body: badge.desc })
    onEvent({ type: 'badge', badge })
  }

  function checkDaily() {
    if (state.daily.bonus) return
    const done = DAILY_GOALS.every((g) => state.daily[g.id] >= g.target)
    if (!done) return
    state.daily.bonus = true
    notify({ icon: 'calendar', tone: 'green', title: '오늘의 목표 달성!', body: `보너스 ${XP_RULES.dailyBonus} XP를 받았어요.` })
    onEvent({ type: 'daily' })
    addXp(XP_RULES.dailyBonus, '오늘의 목표 달성')
  }

  return {
    state,
    level: () => levelInfo(state.xp),
    /** 오늘 날짜 기준 진행 상황 (날짜가 바뀌었으면 0부터) */
    today() {
      return state.daily.date === dateKey() ? state.daily : { runs: 0, passes: 0, asks: 0, xp: 0, bonus: false }
    },
    /** 끊기지 않은 연속 학습 일수 */
    streak() {
      const { last, count } = state.streak
      return last === dateKey() || last === yesterdayKey() ? count : 0
    },
    studiedToday: () => state.streak.last === dateKey(),

    recordRun(ok) {
      ensureDaily()
      touchStreak()
      state.daily.runs += 1
      state.totals.runs += 1
      award('first-run')
      if (ok && state.daily.runXp < XP_RULES.runDailyCap) {
        state.daily.runXp += XP_RULES.run
        addXp(XP_RULES.run, '코드 실행')
      }
      checkDaily()
      persist()
    },

    /**
     * @param {{ lesson: object, firstClear: boolean, attempts: number, hintLevel: number, stuckBefore: number, doneCount: number }} info
     */
    recordPass({ lesson, firstClear, attempts, hintLevel, stuckBefore, doneCount }) {
      ensureDaily()
      touchStreak()
      if (firstClear) {
        state.daily.passes += 1
        notify({ icon: 'target', tone: 'green', title: `미션 완료: ${lesson.title}`, body: `${lesson.xp} XP를 받았어요.` })
        addXp(lesson.xp, '미션 클리어')
        award('first-pass')
        if (attempts === 1) award('one-shot')
        if (hintLevel === 0) award('self-solver')
        if (stuckBefore > 0) award('bug-hunter')
        if (doneCount >= 5) award('halfway')
        if (doneCount >= LESSONS.length) award('master')
      }
      checkDaily()
      persist()
    },

    recordGradeFail() {
      ensureDaily()
      touchStreak()
      persist()
    },

    recordAsk() {
      ensureDaily()
      touchStreak()
      state.daily.asks += 1
      state.totals.asks += 1
      if (state.totals.asks >= 10) award('curious')
      checkDaily()
      persist()
    },

    visit(lessonId) {
      state.recent = [lessonId, ...state.recent.filter((id) => id !== lessonId)].slice(0, 5)
      persist()
    },

    unreadCount: () => state.notifications.filter((n) => !n.read).length,
    markAllRead() {
      state.notifications.forEach((n) => (n.read = true))
      persist()
    },
    setName(name) {
      state.profile.name = name.trim().slice(0, 20)
      persist()
    },
  }
}

/** 완료한 단원 수 (단원의 모든 미션 완료) */
export function completedUnits(progress) {
  return UNITS.filter((u) => LESSONS.filter((l) => l.unit === u.id).every((l) => progress[l.id]?.done)).length
}
