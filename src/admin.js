// 교사 모니터링 페이지(teacherMonitor.html)
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import '@fontsource/jetbrains-mono/400.css'
import './styles.css'
import './admin.css'
import './adminOps.css'
import './nudges.css'

import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { db, isFirebaseConfigured } from './firebaseConfig.js'
import {
  authErrorMessage,
  checkAdmin,
  deleteTeacherMessage,
  displayNameOf,
  MESSAGE_MAX_LENGTH,
  isNewSession,
  logout,
  normalizeEmail,
  recordLogin,
  sendTeacherMessage,
  sendTeacherMessages,
  signInWithGoogle,
  watchAuth,
  watchTeacherMessages,
} from './cloud.js'
import { COURSE, LESSONS, unitOf } from './data/lessons.js'
import { STUCK_THRESHOLD } from './settings.js'
import { mountIconSprite, icon } from './icons.js'
import { renderMarkdown } from './markdown.js'
import { MESSAGE_KINDS, evaluateStudent, evaluationText, messageKind } from './insights.js'
import { toast } from './ui.js'
import { load, save } from './storage.js'
import { createCallAlerts } from './adminAlerts.js'
import { BOARD_FILTERS, BOARD_SORTS, boardCounts, renderBoard } from './adminBoard.js'
import { PATROL_SENSITIVITY, PATROL_TYPES, patrolAll, presenceLabel, presenceOf, ruleDescription } from './patrol.js'
import { createPatrolSettings } from './adminPatrolSettings.js'
import './adminPatrolSettings.css'
import { attendanceOn, classSummaries, dateKeyOf, parseRoster, recentDays } from './adminClasses.js'
import {
  achievementsHTML,
  achievementsToday,
  errorTop,
  hourlyHTML,
  hourlyToday,
  progressSpread,
  pulseHTML,
  pulseOf,
  questionTopics,
  recommendations,
  spreadHTML,
  troubleHTML,
} from './adminOverview.js'
import './adminOverview.css'
import './adminClasses.css'
import { NUDGE_PRESETS, previewNudge } from './nudges.js'
import { NUDGE_TEXT_MAX, sendNudges, watchNudge } from './cloud.js'
import { createTutorAdmin } from './adminTutor.js'
import './adminTutor.css'

mountIconSprite()

const $ = (id) => document.getElementById(id)
const esc = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const DAY = 86400000
const TABS = {
  overview: '수업 현황',
  live: '실시간 수업',
  patrol: '집중 순찰',
  students: '학생 관리',
  classes: '반 관리',
  tutor: 'AI 튜터 관리',
  logs: '활동 기록',
}

const state = {
  admin: null,
  // Firestore 원본 (모든 반)
  raw: { students: [], logins: [], activity: [] },
  meta: new Map(), // 학생별 반·번호 (studentMeta/{uid}, 교사 전용)
  classFilter: load('adminClass', 'all'), // 'all' | 반 이름 | '__none'(반 미지정)
  tab: load('adminTab', 'overview'),
  boardFilter: 'all',
  boardSort: load('adminBoardSort', 'help'),
  roster: new Map(), // 명부에 있지만 아직 로그인하지 않은 학생 (email → { group, number, name, email })
  attendDate: dateKeyOf(Date.now()), // 출석부 날짜
  renameTarget: null, // 이름을 바꿀 반
  patrolSnooze: new Map(), // '괜찮아요'로 잠시 숨긴 학생 (uid → 숨김 해제 시각)
  patrolAlert: load('adminPatrolAlert', true),
  patrolKnown: null, // 이미 알린 '주의' 학생
  nudges: new Map(), // 학생별 마지막으로 보낸 주의 환기 이벤트 (uid → { id, type, at, ackAt })
  nudgeCount: new Map(), // 오늘 보낸 횟수
  nudgeTarget: [], // 이벤트 창에서 보낼 대상 uid
  nudgeType: 'hammer',
  // 아래 세 값은 선택한 반 범위로 걸러진 값 (화면의 모든 통계가 이 값을 사용)
  students: [],
  logins: [],
  activity: [],
  filter: 'all',
  search: '',
  sort: 'active',
  feed: 'activity',
  selected: null,
  checked: new Set(), // 메시지를 보낼 학생 (체크박스)
}

// =========================================================
// 시간 도우미
// =========================================================

const toMillis = (v) => (v?.toMillis ? v.toMillis() : typeof v === 'number' ? v : 0)
const startOfDay = (ms = Date.now()) => {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
const isToday = (ms) => ms >= startOfDay()

function timeAgo(ms) {
  if (!ms) return '기록 없음'
  const s = Math.floor((Date.now() - ms) / 1000)
  if (s < 60) return '방금 전'
  if (s < 3600) return `${Math.floor(s / 60)}분 전`
  if (s < DAY / 1000) return `${Math.floor(s / 3600)}시간 전`
  const days = Math.floor((startOfDay() - startOfDay(ms)) / DAY)
  if (days < 7) return `${days}일 전`
  return new Date(ms).toLocaleDateString('ko-KR')
}

const fmtDateTime = (ms) =>
  ms ? new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-'

function deviceOf(ua = '') {
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /CrOS/.test(ua) ? 'Chromebook' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : '기타'
  const browser = /Edg\//.test(ua) ? 'Edge' : /Whale/.test(ua) ? 'Whale' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox/.test(ua) ? 'Firefox' : ''
  return browser ? `${os} · ${browser}` : os
}

const lessonById = (id) => LESSONS.find((l) => l.id === id)
const lessonLabel = (id) => {
  const i = LESSONS.findIndex((l) => l.id === id)
  return i === -1 ? '-' : `${i + 1}차시 ${LESSONS[i].title}`
}

// =========================================================
// 학생 데이터 정리
// =========================================================

function normalizeStudent(snap) {
  const d = snap.data()
  const s = d.summary ?? {}
  const progress = d.progress ?? {}
  const game = d.game ?? {}
  const lastLogin = toMillis(d.lastLoginAt)
  const lastActive = Math.max(lastLogin, s.lastActiveAt ?? 0, toMillis(d.updatedAt))
  const doneCount = LESSONS.filter((l) => progress[l.id]?.done).length
  const streakAlive = s.streakLast && Date.now() - new Date(`${s.streakLast}T00:00:00`).getTime() < 2 * DAY
  return {
    uid: snap.id,
    name: d.name || '이름 없음',
    email: d.email || '',
    photoURL: d.photoURL || null,
    progress,
    game,
    teacherCall: d.teacherCall ?? null,
    presence: d.presence ?? null, // 접속 상태 (순찰용)
    lessonCount: s.lessonCount ?? LESSONS.length,
    doneCount,
    ratio: doneCount / LESSONS.length,
    currentLesson: s.currentLesson ?? LESSONS[Math.min(Number(d.lesson) || 0, LESSONS.length - 1)].id,
    currentStuck: s.currentStuck ?? 0,
    xp: s.xp ?? game.xp ?? 0,
    level: s.level ?? 1,
    levelTitle: s.levelTitle ?? '',
    streak: streakAlive ? (s.streak ?? 0) : 0,
    bestStreak: s.bestStreak ?? 0,
    runs: s.totalRuns ?? 0,
    asks: s.totalAsks ?? 0,
    hints: s.hintsUsed ?? 0,
    badges: s.badgeCount ?? 0,
    loginCount: d.loginCount ?? 0,
    lastLogin,
    lastActive,
    createdAt: toMillis(d.createdAt),
  }
}

function statusOf(s) {
  if (s.teacherCall) return { key: 'call', label: '선생님 호출', tone: 'orange', icon: 'bell-ring' }
  if (s.currentStuck >= STUCK_THRESHOLD) return { key: 'stuck', label: '도움 필요', tone: 'rose', icon: 'hand' }
  if (s.lastActive && Date.now() - s.lastActive < 10 * 60000) return { key: 'active', label: '학습 중', tone: 'green', icon: 'activity' }
  if (isToday(s.lastActive)) return { key: 'today', label: '오늘 접속', tone: 'indigo', icon: 'user-check' }
  const days = s.lastActive ? Math.floor((startOfDay() - startOfDay(s.lastActive)) / DAY) : null
  if (days === null) return { key: 'away', label: '기록 없음', tone: 'muted', icon: 'user-x' }
  if (days >= 7) return { key: 'away', label: `${days}일 미접속`, tone: 'muted', icon: 'user-x' }
  return { key: 'recent', label: `${days}일 전 접속`, tone: 'muted', icon: 'clock' }
}

const needsHelp = (s) => Boolean(s.teacherCall) || s.currentStuck >= STUCK_THRESHOLD

function avatar(s, size = '') {
  return s.photoURL
    ? `<img class="avatar ${size}" src="${esc(s.photoURL)}" alt="" referrerpolicy="no-referrer" />`
    : `<span class="avatar ${size}">${esc((s.name || '?').slice(0, 1))}</span>`
}

// =========================================================
// 렌더링
// =========================================================

// ---------- AI 튜터 관리 (adminTutor.js) ----------

const tutorAdmin = createTutorAdmin({
  esc,
  avatar,
  getRawStudents: () => state.raw.students,
  getMeta: () => state.meta,
  isReady: () => Boolean(state.usersLoaded && state.metaLoaded),
  groupNames,
  getActivity: () => state.raw.activity,
  getAdmin: () => state.admin,
  getClassFilter: () => state.classFilter,
  openStudent: (uid) => openStudent(uid),
  isActive: () => state.tab === 'tutor',
})

function renderAll() {
  renderKpis()
  renderOverviewExtras()
  renderHelp()
  renderLoginChart()
  renderLessonStats()
  renderFeed()
  renderFilters()
  renderTable()
  renderClassFilter()
  renderNav()
  renderBoardSection()
  if (state.tab === 'patrol') renderPatrol()
  renderClasses()
  checkPatrolAlerts()
  tutorAdmin.sync()
  if (state.selected) renderDrawer()
  if ($('dx-dialog').open) renderDiagnosis()
}

// ---------- 수업 현황 보강: 지금 수업 · 추천 조치 · 진도 분포 · 오류 · 시간대 · 성과 ----------

let currentRecs = []

function renderOverviewExtras() {
  if (state.tab !== 'overview') return
  const now = Date.now()
  const students = state.students
  const high = patrolResults().results.filter((r) => r.level === 'high')
  // 반을 쓰는 경우에만 '오늘 미접속' 추천 (반 없이 가입한 학생 전원을 미접속으로 보지 않도록)
  const attendance = groupNames().length ? attendanceOn(dateKeyOf(now), allStudentsWithMeta(), state.raw.logins) : null
  currentRecs = recommendations({ students, activity: state.activity, patrolHigh: high, attendance, now })
  $('pulse').innerHTML = pulseHTML(pulseOf(students, now), high.length, currentRecs, esc)

  const spread = progressSpread(students)
  const avgDone = students.length ? students.reduce((n, s) => n + s.doneCount, 0) / students.length : 0
  $('spread-chip').textContent = `학생 ${students.length}명 · 평균 ${avgDone.toFixed(1)}개`
  $('spread').innerHTML = spreadHTML(spread, students.length, esc, avatar)

  $('trouble').innerHTML = troubleHTML(errorTop(state.activity), questionTopics(students), esc)

  const hours = hourlyToday(state.activity, now)
  const runs = hours.reduce((n, h) => n + h.run + h.grade, 0)
  $('hourly-chip').textContent = hours.length ? `오늘 실행·채점 ${runs}회` : ''
  $('hourly').innerHTML = hourlyHTML(hours)

  $('achievements').innerHTML = achievementsHTML(achievementsToday(state.activity), esc, timeAgo)
}

/** 추천 조치 버튼: 해당 탭으로 이동하거나 대상 학생을 선택 */
function runRecommendation(i) {
  const rec = currentRecs[i]
  if (!rec) return
  if (rec.go) return setTab(rec.go)
  if (rec.uids?.length) {
    const visible = new Set(state.students.map((s) => s.uid))
    state.checked = new Set(rec.uids.filter((uid) => visible.has(uid)))
    state.filter = 'all'
    state.search = ''
    $('student-search').value = ''
    setTab('students')
    renderAll()
    toast({
      icon: 'check',
      tone: 'indigo',
      title: `${state.checked.size}명을 선택했어요`,
      body: '아래 도구 막대로 메시지 · 진단 · 뿅망치를 보낼 수 있어요.',
    })
  }
}

function renderKpis() {
  const students = state.students
  const todayLogins = state.logins.filter((l) => l.role === 'student' && isToday(l.at))
  const todayUids = new Set([...todayLogins.map((l) => l.uid), ...students.filter((s) => isToday(s.lastActive)).map((s) => s.uid)])
  const activeNow = students.filter((s) => statusOf(s).key === 'active').length
  const avg = students.length ? students.reduce((sum, s) => sum + s.ratio, 0) / students.length : 0
  const totalDone = students.reduce((sum, s) => sum + s.doneCount, 0)
  const todayAct = state.activity.filter((a) => isToday(a.at))
  const runsToday = todayAct.filter((a) => a.type === 'run' || a.type === 'grade').length
  const passToday = todayAct.filter((a) => a.type === 'grade' && a.ok).length
  const asksToday = todayAct.filter((a) => a.type === 'ask').length
  const totalAsks = students.reduce((sum, s) => sum + s.asks, 0)
  const help = students.filter(needsHelp).length

  const kpis = [
    { icon: 'users', tone: 'indigo', label: '전체 학생', value: students.length, unit: '명', sub: `누적 로그인 ${students.reduce((n, s) => n + s.loginCount, 0)}회` },
    { icon: 'user-check', tone: 'cyan', label: '오늘 접속', value: todayUids.size, unit: '명', sub: `지금 학습 중 ${activeNow}명` },
    { icon: 'map', tone: 'green', label: '평균 진도율', value: Math.round(avg * 100), unit: '%', sub: `완료한 미션 총 ${totalDone}개`, bar: avg },
    { icon: 'play', tone: 'purple', label: '오늘 코드 실행', value: runsToday, unit: '회', sub: `채점 통과 ${passToday}회` },
    { icon: 'bot', tone: 'orange', label: '오늘 AI 질문', value: asksToday, unit: '회', sub: `누적 질문 ${totalAsks}회` },
    { icon: 'hand', tone: help ? 'rose' : 'muted', label: '도움 요청', value: help, unit: '명', sub: help ? '아래 목록을 확인하세요' : '모두 순조로워요', alert: help > 0 },
  ]
  $('kpis').innerHTML = kpis
    .map(
      (k) => `
      <article class="card kpi tone-${k.tone} ${k.alert ? 'is-alert' : ''}">
        <div class="kpi-top"><span class="card-icon tone-${k.tone}">${icon(k.icon)}</span><span class="kpi-label">${k.label}</span></div>
        <p class="kpi-value"><b>${k.value.toLocaleString('ko-KR')}</b><small>${k.unit}</small></p>
        ${k.bar !== undefined ? `<div class="bar tone-${k.tone}"><div class="bar-fill" style="width:${Math.round(k.bar * 100)}%"></div></div>` : ''}
        <p class="kpi-sub">${k.sub}</p>
      </article>`,
    )
    .join('')
}

function renderHelp() {
  const calls = state.students.filter((s) => s.teacherCall).sort((a, b) => (a.teacherCall.at ?? 0) - (b.teacherCall.at ?? 0))
  const stuck = state.students.filter((s) => !s.teacherCall && s.currentStuck >= STUCK_THRESHOLD).sort((a, b) => b.currentStuck - a.currentStuck)
  $('help-count').textContent = calls.length + stuck.length
  const items = [
    ...calls.map(
      (s) => `
      <li class="help-item is-call">
        ${avatar(s)}
        <div class="help-text">
          <b>${esc(s.name)}</b>
          <small>${icon('bell-ring', 'icon icon-xs')}${esc(lessonLabel(s.teacherCall.lessonId))} · ${timeAgo(s.teacherCall.at)} 호출</small>
        </div>
        <button class="btn btn-sm btn-soft" type="button" data-message="${s.uid}" title="메시지 보내기" aria-label="${esc(s.name)}에게 메시지 보내기">${icon('message')}</button>
        <button class="btn btn-sm btn-soft" type="button" data-open="${s.uid}">보기</button>
        <button class="btn btn-sm btn-primary" type="button" data-resolve="${s.uid}">해결</button>
      </li>`,
    ),
    ...stuck.map(
      (s) => `
      <li class="help-item">
        ${avatar(s)}
        <div class="help-text">
          <b>${esc(s.name)}</b>
          <small>${icon('hand', 'icon icon-xs')}${esc(lessonLabel(s.currentLesson))} · ${s.currentStuck}번 막힘</small>
        </div>
        <button class="btn btn-sm btn-soft" type="button" data-message="${s.uid}" title="메시지 보내기" aria-label="${esc(s.name)}에게 메시지 보내기">${icon('message')}</button>
        <button class="btn btn-sm btn-soft" type="button" data-open="${s.uid}">보기</button>
      </li>`,
    ),
  ]
  $('help-list').innerHTML = items.length
    ? items.join('')
    : `<li class="empty">${icon('circle-check')}<p>지금은 도움을 요청한 학생이 없어요.<br />호출하거나 ${STUCK_THRESHOLD}번 이상 막힌 학생이 여기에 표시돼요.</p></li>`
}

function renderLoginChart() {
  const days = Array.from({ length: 14 }, (_, i) => startOfDay(Date.now() - (13 - i) * DAY))
  const rows = days.map((day) => {
    const list = state.logins.filter((l) => l.role === 'student' && l.at >= day && l.at < day + DAY)
    return { day, logins: list.length, students: new Set(list.map((l) => l.uid)).size }
  })
  const max = Math.max(1, ...rows.map((r) => r.logins))
  $('login-chart').innerHTML = rows
    .map((r) => {
      const d = new Date(r.day)
      const today = r.day === startOfDay()
      const weekend = d.getDay() === 0 || d.getDay() === 6
      return `
        <div class="lc-col ${today ? 'is-today' : ''}" title="${d.toLocaleDateString('ko-KR')} · 학생 ${r.students}명 · 로그인 ${r.logins}회">
          <span class="lc-value">${r.students || ''}</span>
          <div class="lc-bars">
            <i class="lc-logins" style="height:${(r.logins / max) * 100}%"></i>
            <i class="lc-students" style="height:${(r.students / max) * 100}%"></i>
          </div>
          <span class="lc-label ${weekend ? 'is-weekend' : ''}">${today ? '오늘' : `${d.getMonth() + 1}/${d.getDate()}`}</span>
        </div>`
    })
    .join('')
}

function renderLessonStats() {
  const students = state.students
  const total = Math.max(students.length, 1)
  const avg = students.length ? students.reduce((n, s) => n + s.doneCount, 0) / students.length : 0
  $('lesson-avg').textContent = `학생당 평균 ${avg.toFixed(1)}개 완료`
  $('lesson-stats').innerHTML = LESSONS.map((l, i) => {
    const unit = unitOf(l)
    const done = students.filter((s) => s.progress[l.id]?.done).length
    const current = students.filter((s) => s.currentLesson === l.id && !s.progress[l.id]?.done).length
    const stuck = students.filter((s) => !s.progress[l.id]?.done && (s.progress[l.id]?.stuck ?? 0) >= STUCK_THRESHOLD).length
    const attempts = students.map((s) => s.progress[l.id]).filter((r) => r?.done && r.gradeCount).map((r) => r.gradeCount)
    const avgAttempts = attempts.length ? (attempts.reduce((a, b) => a + b, 0) / attempts.length).toFixed(1) : '-'
    const pct = Math.round((done / total) * 100)
    return `
      <li class="ls-row tone-${unit.tone}">
        <span class="ls-num">${i + 1}</span>
        <div class="ls-main">
          <div class="ls-top"><b>${esc(l.title)}</b><span class="ls-pct">${students.length ? pct : 0}%</span></div>
          <div class="bar tone-${unit.tone}"><div class="bar-fill" style="width:${pct}%"></div></div>
          <div class="ls-meta">
            <span>완료 <b>${done}</b>명</span>
            <span>진행 중 <b>${current}</b>명</span>
            <span class="${stuck ? 'is-warn' : ''}">막힘 <b>${stuck}</b>명</span>
            <span>평균 채점 <b>${avgAttempts}</b>회</span>
          </div>
        </div>
      </li>`
  }).join('')
}

const ACTIVITY_TYPES = {
  visit: { icon: 'book', tone: 'cyan', text: (a) => `${lessonLabel(a.lessonId)} 학습 시작` },
  run: { icon: 'play', tone: 'indigo', text: (a) => `${lessonLabel(a.lessonId)} 실행 ${a.ok ? '성공' : `오류 (${a.errorType ?? '오류'})`}` },
  grade: {
    icon: 'clipboard',
    tone: 'purple',
    text: (a) => `${lessonLabel(a.lessonId)} 채점 ${a.passed ?? 0}/${a.total ?? '?'}${a.ok ? (a.firstClear ? ' · 미션 완료!' : ' · 통과') : ''}`,
  },
  ask: { icon: 'bot', tone: 'orange', text: (a) => `${lessonLabel(a.lessonId)} AI 튜터에게 질문` },
  teacherCall: { icon: 'bell-ring', tone: 'rose', text: (a) => `${lessonLabel(a.lessonId)}에서 선생님 호출` },
}

function activityItem(a, { withName = true } = {}) {
  const t = ACTIVITY_TYPES[a.type] ?? { icon: 'activity', tone: 'muted', text: () => a.type }
  const tone = a.type === 'grade' && a.ok ? 'green' : a.type === 'run' && !a.ok ? 'rose' : t.tone
  return `
    <li class="feed-item">
      <span class="feed-icon tone-${tone}">${icon(t.icon)}</span>
      <div class="feed-text">
        <p>${withName ? `<button type="button" class="link" data-open="${esc(a.uid)}">${esc(a.name)}</button> · ` : ''}${esc(t.text(a))}</p>
        <time>${timeAgo(a.at)}</time>
      </div>
    </li>`
}

function loginItem(l, { withName = true } = {}) {
  return `
    <li class="feed-item">
      <span class="feed-icon tone-${l.role === 'admin' ? 'purple' : 'indigo'}">${icon('login')}</span>
      <div class="feed-text">
        <p>${withName ? `<button type="button" class="link" data-open="${esc(l.uid)}">${esc(l.name)}</button> ` : ''}${l.role === 'admin' ? '<span class="chip chip-xs tone-purple">관리자</span> ' : ''}로그인</p>
        <time>${fmtDateTime(l.at)} · ${esc(deviceOf(l.userAgent))}</time>
      </div>
    </li>`
}

function renderFeed() {
  document.querySelectorAll('[data-feed]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.feed === state.feed)))
  const items =
    state.feed === 'activity' ? state.activity.slice(0, 60).map((a) => activityItem(a)) : state.logins.slice(0, 60).map((l) => loginItem(l))
  $('feed').innerHTML = items.length ? items.join('') : `<li class="empty">${icon('activity')}<p>아직 기록이 없어요.</p></li>`
}

const FILTERS = [
  { id: 'all', label: '전체', test: () => true },
  { id: 'active', label: '학습 중', test: (s) => statusOf(s).key === 'active' },
  { id: 'help', label: '도움 필요', test: needsHelp },
  { id: 'today', label: '오늘 접속', test: (s) => isToday(s.lastActive) },
  { id: 'away', label: '7일 이상 미접속', test: (s) => !s.lastActive || Date.now() - s.lastActive >= 7 * DAY },
  { id: 'done', label: '코스 완주', test: (s) => s.doneCount === LESSONS.length },
]

function renderFilters() {
  $('student-filters').innerHTML = FILTERS.map((f) => {
    const count = state.students.filter(f.test).length
    return `<button type="button" role="tab" class="filter ${f.id === 'help' && count ? 'is-warn' : ''}" data-filter="${f.id}" aria-selected="${state.filter === f.id}">${f.label}<span>${count}</span></button>`
  }).join('')
}

function visibleStudents() {
  const filter = FILTERS.find((f) => f.id === state.filter) ?? FILTERS[0]
  const q = state.search.trim().toLowerCase()
  const list = state.students.filter(
    (s) => filter.test(s) && (!q || s.name.toLowerCase().includes(q) || s.email.includes(q) || (s.group ?? '').toLowerCase().includes(q)),
  )
  const sorters = {
    active: (a, b) => b.lastActive - a.lastActive,
    name: (a, b) => a.name.localeCompare(b.name, 'ko'),
    'progress-desc': (a, b) => b.doneCount - a.doneCount || b.xp - a.xp,
    'progress-asc': (a, b) => a.doneCount - b.doneCount || a.xp - b.xp,
    xp: (a, b) => b.xp - a.xp,
    number: BOARD_SORTS.number.fn,
  }
  return list.sort(sorters[state.sort] ?? sorters.active)
}

/** 학생 목록의 접속 상태 점 (초록: 화면 보는 중 · 주황: 무반응 · 빨강: 화면 이탈 · 회색: 접속 안 함) */
function presenceDot(s) {
  const pr = presenceOf(s)
  const map = {
    active: ['is-active', '지금 수업 화면을 보고 있어요'],
    idle: ['is-idle', '접속 중 · 입력 없음'],
    away: ['is-away', '접속 중 · 다른 화면을 보고 있어요'],
  }
  const [cls, title] = map[pr.state] ?? ['is-off', '지금 접속하지 않았어요']
  return `<span class="pres-dot ${cls}" title="${title}" aria-label="${title}"></span>`
}

function renderTable() {
  const rows = visibleStudents()
  renderSelection(rows)
  $('student-rows').innerHTML = rows.length
    ? rows
        .map((s) => {
          const st = statusOf(s)
          const current = lessonById(s.currentLesson)
          return `
            <tr data-open="${s.uid}" tabindex="0" class="${state.checked.has(s.uid) ? 'is-checked' : ''}" ${state.selected === s.uid ? 'aria-selected="true"' : ''}>
              <td class="col-check"><input type="checkbox" class="st-check" data-check="${s.uid}" ${state.checked.has(s.uid) ? 'checked' : ''} aria-label="${esc(s.name)} 선택" /></td>
              <td class="st-group">${s.group ? `<b>${esc(s.group)}</b>${s.number ? `<span>${s.number}번</span>` : ''}` : '<span class="muted">미지정</span>'}</td>
              <td><div class="st-name">${presenceDot(s)}${avatar(s)}<div><b>${esc(s.name)}</b><small>${esc(s.email)}</small></div></div></td>
              <td><span class="chip tone-${st.tone}">${icon(st.icon, 'icon icon-xs')}${st.label}</span></td>
              <td><div class="st-progress"><div class="bar tone-green"><div class="bar-fill" style="width:${Math.round(s.ratio * 100)}%"></div></div><span>${s.doneCount}/${LESSONS.length}</span></div></td>
              <td>${current ? `<span class="st-lesson">${LESSONS.indexOf(current) + 1}차시 ${esc(current.title)}</span>` : '-'}${s.currentStuck ? `<small class="st-stuck">막힘 ${s.currentStuck}</small>` : ''}</td>
              <td><span class="st-level">Lv.${s.level}</span> <span class="muted">${s.xp.toLocaleString('ko-KR')} XP</span></td>
              <td class="num">${s.streak ? `${s.streak}일` : '-'}</td>
              <td class="num">${s.runs}</td>
              <td class="num">${s.asks}</td>
              <td class="num">${s.hints}</td>
              <td><span title="${fmtDateTime(s.lastActive)}">${timeAgo(s.lastActive)}</span></td>
            </tr>`
        })
        .join('')
    : `<tr><td colspan="12"><div class="empty">${icon('users')}<p>${state.students.length ? '조건에 맞는 학생이 없어요.' : '아직 로그인한 학생이 없어요.<br />학생이 Google 계정으로 로그인하면 자동으로 추가돼요.'}</p></div></td></tr>`
}

// =========================================================
// 학생 선택 · 여러 명에게 메시지 보내기
// =========================================================

/** 선택 개수 · 전체 선택 체크박스 · '메시지 보내기' 버튼 상태 */
function renderSelection(rows = visibleStudents()) {
  const n = state.checked.size
  const visibleChecked = rows.filter((s) => state.checked.has(s.uid)).length
  const all = $('check-all')
  all.checked = rows.length > 0 && visibleChecked === rows.length
  all.indeterminate = visibleChecked > 0 && visibleChecked < rows.length
  all.disabled = rows.length === 0
  $('bulk-message').disabled = n === 0
  $('bulk-count').hidden = n === 0
  $('bulk-count').textContent = n
  $('bulk-diagnose').disabled = n === 0
  $('diagnose-count').hidden = n === 0
  $('diagnose-count').textContent = n
  $('bulk-group').disabled = n === 0
  $('group-count').hidden = n === 0
  $('group-count').textContent = n
  renderSelectBar()
}

function toggleCheck(uid, on) {
  if (on) state.checked.add(uid)
  else state.checked.delete(uid)
  document.querySelector(`tr[data-open="${CSS.escape(uid)}"]`)?.classList.toggle('is-checked', on)
  renderSelection()
}

function toggleCheckAll(on) {
  for (const s of visibleStudents()) {
    if (on) state.checked.add(s.uid)
    else state.checked.delete(s.uid)
  }
  renderTable()
}

const checkedStudents = () => state.students.filter((s) => state.checked.has(s.uid))
let bulkSending = false

function renderRecipients() {
  const list = checkedStudents()
  $('msg-dialog-sub').textContent = `선택한 학생 ${list.length}명에게 보내요 · 학생 화면에 바로 표시돼요`
  $('msg-recipients').innerHTML = list
    .map(
      (s) => `<li class="msg-recipient">${avatar(s)}<span>${esc(s.name)}</span>
        <button type="button" data-uncheck="${s.uid}" aria-label="${esc(s.name)} 빼기" title="받는 사람에서 빼기">${icon('x')}</button></li>`,
    )
    .join('')
  updateBulkDraft()
}

function updateBulkDraft() {
  const text = $('bulk-text').value
  $('bulk-length').textContent = `${text.length}/${MESSAGE_MAX_LENGTH}`
  $('bulk-send').disabled = bulkSending || !text.trim() || state.checked.size === 0
}

function openBulkMessage() {
  if (!state.checked.size) return
  renderRecipients()
  $('msg-dialog').showModal()
  $('bulk-text').focus()
}

async function sendBulkMessage() {
  const list = checkedStudents()
  const text = $('bulk-text').value.trim()
  if (!list.length || !text || bulkSending) return
  bulkSending = true
  const send = $('bulk-send')
  send.disabled = true
  send.querySelector('span').textContent = '보내는 중…'
  try {
    await sendTeacherMessages(
      list.map((s) => s.uid),
      text,
      state.admin,
    )
    $('bulk-text').value = ''
    $('msg-dialog').close()
    state.checked.clear()
    renderTable()
    toast({
      icon: 'send',
      tone: 'indigo',
      title: `${list.length}명에게 메시지를 보냈어요`,
      body: list.length <= 3 ? list.map((s) => s.name).join(', ') : `${list[0].name} 외 ${list.length - 1}명`,
    })
  } catch (err) {
    console.error(err)
    toast({ icon: 'alert', tone: 'rose', title: '메시지를 보내지 못했어요', body: authErrorMessage(err) })
  } finally {
    bulkSending = false
    send.querySelector('span').textContent = '보내기'
    updateBulkDraft()
  }
}

// =========================================================
// 선택한 학생 진단
// =========================================================

// openLogs: 펼쳐 둔 차시별 AI 대화 로그 ('학생uid:차시id')
const dxState = { uids: [], current: null, activity: new Map(), loading: false, openLogs: new Set() }

/** @param {string[]} [targetUids] 진단할 학생 (없으면 체크한 학생) */
async function openDiagnosis(targetUids) {
  const list = Array.isArray(targetUids)
    ? targetUids.map((uid) => state.students.find((s) => s.uid === uid)).filter(Boolean)
    : checkedStudents()
  if (!list.length) return
  dxState.uids = list.map((s) => s.uid)
  dxState.current = list[0].uid
  dxState.openLogs = new Set()
  dxState.activity = new Map()
  dxState.loading = true
  renderDiagnosis()
  $('dx-dialog').showModal()
  $('dx-dialog-body').scrollTop = 0
  const uids = [...dxState.uids]
  try {
    const snaps = await Promise.all(uids.map((uid) => getDocs(query(collection(db, 'activity'), where('uid', '==', uid)))))
    snaps.forEach((snap, i) => dxState.activity.set(uids[i], snap.docs.map((d) => ({ ...d.data(), at: toMillis(d.data().at) }))))
  } catch (err) {
    console.error(err)
    toast({ icon: 'alert', tone: 'rose', title: '활동 기록을 불러오지 못했어요', body: '진도·AI 대화만으로 진단했어요. ' + authErrorMessage(err) })
  }
  if (dxState.uids.join() !== uids.join()) return // 그 사이 다른 학생으로 다시 열었으면 무시
  dxState.loading = false
  if ($('dx-dialog').open) renderDiagnosis()
}

const dxStudents = () => dxState.uids.map((uid) => state.students.find((s) => s.uid === uid)).filter(Boolean)
const dxEvaluate = (s) => evaluateStudent(s, dxState.loading ? null : (dxState.activity.get(s.uid) ?? []))
const overallOf = (ev) => ev.metrics.reduce((n, m) => n + m.value, 0) / ev.metrics.length
const levelChip = (v) => (v >= 0.75 ? { label: '상', tone: 'green' } : v >= 0.45 ? { label: '중', tone: 'orange' } : { label: '하', tone: 'rose' })

function renderDiagnosis() {
  const body = $('dx-dialog-body')
  const list = dxStudents()
  $('dx-dialog-sub').textContent = `선택한 학생 ${list.length}명 · ${
    dxState.loading ? '활동 기록을 불러오는 중…' : '실습 결과 · 도움 요청 · AI 대화 기반 자동 분석 (참고용)'
  }`
  $('dx-dialog').querySelector('[data-dx-copy-all]').hidden = list.length < 2 || dxState.loading
  if (!list.length) {
    body.innerHTML = `<div class="empty">${icon('user-x')}<p>선택한 학생 정보를 찾을 수 없어요.</p></div>`
    return
  }
  const evs = list.map((s) => ({ s, ev: dxEvaluate(s) }))
  const current = evs.find((x) => x.s.uid === dxState.current) ?? evs[0]
  const tabs =
    evs.length > 1
      ? `<div class="dx-tabs" role="tablist" aria-label="학생 선택">${evs
          .map(
            ({ s, ev }) => `
          <button type="button" role="tab" class="dx-tab" data-dx-tab="${s.uid}" aria-selected="${s.uid === current.s.uid}">
            ${avatar(s)}<span>${esc(s.name)}</span><span class="chip chip-xs tone-${ev.overallLevel.tone}">${ev.overallLevel.label}</span>
          </button>`,
          )
          .join('')}</div>`
      : ''
  const scroll = body.scrollTop
  body.innerHTML = `
    ${evs.length > 1 ? groupSummaryHTML(evs) : ''}
    ${tabs}
    ${dxState.loading ? '<p class="loading">활동 기록을 불러오는 중이에요. 잠시 후 오류·실행 지표가 채워져요…</p>' : ''}
    <div class="dx-detail">${diagnosisHTML(current.s, current.ev, { inDialog: true })}</div>`
  body.scrollTop = scroll
}

/** 여러 학생을 선택했을 때의 그룹 요약 */
function groupSummaryHTML(evs) {
  const n = evs.length
  const metrics = evs[0].ev.metrics.map((m, i) => {
    const value = evs.reduce((sum, x) => sum + x.ev.metrics[i].value, 0) / n
    return { label: m.label, value, level: levelChip(value) }
  })

  const concepts = new Map()
  evs.forEach(({ s, ev }) =>
    ev.weakConcepts.forEach((w) => {
      const c = concepts.get(w.label) ?? { label: w.label, names: [] }
      c.names.push(s.name)
      concepts.set(w.label, c)
    }),
  )
  const common = [...concepts.values()].sort((a, b) => b.names.length - a.names.length).slice(0, 8)
  const shared = common.some((c) => c.names.length >= 2)

  const errors = new Map()
  evs.forEach(({ ev }) => ev.errorTypes.forEach((e) => errors.set(e.type, (errors.get(e.type) ?? 0) + e.count)))
  const topErrors = [...errors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4)

  const attention = [...evs].sort((a, b) => overallOf(a.ev) - overallOf(b.ev)).slice(0, Math.min(3, n))
  const levels = { 상: 0, 중: 0, 하: 0 }
  evs.forEach(({ ev }) => (levels[ev.overallLevel.label] += 1))

  return `
    <section class="dx-group">
      <div class="dx-group-head">
        <h3>${icon('users')}선택한 학생 ${n}명 요약</h3>
        <div class="dx-levels">
          <span class="chip tone-green">상 ${levels['상']}명</span>
          <span class="chip tone-orange">중 ${levels['중']}명</span>
          <span class="chip tone-rose">하 ${levels['하']}명</span>
        </div>
      </div>
      <div class="dx-metrics dx-metrics-4">
        ${metrics
          .map(
            (m) => `
          <div class="dx-metric tone-${m.level.tone}">
            <div class="dx-metric-top"><span>${m.label} 평균</span><b>${m.level.label}</b></div>
            <div class="bar tone-${m.level.tone}"><div class="bar-fill" style="width:${Math.max(4, Math.round(m.value * 100))}%"></div></div>
            <small>${Math.round(m.value * 100)}점</small>
          </div>`,
          )
          .join('')}
      </div>
      <div class="dx-group-cols">
        <div>
          <span class="dx-label">${shared ? '공통으로 보충이 필요한 개념' : '학생별 보충이 필요한 개념'}</span>
          ${
            common.length
              ? `<ul class="dx-common">${common
                  .map((c) => `<li><span class="chip tone-rose">${esc(c.label)}</span><small>${c.names.length}명 · ${esc(c.names.slice(0, 4).join(', '))}${c.names.length > 4 ? ' 외' : ''}</small></li>`)
                  .join('')}</ul>`
              : '<p class="muted">공통으로 두드러진 어려움이 없어요.</p>'
          }
          ${
            topErrors.length
              ? `<div class="dx-errors"><span class="dx-label">자주 나온 오류</span>${topErrors.map(([type, count]) => `<span class="dx-error"><b>${esc(type)}</b> ${count}회</span>`).join('')}</div>`
              : ''
          }
        </div>
        <div>
          <span class="dx-label">먼저 살펴볼 학생</span>
          <ol class="dx-attention">
            ${attention
              .map(
                ({ s, ev }) => `
              <li>
                <button type="button" class="dx-attention-item" data-dx-tab="${s.uid}">
                  ${avatar(s)}
                  <span><b>${esc(s.name)}</b><small>${esc(ev.difficulties[0] ?? ev.tips[0] ?? '')}</small></span>
                  <span class="chip chip-xs tone-${ev.overallLevel.tone}">${ev.overallLevel.label}</span>
                </button>
              </li>`,
              )
              .join('')}
          </ol>
        </div>
      </div>
    </section>`
}

async function copyDiagnosis(uids) {
  const list = uids.map((uid) => state.students.find((s) => s.uid === uid)).filter(Boolean)
  if (!list.length) return
  const text = list.map((s) => evaluationText(s, dxEvaluate(s))).join('\n\n────────────────────\n\n')
  try {
    await navigator.clipboard.writeText(text)
    toast({ icon: 'clipboard', tone: 'green', title: list.length > 1 ? `${list.length}명의 진단을 복사했어요` : '진단 내용을 복사했어요', body: '상담 기록이나 문서에 붙여 넣을 수 있어요.' })
  } catch {
    toast({ icon: 'alert', tone: 'rose', title: '복사하지 못했어요', body: '브라우저의 클립보드 권한을 확인해 주세요.' })
  }
}

// =========================================================
// 학생 상세
// =========================================================

let drawerCache = { uid: null, activity: [], logins: [], note: '', messages: [], msgDraft: '' }
let stopMessages = null // 열린 학생의 메시지 실시간 구독 해제 함수
let sendingMessage = false

// 자주 쓰는 조언 문구 (누르면 입력창에 채워짐)
const MESSAGE_PRESETS = [
  '오류 메시지의 마지막 줄을 먼저 천천히 읽어 보세요.',
  '코드를 한 줄씩 따라가며 변수 값이 어떻게 바뀌는지 확인해 보세요.',
  'AI 튜터의 힌트를 활용해 보세요. 그래도 어려우면 손을 들어 주세요.',
  '잘하고 있어요! 조금만 더 힘내요.',
  '잠시 후 선생님이 자리로 갈게요.',
]
$('bulk-presets').innerHTML = MESSAGE_PRESETS.map((p, i) => `<button type="button" class="msg-preset" data-bulk-preset="${i}">${esc(p)}</button>`).join('')

async function openStudent(uid, { focusMessage = false } = {}) {
  if (state.selected === uid && drawerCache.uid === uid) {
    if (focusMessage) $('msg-text')?.focus()
    return
  }
  state.selected = uid
  $('student-drawer').hidden = false
  $('drawer-backdrop').hidden = false
  document.body.classList.add('drawer-open')
  drawerCache = { uid, activity: null, logins: null, note: null, messages: null, msgDraft: '' }
  stopMessages?.()
  stopMessages = watchTeacherMessages(
    uid,
    (list) => {
      if (drawerCache.uid !== uid) return
      drawerCache.messages = list
      renderDrawer()
    },
    (err) => {
      console.error(err)
      if (drawerCache.uid !== uid) return
      drawerCache.messages = []
      renderDrawer()
      toast({ icon: 'alert', tone: 'rose', title: '메시지를 불러오지 못했어요', body: authErrorMessage(err) })
    },
  )
  renderDrawer()
  renderTable()
  if (focusMessage) $('msg-text')?.focus()
  try {
    const [acts, logs, note] = await Promise.all([
      getDocs(query(collection(db, 'activity'), where('uid', '==', uid))),
      getDocs(query(collection(db, 'logins'), where('uid', '==', uid))),
      getDoc(doc(db, 'notes', uid)),
    ])
    if (drawerCache.uid !== uid) return
    drawerCache.activity = acts.docs.map((d) => ({ ...d.data(), at: toMillis(d.data().at) })).sort((a, b) => b.at - a.at)
    drawerCache.logins = logs.docs.map((d) => ({ ...d.data(), at: toMillis(d.data().at) })).sort((a, b) => b.at - a.at)
    drawerCache.note = note.exists() ? (note.data().text ?? '') : ''
  } catch (err) {
    console.error(err)
    toast({ icon: 'alert', tone: 'rose', title: '학생 기록을 불러오지 못했어요', body: authErrorMessage(err) })
    drawerCache.activity = drawerCache.activity ?? []
    drawerCache.logins = drawerCache.logins ?? []
    drawerCache.note = drawerCache.note ?? ''
  }
  renderDrawer()
}

function closeStudent() {
  stopMessages?.()
  stopMessages = null
  drawerCache.uid = null
  state.selected = null
  $('student-drawer').hidden = true
  $('drawer-backdrop').hidden = true
  document.body.classList.remove('drawer-open')
  renderTable()
}

/** 학생 상세의 이전/다음 학생 (학생 관리 표의 현재 순서 기준) */
function drawerNeighbors(uid) {
  const list = visibleStudents()
  const i = list.findIndex((s) => s.uid === uid)
  if (i === -1) return { prev: null, next: null, pos: 0, total: list.length }
  return { prev: list[i - 1] ?? null, next: list[i + 1] ?? null, pos: i + 1, total: list.length }
}

function drawerNavHTML(s) {
  const { prev, next, pos, total } = drawerNeighbors(s.uid)
  if (!total || !pos) return ''
  return `
    <button class="icon-btn icon-btn-sm" type="button" data-drawer-go="${prev?.uid ?? ''}" ${prev ? '' : 'disabled'} title="${prev ? `이전 학생: ${esc(prev.name)} (←)` : '처음 학생'}" aria-label="이전 학생">${icon('chevron-left')}</button>
    <span class="drawer-pos">${pos}/${total}</span>
    <button class="icon-btn icon-btn-sm" type="button" data-drawer-go="${next?.uid ?? ''}" ${next ? '' : 'disabled'} title="${next ? `다음 학생: ${esc(next.name)} (→)` : '마지막 학생'}" aria-label="다음 학생">${icon('chevron-right')}</button>`
}

function renderDrawer() {
  const s = state.students.find((x) => x.uid === state.selected)
  const body = $('drawer-body')
  if (!s) {
    body.innerHTML = `<div class="empty">${icon('user-x')}<p>학생 정보를 찾을 수 없어요.</p></div>`
    return
  }
  const st = statusOf(s)
  const noteFocused = document.activeElement?.id === 'note-text'
  const noteValue = noteFocused ? document.activeElement.value : drawerCache.note
  const msgFocused = document.activeElement?.id === 'msg-text'
  const msgSelection = msgFocused ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null
  // 반·번호 입력 중이면 입력값 유지 (실시간 갱신으로 다시 그려져도)
  const groupFocusId = ['drawer-group', 'drawer-number'].includes(document.activeElement?.id) ? document.activeElement.id : null
  const groupValue = groupFocusId ? $('drawer-group').value : (s.group ?? '')
  const numberValue = groupFocusId ? $('drawer-number').value : (s.number ?? '')

  const lessons = LESSONS.map((l, i) => {
    const r = s.progress[l.id] ?? {}
    const started = r.done || r.runCount || r.code
    const state_ = r.done ? { label: '완료', tone: 'green', icon: 'circle-check' } : started ? { label: '진행 중', tone: 'orange', icon: 'pencil' } : { label: '미시작', tone: 'muted', icon: 'lock' }
    const chatCount = Array.isArray(r.chat) ? r.chat.filter((m) => m.role === 'user').length : 0
    return `
      <li class="dl-item tone-${state_.tone} ${s.currentLesson === l.id ? 'is-current' : ''}">
        <div class="dl-head">
          <span class="dl-num">${r.done ? icon('check') : i + 1}</span>
          <b>${esc(l.title)}</b>
          <span class="chip chip-xs tone-${state_.tone}">${state_.label}</span>
        </div>
        <div class="dl-meta">
          <span>실행 ${r.runCount ?? 0}</span><span>채점 ${r.gradeCount ?? 0}</span><span>힌트 ${r.hintLevel ?? 0}</span>
          <span class="${(r.stuck ?? 0) >= STUCK_THRESHOLD ? 'is-warn' : ''}">막힘 ${r.stuck ?? 0}</span>
        </div>
        <div class="dl-actions">
          <button type="button" class="btn btn-sm" data-code="${l.id}" ${r.code ? '' : 'disabled'}>${icon('code')}코드</button>
          <button type="button" class="btn btn-sm" data-chat="${l.id}" ${chatCount ? '' : 'disabled'}>${icon('bot')}AI 대화 ${chatCount || ''}</button>
        </div>
      </li>`
  }).join('')

  const acts = drawerCache.activity
  const logs = drawerCache.logins
  const msgs = drawerCache.messages
  const ev = evaluateStudent(s, acts)
  drawerCache.evaluation = ev
  const unreadMsgs = msgs ? msgs.filter((m) => !m.readAt).length : 0
  body.innerHTML = `
    <header class="drawer-head">
      ${avatar(s, 'avatar-lg')}
      <div class="drawer-title">
        <h2>${esc(s.name)}</h2>
        <p>${esc(s.email)}</p>
        <span class="chip tone-${st.tone}">${icon(st.icon, 'icon icon-xs')}${st.label}</span>
      </div>
      <div class="drawer-nav">
        ${drawerNavHTML(s)}
        <button class="icon-btn" type="button" data-close-drawer aria-label="닫기">${icon('x')}</button>
      </div>
    </header>

    ${
      s.teacherCall
        ? `<div class="drawer-call">${icon('bell-ring')}<p><b>${esc(lessonLabel(s.teacherCall.lessonId))}</b>에서 ${timeAgo(s.teacherCall.at)} 선생님을 호출했어요.</p>
           <button class="btn btn-sm btn-primary" type="button" data-resolve="${s.uid}">호출 해결</button></div>`
        : ''
    }

    <dl class="drawer-stats">
      <div><dt>진도</dt><dd>${s.doneCount}<small>/${LESSONS.length}</small></dd></div>
      <div><dt>레벨</dt><dd>Lv.${s.level}<small> ${esc(s.levelTitle)}</small></dd></div>
      <div><dt>경험치</dt><dd>${s.xp.toLocaleString('ko-KR')}<small> XP</small></dd></div>
      <div><dt>연속 학습</dt><dd>${s.streak}<small>일 (최고 ${s.bestStreak})</small></dd></div>
      <div><dt>로그인</dt><dd>${s.loginCount}<small>회</small></dd></div>
      <div><dt>실행 · 질문</dt><dd>${s.runs}<small> · ${s.asks}</small></dd></div>
    </dl>
    <p class="drawer-dates">가입 ${fmtDateTime(s.createdAt)} · 마지막 로그인 ${fmtDateTime(s.lastLogin)} · 최근 활동 ${timeAgo(s.lastActive)}</p>

    <form class="drawer-group" data-group-form="${s.uid}">
      <span class="dx-label">반 · 번호</span>
      <input id="drawer-group" type="text" maxlength="20" list="drawer-group-options" placeholder="반 (예: 1반)" value="${esc(groupValue)}" aria-label="반" />
      <datalist id="drawer-group-options">${groupNames().map((g) => `<option value="${esc(g)}"></option>`).join('')}</datalist>
      <input id="drawer-number" type="number" min="1" max="999" placeholder="번호" value="${esc(numberValue)}" aria-label="번호" />
      <button class="btn btn-sm" type="submit">${icon('check')}저장</button>
    </form>

    ${diagnosisHTML(s, ev)}

    ${chatAnalysisHTML(ev)}

    <section class="drawer-section">
      <h3>${icon('map')}차시별 현황</h3>
      <ol class="dl-grid">${lessons}</ol>
    </section>

    <section class="drawer-section msg-section">
      <h3>${icon('message')}조언 메시지 보내기 <small>학생 화면에 바로 표시돼요</small></h3>
      <div class="msg-presets">${MESSAGE_PRESETS.map((p, i) => `<button type="button" class="msg-preset" data-preset="${i}">${esc(p)}</button>`).join('')}</div>
      <textarea id="msg-text" class="note" rows="3" maxlength="${MESSAGE_MAX_LENGTH}" placeholder="${esc(s.name)} 학생에게 보낼 조언을 입력하세요 (Ctrl+Enter로 보내기)">${esc(drawerCache.msgDraft)}</textarea>
      <div class="msg-actions">
        <small id="msg-length">${drawerCache.msgDraft.length}/${MESSAGE_MAX_LENGTH}</small>
        <button class="btn btn-sm btn-primary" type="button" id="msg-send" ${sendingMessage || !drawerCache.msgDraft.trim() ? 'disabled' : ''}>${icon('send')}${sendingMessage ? '보내는 중…' : '보내기'}</button>
      </div>
      <h4 class="msg-history-title">보낸 메시지 ${msgs ? `<small>${msgs.length}건${unreadMsgs ? ` · 안 읽음 ${unreadMsgs}` : ''}</small>` : ''}</h4>
      ${
        msgs === null
          ? '<p class="loading">불러오는 중…</p>'
          : msgs.length
            ? `<ul class="msg-history">${msgs
                .map(
                  (m) => `
              <li class="msg-item ${m.readAt ? 'is-read' : 'is-unread'}">
                <p>${esc(m.text)}</p>
                <div class="msg-meta">
                  <span class="chip chip-xs tone-${m.readAt ? 'green' : 'orange'}">${icon(m.readAt ? 'check' : 'clock', 'icon icon-xs')}${m.readAt ? `읽음 · ${timeAgo(m.readAt)}` : '안 읽음'}</span>
                  <time>${esc(m.fromName)} · ${fmtDateTime(m.at)}</time>
                  <button type="button" class="msg-delete" data-msg-delete="${m.id}" title="삭제" aria-label="메시지 삭제">${icon('trash')}</button>
                </div>
              </li>`,
                )
                .join('')}</ul>`
            : '<p class="muted">아직 보낸 메시지가 없어요.</p>'
      }
    </section>

    <section class="drawer-section">
      <h3>${icon('note')}교사 메모 <small>학생에게는 보이지 않아요</small></h3>
      <textarea id="note-text" class="note" rows="3" placeholder="상담 내용, 지도 계획 등을 기록하세요" ${drawerCache.note === null ? 'disabled' : ''}>${esc(noteValue ?? '')}</textarea>
      <button class="btn btn-sm btn-primary" type="button" id="note-save" ${drawerCache.note === null ? 'disabled' : ''}>메모 저장</button>
    </section>

    <section class="drawer-section">
      <h3>${icon('activity')}최근 활동 ${acts ? `<small>${acts.length}건</small>` : ''}</h3>
      ${acts === null ? '<p class="loading">불러오는 중…</p>' : acts.length ? `<ul class="feed">${acts.slice(0, 40).map((a) => activityItem(a, { withName: false })).join('')}</ul>` : '<p class="muted">활동 기록이 없어요.</p>'}
    </section>

    <section class="drawer-section">
      <h3>${icon('login')}로그인 기록 ${logs ? `<small>${logs.length}건</small>` : ''}</h3>
      ${logs === null ? '<p class="loading">불러오는 중…</p>' : logs.length ? `<ul class="feed">${logs.slice(0, 30).map((l) => loginItem(l, { withName: false })).join('')}</ul>` : '<p class="muted">로그인 기록이 없어요.</p>'}
    </section>`

  if (noteFocused) {
    const ta = $('note-text')
    ta.focus()
    ta.setSelectionRange(ta.value.length, ta.value.length)
  }
  if (msgFocused) {
    const ta = $('msg-text')
    ta.focus()
    ta.setSelectionRange(...msgSelection)
  }
  if (groupFocusId) $(groupFocusId).focus()
}

// ---------- 학습 진단 ----------

/**
 * @param {object} s 학생
 * @param {object} ev evaluateStudent() 결과
 * @param {{ inDialog?: boolean }} options inDialog: '학생 진단' 창에서 사용 (복사·상세 보기 버튼)
 */
function diagnosisHTML(s, ev, { inDialog = false } = {}) {
  const list = (items, empty) => (items.length ? `<ul class="dx-list">${items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : `<p class="muted">${empty}</p>`)
  const actions = inDialog
    ? `<button type="button" class="btn btn-sm" data-dx-copy="${s.uid}">${icon('clipboard')}복사</button>
       <button type="button" class="btn btn-sm btn-soft" data-dx-open="${s.uid}">${icon('eye')}학생 상세</button>`
    : `<button type="button" class="btn btn-sm" data-eval-copy>${icon('clipboard')}복사</button>
       <button type="button" class="btn btn-sm" data-eval-note ${drawerCache.note === null ? 'disabled' : ''}>${icon('note')}메모에 추가</button>`
  return `
    <section class="drawer-section dx">
      <div class="dx-head">
        <h3>${icon('chart')}${inDialog ? `${esc(s.name)} 학습 진단` : '학습 진단'} <small>실습 결과 · 도움 요청 · AI 대화 기반 자동 분석 (참고용)</small></h3>
        <div class="dx-actions">${actions}</div>
      </div>
      ${ev.activityLoaded ? '' : '<p class="loading">활동 기록을 불러오는 중이라 일부 지표가 빠져 있어요…</p>'}
      <p class="dx-summary"><span class="chip tone-${ev.overallLevel.tone}">종합 ${ev.overallLevel.label}</span>${esc(ev.summary)}</p>

      <div class="dx-metrics">
        ${ev.metrics
          .map(
            (m) => `
          <div class="dx-metric tone-${m.level.tone}">
            <div class="dx-metric-top"><span>${m.label}</span><b>${m.level.label}</b></div>
            <div class="bar tone-${m.level.tone}"><div class="bar-fill" style="width:${Math.max(4, Math.round(m.value * 100))}%"></div></div>
            <small>${esc(m.desc)}</small>
          </div>`,
          )
          .join('')}
      </div>

      ${
        ev.weakConcepts.length
          ? `<div class="dx-weak"><span class="dx-label">보충이 필요한 개념</span>${ev.weakConcepts
              .map((w) => `<span class="chip tone-rose" title="${esc(w.reasons.join(' · '))}">${esc(w.label)}</span>`)
              .join('')}</div>`
          : ''
      }

      <div class="dx-cols">
        <div class="dx-col tone-green"><h4>${icon('trophy')}잘하는 점</h4>${list(ev.strengths, '아직 판단할 기록이 부족해요.')}</div>
        <div class="dx-col tone-rose"><h4>${icon('hand')}어려워하는 점</h4>${list(ev.difficulties, '두드러진 어려움이 보이지 않아요.')}</div>
      </div>
      <div class="dx-col dx-tips tone-indigo"><h4>${icon('bulb')}지도 제안</h4>${list(ev.tips, '')}</div>

      ${inDialog ? lessonStatusHTML(s, ev) : ''}

      ${
        ev.errorTypes.length
          ? `<div class="dx-errors"><span class="dx-label">자주 나온 오류</span>${ev.errorTypes
              .slice(0, 5)
              .map((e) => `<span class="dx-error"><b>${esc(e.type)}</b> ${e.count}회${e.concept ? ` <small>· ${esc(e.concept)}</small>` : ''}</span>`)
              .join('')}</div>`
          : ''
      }
    </section>`
}

/** 진단 창의 차시별 현황 표 (AI 대화가 있는 차시는 대화 로그를 펼쳐 볼 수 있음) */
function lessonStatusHTML(s, ev) {
  const STATUS = {
    done: { label: '완료', tone: 'green' },
    progress: { label: '진행 중', tone: 'orange' },
    todo: { label: '미시작', tone: 'muted' },
  }
  const num = (v, warnAt = Infinity) => (v ? `<span class="${v >= warnAt ? 'is-warn' : ''}">${v}</span>` : '<span class="muted">-</span>')
  const doneCount = ev.lessons.filter((l) => l.status === 'done').length
  const progressCount = ev.lessons.filter((l) => l.status === 'progress').length
  const chatOf = (id) => (Array.isArray(s.progress[id]?.chat) ? s.progress[id].chat : [])
  const withLogs = ev.lessons.filter((l) => chatOf(l.id).length)
  const allOpen = withLogs.length > 0 && withLogs.every((l) => dxState.openLogs.has(`${s.uid}:${l.id}`))
  return `
    <div class="dx-lessons">
      <div class="dx-lessons-head">
        <h4>${icon('map')}차시별 현황 <small>완료 ${doneCount} · 진행 중 ${progressCount} · 미시작 ${ev.lessons.length - doneCount - progressCount}</small></h4>
        ${
          withLogs.length
            ? `<button type="button" class="btn btn-sm btn-soft" data-dx-log-all="${allOpen ? 'close' : 'open'}">${icon('bot')}${allOpen ? '대화 로그 모두 접기' : '대화 로그 모두 펼치기'}</button>`
            : '<small class="muted">AI 튜터 대화 기록 없음</small>'
        }
      </div>
      <div class="dx-lessons-wrap">
        <table class="dx-lessons-table">
          <thead>
            <tr>
              <th>차시</th><th>상태</th>
              <th class="num">채점</th><th class="num">실행</th><th class="num">힌트</th><th class="num">막힘</th>
              <th class="num">AI 질문</th><th class="num">오류</th><th class="num">호출</th><th>판단</th>
            </tr>
          </thead>
          <tbody>
            ${ev.lessons
              .map((l) => {
                const st = STATUS[l.status]
                const chat = chatOf(l.id)
                const key = `${s.uid}:${l.id}`
                const open = chat.length && dxState.openLogs.has(key)
                return `
                <tr class="${l.status === 'todo' ? 'is-todo' : ''} ${l.flag === 'difficult' ? 'is-difficult' : ''} ${open ? 'is-open' : ''}">
                  <td><span class="dx-lnum">${l.index + 1}</span>${esc(l.title)}</td>
                  <td><span class="chip chip-xs tone-${st.tone}">${st.label}</span></td>
                  <td class="num">${num(l.attempts, 3)}</td>
                  <td class="num">${num(l.runs)}</td>
                  <td class="num">${num(l.hints, 2)}</td>
                  <td class="num">${num(l.stuck, STUCK_THRESHOLD)}</td>
                  <td class="num">${
                    chat.length
                      ? `<button type="button" class="dx-log-btn ${l.questions >= 3 ? 'is-warn' : ''}" data-dx-log="${l.id}" aria-expanded="${Boolean(open)}" title="AI 튜터 대화 로그 ${open ? '접기' : '보기'}">${icon('bot', 'icon icon-xs')}대화 ${l.questions}<span class="dx-log-caret">${open ? '▴' : '▾'}</span></button>`
                      : num(l.questions, 3)
                  }</td>
                  <td class="num">${num(l.errors, 3)}</td>
                  <td class="num">${num(l.calls, 1)}</td>
                  <td>${
                    l.flag === 'difficult'
                      ? `<span class="chip chip-xs tone-rose">${icon('hand', 'icon icon-xs')}어려움</span>`
                      : l.flag === 'strong'
                        ? `<span class="chip chip-xs tone-green">${icon('zap', 'icon icon-xs')}한 번에 해결</span>`
                        : ''
                  }</td>
                </tr>
                ${open ? `<tr class="dx-log-row"><td colspan="10">${chatLogHTML(l, chat)}</td></tr>` : ''}`
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>`
}

/** 한 차시의 AI 튜터 대화 로그 (학생 질문 + 튜터 답변 전체) */
function chatLogHTML(l, chat) {
  const questions = chat.filter((m) => m.role === 'user').length
  let turn = 0
  return `
    <div class="dx-log">
      <p class="dx-log-head">
        ${icon('bot')}<b>${l.index + 1}차시 「${esc(l.title)}」 AI 튜터 대화</b>
        <small>질문 ${questions}개 · 메시지 ${chat.length}개 (차시별 최근 30개까지 저장)</small>
      </p>
      <ol class="dx-log-list">
        ${chat
          .map((m) => {
            if (m.role === 'user') {
              turn += 1
              const kind = MESSAGE_KINDS[messageKind(m.content)]
              return `
                <li class="dx-log-item is-user">
                  <div class="dx-log-meta"><span class="dx-log-turn">Q${turn}</span><span class="chip chip-xs tone-${kind.tone}">${icon(kind.icon, 'icon icon-xs')}${kind.label}</span></div>
                  <div class="chat-msg chat-user">${esc(m.content)}</div>
                </li>`
            }
            return `
              <li class="dx-log-item is-tutor">
                <div class="dx-log-meta"><span class="dx-log-turn">${icon('bot', 'icon icon-xs')}튜터</span></div>
                <div class="chat-msg chat-assistant">${renderMarkdown(m.content, { breaks: true })}</div>
              </li>`
          })
          .join('')}
      </ol>
    </div>`
}

// ---------- AI 튜터 대화 분석 ----------

function chatAnalysisHTML(ev) {
  const { totals, topics, lessons } = ev.chats
  if (!totals.questions) {
    return `
      <section class="drawer-section">
        <h3>${icon('bot')}AI 튜터 대화 분석</h3>
        <p class="muted">아직 AI 튜터와 나눈 대화가 없어요.</p>
      </section>`
  }
  const kinds = Object.entries(MESSAGE_KINDS)
    .filter(([k]) => totals[k])
    .map(([k, v]) => `<span class="chip tone-${v.tone}">${icon(v.icon, 'icon icon-xs')}${v.label} ${totals[k]}</span>`)
    .join('')
  const open = drawerCache.openChats ?? new Set()
  return `
    <section class="drawer-section">
      <h3>${icon('bot')}AI 튜터 대화 분석 <small>질문 ${totals.questions}회 · ${lessons.length}개 차시</small></h3>
      <div class="ca-kinds">${kinds}</div>
      ${
        topics.length
          ? `<div class="ca-topics"><span class="dx-label">질문 주제</span>${topics
              .map((t) => `<span class="chip ${t.warn ? 'tone-orange' : 'tone-muted'}">${esc(t.label)} ${t.count}</span>`)
              .join('')}</div>`
          : ''
      }
      <div class="ca-lessons">
        ${lessons
          .map(
            ({ lesson, index, turns, kinds: k }) => `
          <details class="ca-lesson" data-chat-lesson="${lesson.id}" ${open.has(lesson.id) ? 'open' : ''}>
            <summary>
              <span class="ca-num">${index + 1}</span>
              <b>${esc(lesson.title)}</b>
              <span class="ca-count">질문 ${turns.length}${k.hint ? ` · 힌트 ${k.hint}` : ''}${k.error ? ` · 오류 ${k.error}` : ''}</span>
            </summary>
            <ol class="ca-turns">
              ${turns
                .map(
                  (t) => `
                <li class="ca-turn">
                  <div class="ca-q">
                    <span class="chip chip-xs tone-${MESSAGE_KINDS[t.kind].tone}">${MESSAGE_KINDS[t.kind].label}</span>
                    <p>${esc(t.text)}</p>
                  </div>
                  ${t.reply ? `<p class="ca-a">${icon('bot', 'icon icon-xs')}${esc(excerpt(t.reply))}</p>` : '<p class="ca-a muted">(답변 없음)</p>'}
                </li>`,
                )
                .join('')}
            </ol>
            <button type="button" class="btn btn-sm btn-soft" data-chat="${lesson.id}">${icon('eye')}전체 대화 보기</button>
          </details>`,
          )
          .join('')}
      </div>
    </section>`
}

/** 튜터 답변 미리보기: 마크다운 기호를 걷어내고 앞부분만 */
function excerpt(text, max = 140) {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' [코드] ')
    .replace(/[*_`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > max ? `${plain.slice(0, max)}…` : plain
}

// 펼쳐 둔 차시별 대화는 화면이 다시 그려져도 펼친 상태 유지
document.addEventListener(
  'toggle',
  (event) => {
    const d = event.target
    if (!d.matches?.('[data-chat-lesson]')) return
    drawerCache.openChats ??= new Set()
    if (d.open) drawerCache.openChats.add(d.dataset.chatLesson)
    else drawerCache.openChats.delete(d.dataset.chatLesson)
  },
  true,
)

async function copyEvaluation() {
  const s = state.students.find((x) => x.uid === state.selected)
  if (!s || !drawerCache.evaluation) return
  try {
    await navigator.clipboard.writeText(evaluationText(s, drawerCache.evaluation))
    toast({ icon: 'clipboard', tone: 'green', title: '진단 내용을 복사했어요', body: '상담 기록이나 문서에 붙여 넣을 수 있어요.' })
  } catch {
    toast({ icon: 'alert', tone: 'rose', title: '복사하지 못했어요', body: '브라우저의 클립보드 권한을 확인해 주세요.' })
  }
}

async function addEvaluationToNote() {
  const s = state.students.find((x) => x.uid === state.selected)
  const ta = $('note-text')
  if (!s || !drawerCache.evaluation || !ta || drawerCache.note === null) return
  const text = evaluationText(s, drawerCache.evaluation)
  ta.value = ta.value.trim() ? `${ta.value.trim()}\n\n${text}` : text
  await saveNote()
}

function showCode(lessonId) {
  const s = state.students.find((x) => x.uid === state.selected)
  const l = lessonById(lessonId)
  const r = s?.progress[lessonId]
  openViewer(`${s.name} · ${LESSONS.indexOf(l) + 1}차시 코드`, `${l.title} · ${r?.done ? '미션 완료' : '진행 중'} · 자동 저장된 최신 코드`, `<pre class="code-view"></pre>`)
  $('view-dialog-body').querySelector('pre').textContent = r?.code ?? ''
}

function showChat(lessonId) {
  const s = state.students.find((x) => x.uid === state.selected)
  const l = lessonById(lessonId)
  const chat = s?.progress[lessonId]?.chat ?? []
  openViewer(
    `${s.name} · AI 튜터 대화`,
    `${LESSONS.indexOf(l) + 1}차시 ${l.title} · 최근 ${chat.length}개 메시지`,
    `<div class="chat-view">${chat
      .map((m) => (m.role === 'user' ? `<div class="chat-msg chat-user">${esc(m.content)}</div>` : `<div class="chat-msg chat-assistant">${renderMarkdown(m.content, { breaks: true })}</div>`))
      .join('')}</div>`,
  )
}

function openViewer(title, sub, html) {
  $('view-dialog-title').textContent = title
  $('view-dialog-sub').textContent = sub
  $('view-dialog-body').innerHTML = html
  $('view-dialog').showModal()
}

// =========================================================
// 관리 동작
// =========================================================

async function resolveCall(uid) {
  const s = state.students.find((x) => x.uid === uid)
  try {
    await updateDoc(doc(db, 'users', uid), { teacherCall: null, teacherCallResolvedAt: serverTimestamp() })
    toast({ icon: 'circle-check', tone: 'green', title: '호출을 해결했어요', body: `${s?.name ?? '학생'} 화면에도 바로 반영돼요.` })
  } catch (err) {
    console.error(err)
    toast({ icon: 'alert', tone: 'rose', title: '처리하지 못했어요', body: authErrorMessage(err) })
  }
}

async function sendMessage() {
  const uid = state.selected
  const s = state.students.find((x) => x.uid === uid)
  const text = drawerCache.msgDraft.trim()
  if (!uid || !text || sendingMessage) return
  sendingMessage = true
  renderDrawer()
  try {
    await sendTeacherMessage(uid, text, state.admin)
    if (drawerCache.uid === uid) drawerCache.msgDraft = ''
    toast({ icon: 'send', tone: 'indigo', title: '메시지를 보냈어요', body: `${s?.name ?? '학생'} 화면에 바로 표시돼요.` })
  } catch (err) {
    console.error(err)
    toast({ icon: 'alert', tone: 'rose', title: '메시지를 보내지 못했어요', body: authErrorMessage(err) })
  } finally {
    sendingMessage = false
    if (state.selected) renderDrawer()
  }
}

async function deleteMessage(id) {
  const uid = state.selected
  if (!uid || !confirm('이 메시지를 삭제할까요? 학생 화면에서도 사라져요.')) return
  try {
    await deleteTeacherMessage(uid, id)
  } catch (err) {
    console.error(err)
    toast({ icon: 'alert', tone: 'rose', title: '메시지를 삭제하지 못했어요', body: authErrorMessage(err) })
  }
}

function updateMessageDraft(value) {
  drawerCache.msgDraft = value
  const len = $('msg-length')
  if (len) len.textContent = `${value.length}/${MESSAGE_MAX_LENGTH}`
  const send = $('msg-send')
  if (send) send.disabled = sendingMessage || !value.trim()
}

async function saveNote() {
  const uid = state.selected
  const text = $('note-text').value
  try {
    await setDoc(doc(db, 'notes', uid), { text, updatedAt: serverTimestamp(), by: state.admin.email })
    drawerCache.note = text
    toast({ icon: 'note', tone: 'indigo', title: '메모를 저장했어요' })
  } catch (err) {
    console.error(err)
    toast({ icon: 'alert', tone: 'rose', title: '메모를 저장하지 못했어요', body: authErrorMessage(err) })
  }
}

/** @param {object[]} [list] 내보낼 학생 (없으면 지금 표에 보이는 학생) */
function exportCsv(list) {
  const header = ['반', '번호', '이름', '이메일', '상태', '완료 미션', '진도율(%)', '현재 차시', '레벨', 'XP', '연속 학습(일)', '실행 횟수', 'AI 질문', '힌트', '로그인 횟수', '최근 활동', ...LESSONS.map((l, i) => `${i + 1}차시`)]
  const rows = (Array.isArray(list) ? list : visibleStudents()).map((s) => [
    s.group ?? '',
    s.number ?? '',
    s.name,
    s.email,
    statusOf(s).label,
    s.doneCount,
    Math.round(s.ratio * 100),
    lessonLabel(s.currentLesson),
    s.level,
    s.xp,
    s.streak,
    s.runs,
    s.asks,
    s.hints,
    s.loginCount,
    s.lastActive ? new Date(s.lastActive).toLocaleString('ko-KR') : '',
    ...LESSONS.map((l) => (s.progress[l.id]?.done ? '완료' : s.progress[l.id]?.runCount ? '진행 중' : '')),
  ])
  const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n')
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `python-lab-진도_${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  toast({ icon: 'download', tone: 'green', title: 'CSV 파일을 내려받았어요', body: `학생 ${rows.length}명 (현재 필터 기준)` })
}

// =========================================================
// 실시간 데이터 구독
// =========================================================

function setLive(stateName, text) {
  $('live').dataset.state = stateName
  $('live-text').textContent = text
}

// =========================================================
// 반(학급) 범위
// =========================================================

/** 원본 데이터에 반·번호를 붙이고, 선택한 반의 학생·기록만 남깁니다. */
function applyScope() {
  const withMeta = state.raw.students.map((s) => {
    const m = state.meta.get(s.uid)
    return { ...s, group: m?.group ?? '', number: m?.number ?? null }
  })
  const f = state.classFilter
  // 반·번호 정보를 받은 뒤에만 '없어진 반' 검사 (먼저 도착한 학생 목록 때문에 선택이 풀리지 않도록)
  if (state.metaLoaded && f !== 'all' && f !== '__none' && !groupNames().includes(f)) {
    state.classFilter = 'all'
    save('adminClass', 'all')
  }
  const cf = state.classFilter
  state.students = cf === 'all' ? withMeta : withMeta.filter((s) => (cf === '__none' ? !s.group : s.group === cf))
  if (cf === 'all') {
    state.logins = state.raw.logins
    state.activity = state.raw.activity
  } else {
    const uids = new Set(state.students.map((s) => s.uid))
    state.logins = state.raw.logins.filter((l) => uids.has(l.uid))
    state.activity = state.raw.activity.filter((a) => uids.has(a.uid))
  }
}

function groupNames() {
  return [...new Set([...state.meta.values()].map((m) => m.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }))
}

function renderClassFilter() {
  const select = $('class-filter')
  const counts = new Map()
  let none = 0
  for (const s of state.raw.students) {
    const g = state.meta.get(s.uid)?.group
    if (g) counts.set(g, (counts.get(g) ?? 0) + 1)
    else none += 1
  }
  const options = [
    `<option value="all">전체 반 (${state.raw.students.length})</option>`,
    ...groupNames().map((g) => `<option value="${esc(g)}">${esc(g)} (${counts.get(g) ?? 0})</option>`),
    ...(groupNames().length && none ? [`<option value="__none">반 미지정 (${none})</option>`] : []),
  ].join('')
  if (select.innerHTML !== options) select.innerHTML = options
  select.value = state.classFilter
  $('admin').classList.toggle('is-scoped', state.classFilter !== 'all')
}

// =========================================================
// 탭 · 호출 알림
// =========================================================

function setTab(tab) {
  if (!TABS[tab]) tab = 'overview'
  state.tab = tab
  save('adminTab', tab)
  $('admin').dataset.tab = tab
  document.querySelectorAll('[data-tab]').forEach((b) => {
    if (b.classList.contains('admin-tab')) b.setAttribute('aria-selected', String(b.dataset.tab === tab))
  })
  $('admin-title').textContent = TABS[tab]
  if (tab === 'live') renderBoardSection()
  if (tab === 'patrol') renderPatrol()
  if (tab === 'classes') renderClasses()
  if (tab === 'overview') renderOverviewExtras()
  if (tab === 'tutor') tutorAdmin.render()
  renderSelectBar()
}

function renderNav() {
  const help = state.students.filter(needsHelp).length
  $('tab-help-badge').hidden = help === 0
  $('tab-help-badge').textContent = help
  $('tab-student-count').textContent = state.students.length
  $('tab-class-count').textContent = groupNames().length || ''
  const flagged = patrolResults().results.length
  $('tab-patrol-badge').hidden = flagged === 0
  $('tab-patrol-badge').textContent = flagged
}

// =========================================================
// 집중 순찰
// =========================================================

// 순찰 설정 (강도 · 주의 기준 점수 · 조건) — adminPatrolSettings.js
const patrolSettings = createPatrolSettings({
  esc,
  getAdmin: () => state.admin,
  preview: (config) => {
    const { online, results } = patrolAll(state.students, state.activity, Date.now(), config)
    const visible = results.filter((r) => !state.patrolSnooze.has(r.s.uid))
    const high = visible.filter((r) => r.level === 'high').length
    return { online, high, mid: visible.length - high }
  },
  onChange: () => {
    renderNav()
    if (state.tab === 'patrol') renderPatrol()
    if (state.tab === 'overview') renderOverviewExtras()
  },
})

/** 순찰 결과 ('괜찮아요'로 숨긴 학생 제외) */
function patrolResults() {
  const now = Date.now()
  for (const [uid, until] of state.patrolSnooze) if (until <= now) state.patrolSnooze.delete(uid)
  const all = patrolAll(state.students, state.activity, now, patrolSettings.get())
  const results = all.results.filter((r) => !state.patrolSnooze.has(r.s.uid))
  return { ...all, results, snoozed: all.results.length - results.length }
}

function nudgeStatusHTML(uid) {
  const n = state.nudges.get(uid)
  if (!n) return ''
  const preset = NUDGE_PRESETS[n.type] ?? NUDGE_PRESETS.hammer
  const count = state.nudgeCount.get(uid) ?? 1
  return `<p class="nudge-status ${n.ackAt ? 'is-ack' : 'is-wait'}">
    ${icon(n.ackAt ? 'circle-check' : 'clock', 'icon icon-xs')}
    ${preset.label} ${timeAgo(n.at)}${count > 1 ? ` (오늘 ${count}번)` : ''} · ${n.ackAt ? `확인함 (${timeAgo(n.ackAt)})` : '확인 기다리는 중'}
  </p>`
}

function renderPatrol() {
  const config = patrolSettings.get()
  const { online, focused, results, counts, snoozed } = patrolResults()
  const high = results.filter((r) => r.level === 'high')
  $('patrol-scan').textContent = `접속 중 ${online}명 · ${new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} 기준`
  $('patrol-nudge-all').disabled = high.length === 0
  $('patrol-nudge-all').querySelector('span').textContent = high.length ? `주의 학생 ${high.length}명 모두 깨우기` : '주의 학생 모두 깨우기'

  $('patrol-summary').innerHTML = `
    <div class="patrol-stat tone-green"><b>${Math.max(focused, 0)}</b><span>집중 중</span></div>
    <div class="patrol-stat tone-rose"><b>${high.length}</b><span>주의</span></div>
    <div class="patrol-stat tone-orange"><b>${results.length - high.length}</b><span>관찰</span></div>
    <div class="patrol-flags-summary">
      ${config.rules
        .filter((r) => counts[r.id])
        .map((r) => `<span class="chip tone-muted">${icon(PATROL_TYPES[r.type].icon, 'icon icon-xs')}${PATROL_TYPES[r.type].label} ${counts[r.id]}</span>`)
        .join('')}
      ${snoozed ? `<span class="chip tone-muted">숨김 ${snoozed}</span>` : ''}
    </div>`

  if (!online) {
    $('patrol-list').innerHTML = `<div class="empty">${icon('users')}<p>지금 접속 중인 학생이 없어요.<br />학생이 학습 화면을 열면 순찰을 시작해요.</p></div>`
  } else if (!results.length) {
    $('patrol-list').innerHTML = `<div class="empty patrol-clear">${icon('circle-check')}<p><b>모두 잘 집중하고 있어요!</b><br />집중하지 못하는 학생이 생기면 여기에 바로 나타나요.</p></div>`
  } else {
    $('patrol-list').innerHTML = results
      .map(({ s, flags, level, presence }) => {
        const pl = presenceLabel(presence)
        return `
        <article class="patrol-item level-${level}" data-patrol="${s.uid}">
          <div class="patrol-who">
            <span class="seat-no">${s.number ?? '–'}</span>
            ${avatar(s)}
            <div class="patrol-name"><b>${esc(s.name)}</b><small>${s.group ? esc(s.group) : '반 미지정'} · ${esc(lessonLabel(s.currentLesson))}</small></div>
            <span class="chip tone-${level === 'high' ? 'rose' : 'orange'}">${level === 'high' ? '주의' : '관찰'}</span>
          </div>
          ${pl ? `<p class="patrol-presence tone-${pl.tone}"><i></i>${pl.text}</p>` : ''}
          <ul class="patrol-flags">
            ${flags.map((f) => `<li>${icon(f.icon, 'icon icon-xs')}<b>${f.label}</b><span>${esc(f.detail)}</span></li>`).join('')}
          </ul>
          ${nudgeStatusHTML(s.uid)}
          <div class="patrol-actions">
            <button type="button" class="btn btn-sm btn-hammer" data-nudge-quick="${s.uid}" title="뿅망치 바로 보내기">${icon('zap')}뿅망치</button>
            <button type="button" class="btn btn-sm" data-nudge-pick="${s.uid}" title="다른 이벤트 고르기">${icon('sparkle')}다른 이벤트</button>
            <button type="button" class="btn btn-sm" data-seat-message="${s.uid}">${icon('send')}메시지</button>
            <button type="button" class="btn btn-sm" data-open="${s.uid}">${icon('eye')}상세</button>
            <button type="button" class="btn btn-sm btn-ghost-muted" data-patrol-snooze="${s.uid}" title="${config.snoozeMin}분 동안 목록에서 숨기기">괜찮아요</button>
          </div>
        </article>`
      })
      .join('')
  }

  // 순찰 강도 (바로 바꾸기) · 판단 기준
  const strength = Object.entries(PATROL_SENSITIVITY)
    .map(([value, s]) => `<button type="button" class="seg-btn" role="radio" data-patrol-strength="${value}" aria-checked="${value === config.sensitivity}" aria-selected="${value === config.sensitivity}" title="${esc(s.desc)}">${s.label}</button>`)
    .join('')
  if ($('patrol-strength').innerHTML !== strength) $('patrol-strength').innerHTML = strength
  const enabled = config.rules.filter((r) => r.enabled)
  $('patrol-rules').innerHTML = enabled.length
    ? enabled
        .map((r) => {
          const weight = r.weight !== 1 ? ` <em class="patrol-weight">가중치 ×${r.weight}</em>` : ''
          return `<li>${icon(PATROL_TYPES[r.type].icon, 'icon icon-xs')}<b>${PATROL_TYPES[r.type].label}</b> ${esc(ruleDescription(r, config.sensitivity))}${weight}</li>`
        })
        .join('')
    : `<li>사용 중인 순찰 조건이 없어요. '순찰 설정'에서 조건을 추가해 주세요.</li>`
  $('patrol-rules-meta').textContent = `${PATROL_SENSITIVITY[config.sensitivity].label} · 조건 ${enabled.length}개 · 주의 ${config.highScore}점 이상`
  $('patrol-rules-note').textContent = `지금 접속 중인 학생만 살펴봐요. 자동 판단이므로 참고용으로 활용하고, '괜찮아요'를 누르면 ${config.snoozeMin}분 동안 목록에서 숨겨요.`
}

/** 새로 '주의'가 된 학생 알림 */
function checkPatrolAlerts() {
  if (!state.usersLoaded) return // 첫 데이터가 오기 전에는 기준을 잡지 않음
  const high = new Set(patrolResults().results.filter((r) => r.level === 'high').map((r) => r.s.uid))
  if (state.patrolKnown === null) {
    state.patrolKnown = high
    return
  }
  const fresh = [...high].filter((uid) => !state.patrolKnown.has(uid))
  state.patrolKnown = high
  if (!fresh.length || !state.patrolAlert) return
  const names = fresh.map((uid) => state.students.find((s) => s.uid === uid)?.name).filter(Boolean)
  toast({
    icon: 'eye',
    tone: 'orange',
    title: names.length > 1 ? `${names[0]} 외 ${names.length - 1}명이 집중하지 못하고 있어요` : `${names[0]} 학생이 집중하지 못하고 있어요`,
    body: '집중 순찰 탭에서 확인하세요.',
    duration: 7000,
  })
}

function renderPatrolAlert() {
  $('patrol-alert').setAttribute('aria-pressed', String(state.patrolAlert))
  $('patrol-alert').classList.toggle('is-off', !state.patrolAlert)
  $('patrol-alert-label').textContent = state.patrolAlert ? '순찰 알림 켜짐' : '순찰 알림 꺼짐'
}

// ---------- 주의 환기 이벤트 보내기 ----------

const NUDGE_ICONS = { hammer: 'zap', alarm: 'bell-ring', rocket: 'rocket' }

function openNudgeDialog(uids, type = state.nudgeType) {
  const list = uids.map((uid) => state.students.find((s) => s.uid === uid)).filter(Boolean)
  if (!list.length) return
  state.nudgeTarget = list.map((s) => s.uid)
  state.nudgeType = type
  $('nudge-dialog-sub').textContent =
    list.length > 1 ? `${list[0].name} 외 ${list.length - 1}명에게 보내요` : `${list[0].name} 학생 화면에 바로 나타나요`
  renderNudgeTypes()
  $('nudge-text').value = ''
  $('nudge-dialog').showModal()
}

function renderNudgeTypes() {
  $('nudge-types').innerHTML = Object.entries(NUDGE_PRESETS)
    .map(
      ([key, p]) => `
      <button type="button" role="radio" class="nudge-type is-${key}" data-nudge-type="${key}" aria-checked="${state.nudgeType === key}">
        <span class="nudge-type-icon">${icon(NUDGE_ICONS[key])}</span>
        <b>${p.label}</b>
        <small>${esc(p.shout)} ${esc(p.text)}</small>
      </button>`,
    )
    .join('')
  $('nudge-text').placeholder = NUDGE_PRESETS[state.nudgeType].text
  $('nudge-text').maxLength = NUDGE_TEXT_MAX
}

async function sendNudge(uids, type, text = '') {
  const list = uids.map((uid) => state.students.find((s) => s.uid === uid)).filter(Boolean)
  if (!list.length) return false
  try {
    const ids = await sendNudges(
      list.map((s) => s.uid),
      type,
      text,
      state.admin,
    )
    for (const [uid, id] of ids) {
      state.nudges.set(uid, { id, type, at: Date.now(), ackAt: null })
      state.nudgeCount.set(uid, (state.nudgeCount.get(uid) ?? 0) + 1)
      // 학생이 '집중할게요!'를 누르면 확인 시각 반영
      const stop = watchNudge(uid, id, (n) => {
        const cur = state.nudges.get(uid)
        if (cur?.id !== id) return stop?.()
        state.nudges.set(uid, { ...cur, at: n.at, ackAt: n.ackAt })
        if (state.tab === 'patrol') renderPatrol()
        if (n.ackAt) stop?.()
      })
    }
    const preset = NUDGE_PRESETS[type] ?? NUDGE_PRESETS.hammer
    toast({
      icon: NUDGE_ICONS[type] ?? 'zap',
      tone: 'orange',
      title: list.length > 1 ? `${list.length}명에게 ${preset.label}을 보냈어요` : `${list[0].name} 학생에게 ${preset.label}을 보냈어요`,
      body: '학생이 확인하면 순찰 목록에 표시돼요.',
    })
    if (state.tab === 'patrol') renderPatrol()
    return true
  } catch (err) {
    console.error(err)
    toast({
      icon: 'alert',
      tone: 'rose',
      title: '이벤트를 보내지 못했어요',
      body: err?.code === 'permission-denied' ? 'firestore.rules에 nudges 규칙이 추가됐어요. 규칙을 다시 게시해 주세요.' : authErrorMessage(err),
      duration: 9000,
    })
    return false
  }
}

const callAlerts = createCallAlerts({
  onNewCall(list) {
    const first = list[0]
    const lesson = first.teacherCall?.lessonId ? lessonLabel(first.teacherCall.lessonId) : ''
    toast({
      icon: 'bell-ring',
      tone: 'orange',
      title: list.length > 1 ? `${first.name} 외 ${list.length - 1}명이 선생님을 호출했어요` : `${first.name} 학생이 선생님을 호출했어요`,
      body: lesson ? `${lesson} · 실시간 수업 탭에서 확인하세요` : '실시간 수업 탭에서 확인하세요',
      duration: 8000,
    })
  },
})

function renderAlertToggle() {
  const on = callAlerts.isEnabled()
  $('alert-toggle').setAttribute('aria-pressed', String(on))
  $('alert-toggle').classList.toggle('is-off', !on)
  $('alert-toggle-label').textContent = on ? '호출 알림 켜짐' : '호출 알림 꺼짐'
}

// =========================================================
// 실시간 수업 현황판
// =========================================================

function renderBoardSection() {
  if (state.tab !== 'live') return
  const counts = boardCounts(state.students, statusOf)
  $('board-filters').innerHTML = BOARD_FILTERS.map(
    (f) =>
      `<button type="button" role="tab" class="seg-btn ${f.id === 'help' && counts.help ? 'is-warn' : ''}" data-board-filter="${f.id}" aria-selected="${state.boardFilter === f.id}">${f.label}<b>${counts[f.id]}</b></button>`,
  ).join('')
  const sort = $('board-sort')
  if (!sort.options.length) sort.innerHTML = Object.entries(BOARD_SORTS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')
  sort.value = state.boardSort
  renderBoard($('board'), {
    students: state.students,
    filter: state.boardFilter,
    sort: state.boardSort,
    statusOf,
    avatar,
    timeAgo,
    esc,
    presence: (s) => presenceLabel(presenceOf(s)),
  })
}

async function toggleBoardFullscreen() {
  const card = $('board-card')
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await card.requestFullscreen()
  } catch {
    toast({ icon: 'alert', tone: 'rose', title: '전체 화면으로 전환할 수 없어요' })
  }
}

// =========================================================
// 반 · 번호 지정
// =========================================================

function openGroupDialog() {
  const list = checkedStudents()
  if (!list.length) return
  $('group-dialog-sub').textContent = `선택한 학생 ${list.length}명`
  $('group-options').innerHTML = groupNames().map((g) => `<option value="${esc(g)}"></option>`).join('')
  const groups = [...new Set(list.map((s) => s.group).filter(Boolean))]
  $('group-name').value = groups.length === 1 ? groups[0] : state.classFilter !== 'all' && state.classFilter !== '__none' ? state.classFilter : ''
  renderGroupPreview()
  $('group-dialog').showModal()
  $('group-name').focus()
}

/** 저장될 반·번호 목록 (이름 가나다순 번호 자동 매기기) */
function groupPlan() {
  const list = [...checkedStudents()].sort((a, b) => a.name.localeCompare(b.name, 'ko'))
  const group = $('group-name').value.trim()
  const auto = $('group-auto-number').checked && Boolean(group)
  const start = Math.max(1, Math.round(Number($('group-start').value)) || 1)
  return list.map((s, i) => ({ s, group, number: group ? (auto ? start + i : s.group === group ? s.number : null) : null }))
}

function renderGroupPreview() {
  const group = $('group-name').value.trim()
  $('group-start-field').hidden = !$('group-auto-number').checked || !group
  $('group-preview').innerHTML = groupPlan()
    .map(
      ({ s, group: g, number }) =>
        `<li><span class="seat-no">${number ?? '–'}</span><span>${esc(s.name)}</span><small>${g ? esc(g) : '반 지정 해제'}</small></li>`,
    )
    .join('')
  $('group-save').querySelector('span').textContent = group ? '저장' : '반 지정 해제'
}

async function saveGroups() {
  const plan = groupPlan()
  if (!plan.length) return
  const button = $('group-save')
  button.disabled = true
  try {
    const batch = writeBatch(db)
    for (const { s, group, number } of plan) {
      batch.set(doc(db, 'studentMeta', s.uid), { group, number, updatedAt: serverTimestamp(), by: state.admin.email })
    }
    await batch.commit()
    $('group-dialog').close()
    const group = plan[0].group
    toast({
      icon: 'users',
      tone: 'indigo',
      title: group ? `${plan.length}명을 ${group}에 지정했어요` : `${plan.length}명의 반 지정을 해제했어요`,
      body: group ? '위쪽 반 선택에서 이 반만 볼 수 있어요.' : '',
    })
    state.checked.clear()
    renderTable()
  } catch (err) {
    console.error(err)
    toast({ icon: 'alert', tone: 'rose', title: '반을 저장하지 못했어요', body: authErrorMessage(err) })
  } finally {
    button.disabled = false
  }
}

/** 학생 상세에서 한 명의 반·번호 저장 */
async function saveStudentGroup(uid) {
  const group = $('drawer-group').value.trim()
  const numberValue = $('drawer-number').value.trim()
  const number = group && numberValue ? Math.max(1, Math.min(999, Math.round(Number(numberValue)) || 1)) : null
  try {
    await setDoc(doc(db, 'studentMeta', uid), { group, number, updatedAt: serverTimestamp(), by: state.admin.email })
    toast({ icon: 'users', tone: 'indigo', title: group ? `${group}${number ? ` ${number}번` : ''}으로 저장했어요` : '반 지정을 해제했어요' })
  } catch (err) {
    console.error(err)
    toast({ icon: 'alert', tone: 'rose', title: '반을 저장하지 못했어요', body: authErrorMessage(err) })
  }
}

// =========================================================
// 반 관리 · 출석부 · 명부 등록
// =========================================================

/** 반·번호가 붙은 전체 학생 (반 선택과 무관) */
function allStudentsWithMeta() {
  return state.raw.students.map((s) => {
    const m = state.meta.get(s.uid)
    return { ...s, group: m?.group ?? '', number: m?.number ?? null }
  })
}

const pendingApplying = new Set()

/** 명부에 있던 학생이 처음 로그인하면 자동으로 반·번호 지정 */
async function applyPendingRoster() {
  if (!state.roster.size || !state.raw.students.length) return
  const matches = state.raw.students
    .map((s) => ({ s, entry: state.roster.get(normalizeEmail(s.email)) }))
    .filter(({ entry }) => entry && !pendingApplying.has(entry.email))
  if (!matches.length) return
  matches.forEach(({ entry }) => pendingApplying.add(entry.email))
  try {
    const batch = writeBatch(db)
    for (const { s, entry } of matches) {
      batch.set(doc(db, 'studentMeta', s.uid), { group: entry.group, number: entry.number ?? null, updatedAt: serverTimestamp(), by: state.admin.email })
      batch.delete(doc(db, 'roster', entry.email))
    }
    await batch.commit()
    toast({
      icon: 'users',
      tone: 'green',
      title: `명부의 학생 ${matches.length}명이 처음 로그인했어요`,
      body: matches.map(({ s, entry }) => `${s.name} → ${entry.group}`).slice(0, 3).join(', '),
    })
  } catch (err) {
    console.warn('명부 자동 지정 실패', err)
  } finally {
    matches.forEach(({ entry }) => pendingApplying.delete(entry.email))
  }
}

function classData() {
  return classSummaries(allStudentsWithMeta(), state.roster, state.raw.logins, state.attendDate, { needsHelp })
}

function renderClasses() {
  if (state.tab !== 'classes') return
  const dateSel = $('attend-date')
  if (!dateSel.options.length) dateSel.innerHTML = recentDays().map((d) => `<option value="${d.key}">${d.label}</option>`).join('')
  dateSel.value = state.attendDate

  const { classes, unassigned } = classData()
  const isToday = state.attendDate === dateKeyOf(Date.now())
  const dayLabel = isToday ? '오늘' : dateSel.selectedOptions[0]?.textContent ?? state.attendDate
  const allStudents = classes.reduce((n, c) => n + c.total, 0) + (unassigned?.total ?? 0)
  const allPresent = classes.reduce((n, c) => n + c.attended, 0) + (unassigned?.attended ?? 0)
  const pendingCount = state.roster.size

  $('classes-summary').innerHTML = `
    <div class="patrol-stat tone-indigo"><b>${classes.length}</b><span>개 반</span></div>
    <div class="patrol-stat tone-green"><b>${allPresent}<small>/${allStudents}</small></b><span>${esc(dayLabel)} 출석</span></div>
    <div class="patrol-stat tone-orange"><b>${unassigned?.total ?? 0}</b><span>반 미지정</span></div>
    <div class="patrol-stat tone-muted"><b>${pendingCount}</b><span>명부만 등록 (미가입)</span></div>`

  const attendRow = (s, present) => {
    const at = present.get(s.uid)
    return `
      <li class="att ${at ? 'is-present' : 'is-absent'}">
        <span class="att-no">${s.number ?? '–'}</span>
        <button type="button" class="link att-name" data-open="${s.uid}">${esc(s.name)}</button>
        <span class="att-state">${at ? `${icon('check', 'icon icon-xs')}${new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}` : '미출석'}</span>
      </li>`
  }
  const pendingRow = (p) => `
      <li class="att is-pending" title="${esc(p.email)} · 아직 한 번도 로그인하지 않았어요">
        <span class="att-no">${p.number ?? '–'}</span>
        <span class="att-name">${esc(p.name || p.email.split('@')[0])}</span>
        <span class="att-state">미가입</span>
        <button type="button" class="att-remove" data-roster-remove="${esc(p.email)}" title="명부에서 삭제" aria-label="명부에서 삭제">${icon('x')}</button>
      </li>`

  const cards = classes.map((c) => {
    const rate = c.total ? c.attended / c.total : 0
    const open = state.openClasses?.has(c.name)
    const absent = c.students.filter((s) => !c.present.has(s.uid))
    return `
      <article class="class-card" data-class="${esc(c.name)}">
        <header class="class-head">
          <div>
            <h3>${esc(c.name)}</h3>
            <p>학생 ${c.total}명${c.pending.length ? ` · 미가입 ${c.pending.length}명` : ''}${c.total && c.numbered < c.total ? ` · 번호 없음 ${c.total - c.numbered}명` : ''}</p>
          </div>
          <div class="class-menu">
            <button type="button" class="icon-btn icon-btn-sm" data-class-action="rename" title="반 이름 바꾸기" aria-label="반 이름 바꾸기">${icon('pencil')}</button>
            <button type="button" class="icon-btn icon-btn-sm" data-class-action="renumber" title="번호 다시 매기기 (이름순)" aria-label="번호 다시 매기기">${icon('list')}</button>
            <button type="button" class="icon-btn icon-btn-sm" data-class-action="unassign" title="반 해제" aria-label="반 해제">${icon('trash')}</button>
          </div>
        </header>
        <div class="class-stats">
          <div class="class-stat">
            <span>${esc(dayLabel)} 출석</span>
            <b>${c.attended}<small>/${c.total}</small></b>
            <div class="bar tone-green"><div class="bar-fill" style="width:${Math.round(rate * 100)}%"></div></div>
          </div>
          <div class="class-stat">
            <span>평균 진도</span>
            <b>${Math.round(c.avgProgress * 100)}<small>%</small></b>
            <div class="bar tone-indigo"><div class="bar-fill" style="width:${Math.round(c.avgProgress * 100)}%"></div></div>
          </div>
          <div class="class-stat ${c.help ? 'is-warn' : ''}">
            <span>도움 필요</span>
            <b>${c.help}<small>명</small></b>
          </div>
        </div>
        ${
          absent.length || c.pending.length
            ? `<p class="class-absent">${icon('user-x', 'icon icon-xs')}${esc(dayLabel)} 미출석 ${absent.length}명${absent.length ? ` · ${esc(absent.slice(0, 4).map((s) => s.name).join(', '))}${absent.length > 4 ? ' 외' : ''}` : ''}${c.pending.length ? ` · 미가입 ${c.pending.length}명` : ''}</p>`
            : c.total
              ? `<p class="class-absent is-all">${icon('circle-check', 'icon icon-xs')}모두 출석했어요</p>`
              : ''
        }
        <details class="class-roster" ${open ? 'open' : ''} data-class-roster="${esc(c.name)}">
          <summary>출석부 · 명단 보기</summary>
          <ol class="att-list">${c.students.map((s) => attendRow(s, c.present)).join('')}${c.pending.map(pendingRow).join('')}</ol>
        </details>
        <footer class="class-actions">
          <button type="button" class="btn btn-sm btn-soft" data-class-action="view">${icon('users')}이 반만 보기</button>
          <button type="button" class="btn btn-sm" data-class-action="live">${icon('monitor')}현황판</button>
          <button type="button" class="btn btn-sm" data-class-action="select">${icon('check')}학생 선택</button>
        </footer>
      </article>`
  })

  if (unassigned && unassigned.total) {
    cards.push(`
      <article class="class-card is-unassigned" data-class="">
        <header class="class-head">
          <div><h3>반 미지정</h3><p>학생 ${unassigned.total}명 · 반을 지정하면 반별로 관리할 수 있어요</p></div>
        </header>
        <ul class="unassigned-list">${unassigned.students
          .slice(0, 12)
          .map((s) => `<li><button type="button" class="link" data-open="${s.uid}">${esc(s.name)}</button></li>`)
          .join('')}${unassigned.total > 12 ? `<li class="muted">외 ${unassigned.total - 12}명</li>` : ''}</ul>
        <footer class="class-actions">
          <button type="button" class="btn btn-sm btn-primary" data-class-action="assign">${icon('users')}반 지정하기</button>
        </footer>
      </article>`)
  }

  $('class-grid').innerHTML = cards.length
    ? cards.join('')
    : `<div class="empty">${icon('cap')}<p>아직 반이 없어요.<br /><b>명부 등록</b>으로 학생 명단을 붙여 넣거나, 학생 관리에서 학생을 골라 <b>반 지정</b>을 해 보세요.</p></div>`
}

function studentsOfClass(name) {
  return allStudentsWithMeta().filter((s) => s.group === name)
}

async function classAction(action, name) {
  if (action === 'view' || action === 'live') {
    state.classFilter = name || 'all'
    save('adminClass', state.classFilter)
    applyScope()
    setTab(action === 'live' ? 'live' : 'students')
    renderAll()
    return
  }
  if (action === 'select' || action === 'assign') {
    state.classFilter = action === 'assign' ? (groupNames().length ? '__none' : 'all') : name
    save('adminClass', state.classFilter)
    applyScope()
    state.checked = new Set((action === 'assign' ? allStudentsWithMeta().filter((s) => !s.group) : studentsOfClass(name)).map((s) => s.uid))
    setTab('students')
    renderAll()
    if (action === 'assign') openGroupDialog()
    return
  }
  if (action === 'rename') {
    state.renameTarget = name
    $('class-edit-sub').textContent = `'${name}' · 학생 ${studentsOfClass(name).length}명`
    $('class-edit-name').value = name
    $('class-edit-dialog').showModal()
    $('class-edit-name').select()
    return
  }
  if (action === 'renumber') {
    const list = studentsOfClass(name).sort((a, b) => a.name.localeCompare(b.name, 'ko'))
    if (!list.length) return
    if (!confirm(`'${name}' 학생 ${list.length}명의 번호를 이름 가나다순으로 1번부터 다시 매길까요?`)) return
    await writeMeta(list.map((s, i) => ({ uid: s.uid, group: name, number: i + 1 })), `'${name}' 번호를 1~${list.length}번으로 다시 매겼어요`)
    return
  }
  if (action === 'unassign') {
    const list = studentsOfClass(name)
    const pending = [...state.roster.values()].filter((p) => p.group === name)
    if (!confirm(`'${name}'을(를) 해제할까요?\n학생 ${list.length}명은 '반 미지정'이 되고${pending.length ? `, 명부의 미가입 학생 ${pending.length}명은 삭제돼요` : ''}. 학습 기록은 그대로 남아요.`)) return
    try {
      const batch = writeBatch(db)
      list.forEach((s) => batch.set(doc(db, 'studentMeta', s.uid), { group: '', number: null, updatedAt: serverTimestamp(), by: state.admin.email }))
      pending.forEach((p) => batch.delete(doc(db, 'roster', p.email)))
      await batch.commit()
      if (state.classFilter === name) {
        state.classFilter = 'all'
        save('adminClass', 'all')
      }
      toast({ icon: 'users', tone: 'indigo', title: `'${name}'을(를) 해제했어요` })
    } catch (err) {
      console.error(err)
      toast({ icon: 'alert', tone: 'rose', title: '반을 해제하지 못했어요', body: authErrorMessage(err) })
    }
  }
}

/** 여러 학생의 반·번호 저장 (batch) */
async function writeMeta(items, message) {
  try {
    for (let i = 0; i < items.length; i += 450) {
      const batch = writeBatch(db)
      for (const it of items.slice(i, i + 450)) {
        batch.set(doc(db, 'studentMeta', it.uid), { group: it.group, number: it.number ?? null, updatedAt: serverTimestamp(), by: state.admin.email })
      }
      await batch.commit()
    }
    if (message) toast({ icon: 'users', tone: 'indigo', title: message })
    return true
  } catch (err) {
    console.error(err)
    toast({ icon: 'alert', tone: 'rose', title: '반 정보를 저장하지 못했어요', body: authErrorMessage(err) })
    return false
  }
}

async function renameClass() {
  const from = state.renameTarget
  const to = $('class-edit-name').value.trim().slice(0, 20)
  if (!from || !to || to === from) return $('class-edit-dialog').close()
  const merge = groupNames().includes(to)
  const list = studentsOfClass(from).sort((a, b) => (a.number ?? 9999) - (b.number ?? 9999) || a.name.localeCompare(b.name, 'ko'))
  const offset = merge ? Math.max(0, ...studentsOfClass(to).map((s) => s.number ?? 0)) : 0
  if (merge && !confirm(`'${to}' 반이 이미 있어요. '${from}' 학생 ${list.length}명을 '${to}'에 합칠까요?\n(번호는 ${offset + 1}번부터 이어서 매겨요)`)) return
  const pending = [...state.roster.values()].filter((p) => p.group === from)
  try {
    const batch = writeBatch(db)
    list.forEach((s, i) =>
      batch.set(doc(db, 'studentMeta', s.uid), {
        group: to,
        // 합칠 때는 기존 반 마지막 번호 다음부터 차례로
        number: merge ? offset + i + 1 : (s.number ?? null),
        updatedAt: serverTimestamp(),
        by: state.admin.email,
      }),
    )
    pending.forEach((p) => batch.set(doc(db, 'roster', p.email), { ...rosterDoc(p), group: to }))
    await batch.commit()
    if (state.classFilter === from) {
      state.classFilter = to
      save('adminClass', to)
    }
    $('class-edit-dialog').close()
    toast({ icon: 'users', tone: 'indigo', title: merge ? `'${from}'을(를) '${to}'에 합쳤어요` : `'${from}' → '${to}'(으)로 바꿨어요` })
  } catch (err) {
    console.error(err)
    toast({ icon: 'alert', tone: 'rose', title: '반 이름을 바꾸지 못했어요', body: authErrorMessage(err) })
  }
}

const rosterDoc = (p) => ({ group: p.group, number: p.number ?? null, name: p.name ?? '', addedAt: serverTimestamp(), by: state.admin.email })

// ---------- 명부 등록 ----------

function openRoster() {
  $('roster-text').value = ''
  renderRosterPreview()
  $('roster-dialog').showModal()
  $('roster-text').focus()
}

function rosterPlan() {
  const { rows, errors } = parseRoster($('roster-text').value)
  const byEmail = new Map(state.raw.students.map((s) => [normalizeEmail(s.email), s]))
  return { rows: rows.map((r) => ({ ...r, student: byEmail.get(r.email) ?? null })), errors }
}

function renderRosterPreview() {
  const { rows, errors } = rosterPlan()
  const joined = rows.filter((r) => r.student).length
  $('roster-save').disabled = rows.length === 0
  $('roster-save').querySelector('span').textContent = rows.length ? `${rows.length}명 등록` : '등록'
  if (!rows.length && !errors.length) {
    $('roster-preview').innerHTML = ''
    return
  }
  const groups = [...new Set(rows.map((r) => r.group))]
  $('roster-preview').innerHTML = `
    <p class="roster-sum">
      <span class="chip tone-indigo">${rows.length}명</span>
      <span class="chip tone-green">로그인한 학생 ${joined}명 · 바로 지정</span>
      <span class="chip tone-muted">미가입 ${rows.length - joined}명 · 첫 로그인 때 지정</span>
      ${groups.length ? `<span class="chip tone-cyan">${esc(groups.slice(0, 4).join(', '))}${groups.length > 4 ? ' 외' : ''}</span>` : ''}
      ${errors.length ? `<span class="chip tone-rose">확인 필요 ${errors.length}줄</span>` : ''}
    </p>
    <div class="roster-table-wrap">
      <table class="roster-table">
        <thead><tr><th>반</th><th>번호</th><th>이름</th><th>이메일</th><th>상태</th></tr></thead>
        <tbody>
          ${rows
            .map(
              (r) => `<tr>
                <td>${esc(r.group)}</td><td>${r.number ?? '-'}</td>
                <td>${esc(r.name || r.student?.name || '-')}</td><td class="muted">${esc(r.email)}</td>
                <td>${r.student ? '<span class="chip chip-xs tone-green">연결됨</span>' : '<span class="chip chip-xs tone-muted">미가입</span>'}</td>
              </tr>`,
            )
            .join('')}
          ${errors.map((e) => `<tr class="is-error"><td colspan="4">${e.line}번째 줄 · ${esc(e.text)}</td><td><span class="chip chip-xs tone-rose">${esc(e.reason)}</span></td></tr>`).join('')}
        </tbody>
      </table>
    </div>`
}

async function saveRoster() {
  const { rows } = rosterPlan()
  if (!rows.length) return
  const button = $('roster-save')
  button.disabled = true
  try {
    for (let i = 0; i < rows.length; i += 450) {
      const batch = writeBatch(db)
      for (const r of rows.slice(i, i + 450)) {
        if (r.student) {
          batch.set(doc(db, 'studentMeta', r.student.uid), { group: r.group, number: r.number, updatedAt: serverTimestamp(), by: state.admin.email })
          batch.delete(doc(db, 'roster', r.email)) // 예전에 미가입으로 등록된 기록 정리
        } else {
          batch.set(doc(db, 'roster', r.email), rosterDoc(r))
        }
      }
      await batch.commit()
    }
    const joined = rows.filter((r) => r.student).length
    $('roster-dialog').close()
    toast({
      icon: 'users',
      tone: 'green',
      title: `명부 ${rows.length}명을 등록했어요`,
      body: `바로 지정 ${joined}명 · 미가입 ${rows.length - joined}명은 첫 로그인 때 자동 지정`,
      duration: 6000,
    })
  } catch (err) {
    console.error(err)
    toast({
      icon: 'alert',
      tone: 'rose',
      title: '명부를 저장하지 못했어요',
      body: err?.code === 'permission-denied' ? 'firestore.rules에 roster 규칙이 추가됐어요. 규칙을 다시 게시해 주세요.' : authErrorMessage(err),
      duration: 9000,
    })
  } finally {
    button.disabled = false
  }
}

async function removeRosterEntry(email) {
  const p = state.roster.get(email)
  if (!p || !confirm(`명부에서 '${p.name || email}'(${email})을(를) 삭제할까요?`)) return
  try {
    await deleteDoc(doc(db, 'roster', email))
  } catch (err) {
    toast({ icon: 'alert', tone: 'rose', title: '삭제하지 못했어요', body: authErrorMessage(err) })
  }
}

// ---------- 출석부 CSV ----------

function exportAttendance() {
  const { classes, unassigned } = classData()
  const label = $('attend-date').selectedOptions[0]?.textContent ?? state.attendDate
  const rows = []
  for (const c of [...classes, ...(unassigned?.total ? [unassigned] : [])]) {
    for (const s of c.students) {
      const at = c.present.get(s.uid)
      rows.push([c.name || '반 미지정', s.number ?? '', s.name, s.email, at ? '출석' : '미출석', at ? new Date(at).toLocaleTimeString('ko-KR') : ''])
    }
    for (const p of c.pending ?? []) rows.push([c.name, p.number ?? '', p.name ?? '', p.email, '미가입', ''])
  }
  downloadCsv([['반', '번호', '이름', '이메일', `출석 (${state.attendDate})`, '첫 접속 시각'], ...rows], `python-lab-출석부_${state.attendDate}.csv`)
  toast({ icon: 'download', tone: 'green', title: `${label} 출석부를 내려받았어요`, body: `${rows.length}명` })
}

function downloadCsv(table, filename) {
  const csv = table.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n')
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

// ---------- 선택 도구 막대 ----------

function renderSelectBar() {
  const n = state.checked.size
  $('select-bar').hidden = n === 0 || state.tab !== 'students'
  $('select-bar-count').textContent = n
}

function selectBarAction(action) {
  const uids = [...state.checked]
  if (!uids.length) return
  if (action === 'message') return openBulkMessage()
  if (action === 'diagnose') return openDiagnosis()
  if (action === 'group') return openGroupDialog()
  if (action === 'nudge') return openNudgeDialog(uids)
  if (action === 'csv') return exportCsv(checkedStudents())
  if (action === 'clear') {
    state.checked.clear()
    renderTable()
  }
}

function subscribe() {
  let warned = false
  const onError = (err) => {
    console.error(err)
    setLive('error', err?.code === 'permission-denied' ? '권한 없음' : '연결 오류')
    if (warned) return
    warned = true
    const body =
      err?.code === 'permission-denied'
        ? `학생 기록을 읽을 권한이 없어요. Firestore에 admins/${state.admin.uid} 문서를 만들고, firestore.rules를 게시했는지 확인해 주세요.`
        : authErrorMessage(err)
    toast({ icon: 'alert', tone: 'rose', title: '데이터를 불러오지 못했어요', body, duration: 12000 })
  }
  let scheduled = false
  const rerender = () => {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(() => {
      scheduled = false
      renderAll()
    })
  }

  onSnapshot(
    collection(db, 'users'),
    (snap) => {
      state.raw.students = snap.docs.filter((d) => d.data().role !== 'admin').map(normalizeStudent)
      state.usersLoaded = true
      for (const uid of state.checked) if (!state.raw.students.some((s) => s.uid === uid)) state.checked.delete(uid)
      setLive('live', '실시간')
      applyPendingRoster()
      applyScope()
      callAlerts.update(state.raw.students)
      rerender()
    },
    onError,
  )
  // 반 · 번호 (교사 전용 컬렉션)
  onSnapshot(
    collection(db, 'studentMeta'),
    (snap) => {
      state.meta = new Map(snap.docs.map((d) => [d.id, { group: d.data().group ?? '', number: d.data().number ?? null }]))
      state.metaLoaded = true
      applyScope()
      rerender()
    },
    (err) => {
      console.warn('반·번호 정보를 불러오지 못했어요', err)
      if (err?.code === 'permission-denied')
        toast({ icon: 'alert', tone: 'orange', title: '반·번호 기능을 쓰려면 규칙을 다시 게시해 주세요', body: 'firestore.rules에 studentMeta 규칙이 추가됐어요.', duration: 9000 })
    },
  )
  // 명부 (아직 로그인하지 않은 학생, 교사 전용)
  onSnapshot(
    collection(db, 'roster'),
    (snap) => {
      state.roster = new Map(snap.docs.map((d) => [d.id, { email: d.id, ...d.data() }]))
      applyPendingRoster()
      rerender()
    },
    (err) => console.warn('명부를 불러오지 못했어요', err),
  )
  const since = Timestamp.fromMillis(startOfDay(Date.now() - 13 * DAY))
  onSnapshot(
    query(collection(db, 'logins'), where('at', '>=', since), orderBy('at', 'desc')),
    (snap) => {
      state.raw.logins = snap.docs.map((d) => ({ id: d.id, ...d.data(), at: toMillis(d.data().at) }))
      applyScope()
      rerender()
    },
    onError,
  )
  onSnapshot(
    query(collection(db, 'activity'), orderBy('at', 'desc'), limit(400)),
    (snap) => {
      state.raw.activity = snap.docs.map((d) => ({ id: d.id, ...d.data(), at: toMillis(d.data().at) }))
      applyScope()
      rerender()
    },
    onError,
  )
  // '학습 중'·'n분 전' 같은 시간 표시를 1분마다 갱신
  setInterval(rerender, 60000)
}

// =========================================================
// 이벤트
// =========================================================

document.addEventListener('click', (event) => {
  const t = event.target
  if (t.closest('.col-check')) {
    // 체크박스 칸을 누르면 상세 창을 열지 않고 선택만 바꿈
    const box = t.closest('.col-check').querySelector('input')
    if (t !== box) box.click()
    return
  }
  const uncheck = t.closest('[data-uncheck]')
  if (uncheck) {
    toggleCheck(uncheck.dataset.uncheck, false)
    renderTable()
    if (state.checked.size) renderRecipients()
    else $('msg-dialog').close()
    return
  }
  const bulkPreset = t.closest('[data-bulk-preset]')
  if (bulkPreset) {
    const ta = $('bulk-text')
    const text = MESSAGE_PRESETS[Number(bulkPreset.dataset.bulkPreset)]
    ta.value = (ta.value.trim() ? `${ta.value.trimEnd()}\n${text}` : text).slice(0, MESSAGE_MAX_LENGTH)
    updateBulkDraft()
    ta.focus()
    return
  }
  const resolve = t.closest('[data-resolve]')
  if (resolve) return resolveCall(resolve.dataset.resolve)
  const code = t.closest('[data-code]')
  if (code) return showCode(code.dataset.code)
  const chat = t.closest('[data-chat]')
  if (chat) return showChat(chat.dataset.chat)
  if (t.closest('[data-close-drawer]')) return closeStudent()
  if (t.closest('#note-save')) return saveNote()
  if (t.closest('[data-eval-copy]')) return copyEvaluation()
  if (t.closest('[data-eval-note]')) return addEvaluationToNote()
  if (t.closest('#msg-send')) return sendMessage()
  const del = t.closest('[data-msg-delete]')
  if (del) return deleteMessage(del.dataset.msgDelete)
  const preset = t.closest('[data-preset]')
  if (preset) {
    const ta = $('msg-text')
    const text = MESSAGE_PRESETS[Number(preset.dataset.preset)]
    ta.value = (ta.value.trim() ? `${ta.value.trimEnd()}\n${text}` : text).slice(0, MESSAGE_MAX_LENGTH)
    updateMessageDraft(ta.value)
    ta.focus()
    return
  }
  const message = t.closest('[data-message]')
  if (message) return openStudent(message.dataset.message, { focusMessage: true })
  const filter = t.closest('[data-filter]')
  if (filter) {
    state.filter = filter.dataset.filter
    renderFilters()
    renderTable()
    return
  }
  const feed = t.closest('[data-feed]')
  if (feed) {
    state.feed = feed.dataset.feed
    renderFeed()
    return
  }
  const open = t.closest('[data-open]')
  if (open) openStudent(open.dataset.open)
})

document.addEventListener('input', (event) => {
  if (event.target.id === 'msg-text') updateMessageDraft(event.target.value)
  if (event.target.id === 'bulk-text') updateBulkDraft()
})

document.addEventListener('change', (event) => {
  const t = event.target
  if (t.id === 'check-all') return toggleCheckAll(t.checked)
  if (t.dataset.check) toggleCheck(t.dataset.check, t.checked)
})

document.addEventListener('keydown', (event) => {
  if (event.target.id === 'msg-text' && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    sendMessage()
    return
  }
  if (event.target.id === 'bulk-text' && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    sendBulkMessage()
    return
  }
  if (event.key === 'Enter' && event.target.matches?.('tr[data-open]')) openStudent(event.target.dataset.open)
  if (event.key === 'Escape' && state.selected && !$('view-dialog').open && !$('msg-dialog').open) closeStudent()
})

$('drawer-backdrop').addEventListener('click', closeStudent)
$('student-search').addEventListener('input', (e) => {
  state.search = e.target.value
  renderTable()
})
$('student-sort').addEventListener('change', (e) => {
  state.sort = e.target.value
  renderTable()
})
$('export-csv').addEventListener('click', exportCsv)
$('bulk-message').addEventListener('click', openBulkMessage)
$('bulk-diagnose').addEventListener('click', () => openDiagnosis())

// ---------- 탭 · 반 선택 · 호출 알림 ----------
document.querySelectorAll('.admin-tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)))
$('class-filter').addEventListener('change', (e) => {
  state.classFilter = e.target.value
  save('adminClass', state.classFilter)
  state.checked.clear()
  applyScope()
  renderAll()
})
$('alert-toggle').addEventListener('click', async () => {
  await callAlerts.setEnabled(!callAlerts.isEnabled())
  renderAlertToggle()
  toast({
    icon: 'bell-ring',
    tone: callAlerts.isEnabled() ? 'green' : 'muted',
    title: callAlerts.isEnabled() ? '호출 알림을 켰어요' : '호출 알림을 껐어요',
    body: callAlerts.isEnabled() ? '학생이 호출하면 소리와 알림으로 알려 드려요.' : '탭 제목의 호출 수 표시는 계속돼요.',
  })
})

// ---------- 실시간 수업 현황판 ----------
$('board-sort').addEventListener('change', (e) => {
  state.boardSort = e.target.value
  save('adminBoardSort', state.boardSort)
  renderBoardSection()
})
$('board-fullscreen').addEventListener('click', toggleBoardFullscreen)
document.addEventListener('fullscreenchange', () => {
  const on = document.fullscreenElement === $('board-card')
  $('board-card').classList.toggle('is-fullscreen', on)
  $('board-fullscreen').querySelector('span').textContent = on ? '전체 화면 끝내기' : '전체 화면'
})
$('board-card').addEventListener(
  'click',
  async (e) => {
    const t = e.target
    const filter = t.closest('[data-board-filter]')
    if (filter) {
      state.boardFilter = filter.dataset.boardFilter
      return renderBoardSection()
    }
    // 학생 상세 패널은 전체 화면 밖에 있으므로 전체 화면을 먼저 끝냄
    if (document.fullscreenElement && t.closest('[data-open], [data-seat-message]')) await document.exitFullscreen().catch(() => {})
    const message = t.closest('[data-seat-message]')
    if (message) return openStudent(message.dataset.seatMessage, { focusMessage: true })
    const diagnose = t.closest('[data-seat-diagnose]')
    if (diagnose) return openDiagnosis([diagnose.dataset.seatDiagnose])
    const nudge = t.closest('[data-seat-nudge]')
    if (nudge) {
      nudge.disabled = true
      return sendNudge([nudge.dataset.seatNudge], 'hammer')
    }
  },
  true,
)

// ---------- 집중 순찰 · 주의 환기 이벤트 ----------
document.querySelector('.patrol-card').addEventListener('click', (e) => {
  const t = e.target
  const quick = t.closest('[data-nudge-quick]')
  if (quick) {
    quick.disabled = true
    return sendNudge([quick.dataset.nudgeQuick], 'hammer')
  }
  const pick = t.closest('[data-nudge-pick]')
  if (pick) return openNudgeDialog([pick.dataset.nudgePick])
  const message = t.closest('[data-seat-message]')
  if (message) return openStudent(message.dataset.seatMessage, { focusMessage: true })
  const snooze = t.closest('[data-patrol-snooze]')
  if (snooze) {
    const minutes = patrolSettings.get().snoozeMin
    state.patrolSnooze.set(snooze.dataset.patrolSnooze, Date.now() + minutes * 60000)
    renderPatrol()
    renderNav()
    toast({ icon: 'circle-check', tone: 'green', title: `${minutes}분 동안 순찰 목록에서 숨겼어요` })
    return
  }
  const strength = t.closest('[data-patrol-strength]')
  if (strength) {
    patrolSettings.setSensitivity(strength.dataset.patrolStrength)
    return
  }
  if (t.closest('#patrol-settings-open')) {
    patrolSettings.open()
  }
})
$('patrol-nudge-all').addEventListener('click', () => {
  const uids = patrolResults()
    .results.filter((r) => r.level === 'high')
    .map((r) => r.s.uid)
  openNudgeDialog(uids)
})
$('patrol-alert').addEventListener('click', () => {
  state.patrolAlert = !state.patrolAlert
  save('adminPatrolAlert', state.patrolAlert)
  renderPatrolAlert()
})
$('nudge-dialog').addEventListener('click', (e) => {
  const t = e.target
  if (t === e.currentTarget || t.closest('[data-close]')) return $('nudge-dialog').close()
  const type = t.closest('[data-nudge-type]')
  if (type) {
    state.nudgeType = type.dataset.nudgeType
    renderNudgeTypes()
    return
  }
  if (t.closest('#nudge-preview')) {
    $('nudge-dialog').close()
    previewNudge({ type: state.nudgeType, text: $('nudge-text').value.trim(), fromName: state.admin.name })
    // 미리보기를 닫으면 이벤트 창으로 돌아옴
    const reopen = () => {
      if (!document.querySelector('.nudge-overlay')) {
        $('nudge-dialog').showModal()
        return
      }
      setTimeout(reopen, 300)
    }
    setTimeout(reopen, 600)
  }
})
$('nudge-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const send = $('nudge-send')
  send.disabled = true
  const ok = await sendNudge(state.nudgeTarget, state.nudgeType, $('nudge-text').value)
  send.disabled = false
  if (ok) $('nudge-dialog').close()
})

// ---------- 수업 현황: 추천 조치 ----------
$('pulse').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rec]')
  if (b) runRecommendation(Number(b.dataset.rec))
})

// ---------- 반 관리 · 출석부 · 명부 ----------
$('class-grid').addEventListener('click', (e) => {
  const t = e.target
  const remove = t.closest('[data-roster-remove]')
  if (remove) return removeRosterEntry(remove.dataset.rosterRemove)
  const action = t.closest('[data-class-action]')
  if (action) classAction(action.dataset.classAction, action.closest('[data-class]')?.dataset.class ?? '')
})
document.addEventListener(
  'toggle',
  (e) => {
    const d = e.target
    if (!d.matches?.('[data-class-roster]')) return
    state.openClasses ??= new Set()
    if (d.open) state.openClasses.add(d.dataset.classRoster)
    else state.openClasses.delete(d.dataset.classRoster)
  },
  true,
)
$('attend-date').addEventListener('change', (e) => {
  state.attendDate = e.target.value
  renderClasses()
})
$('attend-csv').addEventListener('click', exportAttendance)
$('roster-open').addEventListener('click', openRoster)
$('roster-text').addEventListener('input', renderRosterPreview)
$('roster-form').addEventListener('submit', (e) => {
  e.preventDefault()
  saveRoster()
})
$('roster-dialog').addEventListener('click', (e) => {
  if (e.target === e.currentTarget || e.target.closest('[data-close]')) $('roster-dialog').close()
})
$('class-edit-form').addEventListener('submit', (e) => {
  e.preventDefault()
  renameClass()
})
$('class-edit-dialog').addEventListener('click', (e) => {
  if (e.target === e.currentTarget || e.target.closest('[data-close]')) $('class-edit-dialog').close()
})

// ---------- 선택 도구 막대 · 학생 상세 이동 ----------
$('select-bar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sel]')
  if (b) selectBarAction(b.dataset.sel)
})
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-drawer-go]')
  if (go?.dataset.drawerGo) openStudent(go.dataset.drawerGo)
})
document.addEventListener('keydown', (e) => {
  if (!state.selected || document.querySelector('dialog[open]')) return
  if (e.target.closest?.('input, textarea, select, [contenteditable]')) return
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  const { prev, next } = drawerNeighbors(state.selected)
  const target = e.key === 'ArrowLeft' ? prev : next
  if (target) {
    e.preventDefault()
    openStudent(target.uid)
  }
})

// ---------- 반 · 번호 지정 ----------
$('bulk-group').addEventListener('click', openGroupDialog)
$('group-form').addEventListener('submit', (e) => {
  e.preventDefault()
  saveGroups()
})
;['group-name', 'group-auto-number', 'group-start'].forEach((id) => $(id).addEventListener('input', renderGroupPreview))
$('group-dialog').addEventListener('click', (e) => {
  if (e.target === e.currentTarget || e.target.closest('[data-close]')) $('group-dialog').close()
})
document.addEventListener('submit', (e) => {
  const form = e.target.closest?.('[data-group-form]')
  if (!form) return
  e.preventDefault()
  saveStudentGroup(form.dataset.groupForm)
})
$('dx-dialog').addEventListener('click', (e) => {
  const t = e.target
  if (t === e.currentTarget || t.closest('[data-close]')) return $('dx-dialog').close()
  const log = t.closest('[data-dx-log]')
  if (log) {
    const key = `${dxState.current}:${log.dataset.dxLog}`
    if (dxState.openLogs.has(key)) dxState.openLogs.delete(key)
    else dxState.openLogs.add(key)
    return renderDiagnosis()
  }
  const logAll = t.closest('[data-dx-log-all]')
  if (logAll) {
    const s = state.students.find((x) => x.uid === dxState.current)
    if (!s) return
    for (const id of Object.keys(s.progress ?? {})) {
      if (!Array.isArray(s.progress[id]?.chat) || !s.progress[id].chat.length) continue
      if (logAll.dataset.dxLogAll === 'open') dxState.openLogs.add(`${s.uid}:${id}`)
      else dxState.openLogs.delete(`${s.uid}:${id}`)
    }
    return renderDiagnosis()
  }
  const tab = t.closest('[data-dx-tab]')
  if (tab) {
    dxState.current = tab.dataset.dxTab
    renderDiagnosis()
    $('dx-dialog').querySelector('.dx-detail')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    return
  }
  const copy = t.closest('[data-dx-copy]')
  if (copy) return copyDiagnosis([copy.dataset.dxCopy])
  if (t.closest('[data-dx-copy-all]')) return copyDiagnosis(dxState.uids)
  const open = t.closest('[data-dx-open]')
  if (open) {
    $('dx-dialog').close()
    openStudent(open.dataset.dxOpen)
  }
})
$('msg-form').addEventListener('submit', (e) => {
  e.preventDefault()
  sendBulkMessage()
})
$('msg-dialog').addEventListener('click', (e) => {
  if (e.target === e.currentTarget || e.target.closest('[data-close]')) $('msg-dialog').close()
})
$('view-dialog').addEventListener('click', (e) => {
  if (e.target === e.currentTarget || e.target.closest('[data-close]')) $('view-dialog').close()
})
$('theme-toggle').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark'
    : window.matchMedia('(prefers-color-scheme: dark)').matches
  document.documentElement.dataset.theme = dark ? 'light' : 'dark'
  save('theme', document.documentElement.dataset.theme)
})
$('admin-logout').addEventListener('click', async () => {
  try {
    sessionStorage.removeItem('pylab:session:admin')
  } catch {
    /* 무시 */
  }
  await logout()
  location.replace('/')
})

// =========================================================
// 로그인 · 권한 확인
// =========================================================

const auth = { screen: $('auth-screen'), status: $('auth-status'), statusText: $('auth-status-text'), login: $('google-login'), error: $('auth-error') }

function showLogin(message = '') {
  auth.screen.hidden = false
  $('admin').hidden = true
  auth.status.hidden = true
  auth.login.hidden = false
  auth.login.disabled = false
  auth.error.hidden = !message
  auth.error.innerHTML = message
}

auth.login.addEventListener('click', async () => {
  auth.login.disabled = true
  try {
    await signInWithGoogle()
  } catch (err) {
    showLogin(esc(authErrorMessage(err)))
  }
})

function startDashboard(user) {
  state.admin = { uid: user.uid, email: normalizeEmail(user.email), name: displayNameOf(user) }
  $('admin-name').textContent = state.admin.name
  $('admin-avatar').textContent = state.admin.name.slice(0, 1)
  $('admin-date').textContent = new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })
  $('admin-course').textContent = `${COURSE.title} · ${COURSE.subtitle} · 총 ${LESSONS.length}차시`
  auth.screen.hidden = true
  $('admin').hidden = false
  if (isNewSession(user.uid, 'admin')) recordLogin(user, 'admin')
  setTab(state.tab)
  renderAlertToggle()
  renderPatrolAlert()
  renderAll()
  subscribe()
  tutorAdmin.subscribe()
  patrolSettings.loadRemote()
}

const theme = load('theme', null)
if (theme) document.documentElement.dataset.theme = theme

if (!isFirebaseConfigured) {
  auth.status.hidden = true
  auth.error.hidden = false
  auth.error.textContent = 'Firebase 설정이 필요해요. .env.local에 VITE_FIREBASE_* 값을 입력한 뒤 개발 서버를 재시작해 주세요.'
} else {
  let started = false
  watchAuth(async (user) => {
    if (!user) {
      if (started) location.reload()
      showLogin()
      return
    }
    if (started) return
    auth.status.hidden = false
    auth.statusText.textContent = '관리자 권한을 확인하는 중…'
    auth.login.hidden = true
    if (!(await checkAdmin(user))) {
      showLogin(
        `<b>${esc(user.email)}</b> 계정은 관리자로 등록되어 있지 않아요.<br />Firestore의 <code>admins</code> 컬렉션에 이 이메일을 문서 ID로 추가해야 해요.<br /><a href="/">학생 화면으로 이동</a> · <button type="button" class="link" id="switch-account">다른 계정으로 로그인</button>`,
      )
      $('switch-account')?.addEventListener('click', () => logout())
      return
    }
    started = true
    startDashboard(user)
  })
}
