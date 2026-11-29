// 교사 모니터링 페이지(teacherMonitor.html)
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import '@fontsource/jetbrains-mono/400.css'
import './styles.css'
import './admin.css'

import {
  Timestamp,
  collection,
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
import { toast } from './ui.js'
import { load, save } from './storage.js'

mountIconSprite()

const $ = (id) => document.getElementById(id)
const esc = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const DAY = 86400000
const state = {
  admin: null,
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

function renderAll() {
  renderKpis()
  renderHelp()
  renderLoginChart()
  renderLessonStats()
  renderFeed()
  renderFilters()
  renderTable()
  if (state.selected) renderDrawer()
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
  const list = state.students.filter((s) => filter.test(s) && (!q || s.name.toLowerCase().includes(q) || s.email.includes(q)))
  const sorters = {
    active: (a, b) => b.lastActive - a.lastActive,
    name: (a, b) => a.name.localeCompare(b.name, 'ko'),
    'progress-desc': (a, b) => b.doneCount - a.doneCount || b.xp - a.xp,
    'progress-asc': (a, b) => a.doneCount - b.doneCount || a.xp - b.xp,
    xp: (a, b) => b.xp - a.xp,
  }
  return list.sort(sorters[state.sort] ?? sorters.active)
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
              <td><div class="st-name">${avatar(s)}<div><b>${esc(s.name)}</b><small>${esc(s.email)}</small></div></div></td>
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
    : `<tr><td colspan="11"><div class="empty">${icon('users')}<p>${state.students.length ? '조건에 맞는 학생이 없어요.' : '아직 로그인한 학생이 없어요.<br />학생이 Google 계정으로 로그인하면 자동으로 추가돼요.'}</p></div></td></tr>`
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
  const unreadMsgs = msgs ? msgs.filter((m) => !m.readAt).length : 0
  body.innerHTML = `
    <header class="drawer-head">
      ${avatar(s, 'avatar-lg')}
      <div class="drawer-title">
        <h2>${esc(s.name)}</h2>
        <p>${esc(s.email)}</p>
        <span class="chip tone-${st.tone}">${icon(st.icon, 'icon icon-xs')}${st.label}</span>
      </div>
      <button class="icon-btn" type="button" data-close-drawer aria-label="닫기">${icon('x')}</button>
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

function exportCsv() {
  const header = ['이름', '이메일', '상태', '완료 미션', '진도율(%)', '현재 차시', '레벨', 'XP', '연속 학습(일)', '실행 횟수', 'AI 질문', '힌트', '로그인 횟수', '최근 활동', ...LESSONS.map((l, i) => `${i + 1}차시`)]
  const rows = visibleStudents().map((s) => [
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
      state.students = snap.docs.filter((d) => d.data().role !== 'admin').map(normalizeStudent)
      for (const uid of state.checked) if (!state.students.some((s) => s.uid === uid)) state.checked.delete(uid)
      setLive('live', '실시간')
      rerender()
    },
    onError,
  )
  const since = Timestamp.fromMillis(startOfDay(Date.now() - 13 * DAY))
  onSnapshot(
    query(collection(db, 'logins'), where('at', '>=', since), orderBy('at', 'desc')),
    (snap) => {
      state.logins = snap.docs.map((d) => ({ id: d.id, ...d.data(), at: toMillis(d.data().at) }))
      rerender()
    },
    onError,
  )
  onSnapshot(
    query(collection(db, 'activity'), orderBy('at', 'desc'), limit(400)),
    (snap) => {
      state.activity = snap.docs.map((d) => ({ id: d.id, ...d.data(), at: toMillis(d.data().at) }))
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
  renderAll()
  subscribe()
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
