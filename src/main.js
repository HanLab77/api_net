// 학생 학습 화면 (index.js가 로그인을 확인한 뒤 불러옵니다. 글꼴·스타일도 index.js에서 불러옴)
import { mountIconSprite, icon } from './icons.js'
import { RUN_TIMEOUT_MS } from './config.js'
import { COURSE, LESSONS, UNITS, learnedConcepts, lessonsOfUnit, unitOf } from './data/lessons.js'
import { createEditor } from './editor.js'
import { createConsole } from './console.js'
import { createRunner } from './python/runner.js'
import { createTutor } from './tutor/tutor.js'
import { renderMarkdown } from './markdown.js'
import { createGame } from './game.js'
import { renderDashboard } from './dashboard.js'
import { burst, celebrate, setupPopover, toast } from './ui.js'
import { load, onRemoteChange, save } from './storage.js'
import { logActivity } from './activity.js'

mountIconSprite()

const $ = (id) => document.getElementById(id)
const els = {
  app: $('app'),
  sidebar: $('sidebar'),
  sidebarToggle: $('sidebar-toggle'),
  backdrop: $('backdrop'),
  curriculum: $('curriculum'),
  sideProgress: $('side-progress-text'),
  sideLevel: $('side-level'),
  topbarTitle: $('topbar-title'),
  runtime: $('runtime'),
  runtimeText: $('runtime-text'),
  teacherBadge: $('teacher-badge'),
  streakCount: $('streak-count'),
  streakPill: $('streak-pill'),
  xpCount: $('xp-count'),
  xpPill: $('xp-pill'),
  notifButton: $('notif-button'),
  notifPanel: $('notif-panel'),
  notifDot: $('notif-dot'),
  notifList: $('notif-list'),
  themeToggle: $('theme-toggle'),
  profileButton: $('profile-button'),
  profilePanel: $('profile-panel'),
  profileCard: $('profile-card'),
  profileNameInput: $('profile-name-input'),
  avatar: $('avatar'),
  profileName: $('profile-name'),
  profileLevel: $('profile-level'),
  dashboard: $('view-dashboard'),
  lessonPicker: $('lesson-picker'),
  lessonMenu: $('lesson-menu'),
  lessonUnitIcon: $('lesson-unit-icon'),
  lessonPickerTitle: $('lesson-picker-title'),
  lessonMinutes: $('lesson-minutes'),
  lessonXp: $('lesson-xp'),
  problemNumber: $('problem-number'),
  problemDone: $('problem-done'),
  problemTitle: $('problem-title'),
  problemGoal: $('problem-goal'),
  problemBody: $('problem-body'),
  problemMission: $('problem-mission'),
  missionCard: $('mission-card'),
  missionReward: $('mission-reward'),
  missionFoot: $('mission-foot'),
  problemExamples: $('problem-examples'),
  problemConcepts: $('problem-concepts'),
  prev: $('prev-lesson'),
  next: $('next-lesson'),
  work: $('work'),
  editorCard: $('editor-card'),
  saveState: $('save-state'),
  resetCode: $('reset-code'),
  run: $('run-button'),
  runLabel: $('run-label'),
  grade: $('grade-button'),
  splitter: $('splitter'),
  console: $('console'),
  runMeta: $('run-meta'),
  clearConsole: $('clear-console'),
  stdin: $('stdin'),
  stdinCard: $('stdin-card'),
}

const esc = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// =========================================================
// 학습 기록 (브라우저 localStorage, 기존 구조 유지)
// =========================================================

const progress = load('progress', {})
let teacherCall = load('teacherCall', null) // { lessonId } | null
let index = clampIndex(load('lesson', 0))
let view = 'dashboard'
const lastRunText = {} // 차시별 최근 실행 결과 요약 (튜터에게 전달)
const lastRunCode = {} // 차시별 최근 실행·채점 당시의 코드 (실행 후 코드가 바뀌었는지 튜터에게 알림)

function clampIndex(i) {
  return Math.min(Math.max(Number(i) || 0, 0), LESSONS.length - 1)
}

const RECORD_DEFAULTS = { done: false, code: null, stdin: null, hintLevel: 0, hintMark: null, askCount: 0, stuck: 0, runCount: 0, gradeCount: 0, chat: [] }
const initialized = new Set()

/** 차시별 학습 기록. 항상 같은 객체를 돌려주므로 직접 수정한 뒤 persist()로 저장합니다. */
function record(lessonId = LESSONS[index].id) {
  if (!initialized.has(lessonId)) {
    progress[lessonId] = { ...RECORD_DEFAULTS, ...progress[lessonId] }
    initialized.add(lessonId)
  }
  return progress[lessonId]
}

function persist() {
  save('progress', progress)
}

let saveTimer = 0
function persistSoon() {
  els.saveState.textContent = '저장 중…'
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    persist()
    els.saveState.textContent = '자동 저장됨'
  }, 400)
}

const lesson = () => LESSONS[index]
const doneCount = () => LESSONS.filter((l) => progress[l.id]?.done).length

// =========================================================
// 게이미피케이션
// =========================================================

const game = createGame({
  onEvent(event) {
    if (event.type === 'xp') {
      bumpXp(event.amount)
      if (event.amount >= 10) toast({ icon: 'zap', tone: 'indigo', title: `+${event.amount} XP`, body: event.reason })
    } else if (event.type === 'badge') {
      toast({ icon: event.badge.icon, tone: event.badge.tone, title: `배지 획득 · ${event.badge.name}`, body: event.badge.desc, duration: 4200 })
      burst()
    } else if (event.type === 'daily') {
      toast({ icon: 'party', tone: 'green', title: '오늘의 학습 목표 달성!', body: '보너스 경험치를 받았어요.', duration: 4200 })
      burst()
    } else if (event.type === 'level') {
      setTimeout(
        () =>
          celebrate({
            icon: 'trophy',
            tone: 'purple',
            eyebrow: 'LEVEL UP',
            title: `레벨 ${event.level} 달성!`,
            body: `'${event.title}' 칭호를 얻었어요. 다음 레벨을 향해 계속 도전해 보세요!`,
          }),
        600,
      )
    }
    renderChrome()
  },
})

function bumpXp(amount) {
  els.xpPill.classList.remove('is-bump')
  void els.xpPill.offsetWidth
  els.xpPill.classList.add('is-bump')
  const float = document.createElement('span')
  float.className = 'xp-float'
  float.textContent = `+${amount}`
  els.xpPill.append(float)
  setTimeout(() => float.remove(), 1200)
}

// =========================================================
// 에디터 · 콘솔 · 파이썬 실행기 · 튜터 (기존 기능)
// =========================================================

const editor = createEditor({
  parent: $('editor'),
  onChange(code) {
    record().code = code
    persistSoon()
  },
  onRun: () => toggleRun(),
  onGrade: () => grade(),
})

const output = createConsole(els.console)

let pythonReady = false
const runner = createRunner({
  onStatus(state, detail) {
    pythonReady = state === 'ready'
    els.runtime.dataset.state = state
    els.runtimeText.textContent =
      state === 'ready' ? 'Python 준비됨' : state === 'loading' ? 'Python 준비 중…' : 'Python 로드 실패'
    els.runtime.title = state === 'error' ? detail : '브라우저 안에서 동작하는 파이썬(Pyodide)'
  },
})

const tutor = createTutor({
  getContext: () => ({
    lesson: lesson(),
    lessonNumber: index + 1,
    learned: learnedConcepts(index),
    code: editor.getCode(),
    lastRun: lastRunText[lesson().id],
    lastRunStale: lastRunCode[lesson().id] != null && lastRunCode[lesson().id] !== editor.getCode(),
    record: record(),
    teacherCalled: teacherCall?.lessonId === lesson().id,
  }),
  persist,
  onCallTeacher: () => setTeacherCall(teacherCall?.lessonId === lesson().id ? null : lesson().id),
  onAnswered: () => {
    game.recordAsk()
    logActivity('ask', { lessonId: lesson().id, lessonTitle: lesson().title })
  },
})

// =========================================================
// 공통 화면: 사이드바 · 상단 바 · 프로필 · 알림
// =========================================================

function lessonListHTML({ compact = false } = {}) {
  return UNITS.map((u, ui) => {
    const list = lessonsOfUnit(u.id)
    const d = list.filter((l) => progress[l.id]?.done).length
    return `
      <div class="cur-unit tone-${u.tone}">
        <div class="cur-unit-head">
          <span class="cur-unit-icon">${icon(u.icon)}</span>
          <span class="cur-unit-title"><small>UNIT ${ui + 1}</small>${esc(u.title)}</span>
          <span class="cur-unit-count">${d}/${list.length}</span>
        </div>
        <ul class="cur-lessons">
          ${list
            .map((l) => {
              const i = LESSONS.indexOf(l)
              const done = progress[l.id]?.done
              const current = view === 'learn' && i === index
              return `
                <li>
                  <button type="button" class="cur-lesson ${done ? 'is-done' : ''}" data-lesson-index="${i}" ${current ? 'aria-current="page"' : ''}>
                    <span class="cur-dot">${done ? icon('check') : i + 1}</span>
                    <span class="cur-title">${esc(l.title)}</span>
                    ${compact ? '' : `<span class="cur-xp">${done ? '' : `${l.xp}`}</span>`}
                  </button>
                </li>`
            })
            .join('')}
        </ul>
      </div>`
  }).join('')
}

function renderSidebar() {
  els.curriculum.innerHTML = lessonListHTML()
  els.sideProgress.textContent = `${doneCount()}/${LESSONS.length}`
  document.querySelectorAll('[data-view-link]').forEach((a) => {
    if (a.dataset.viewLink === view) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  })
  const lv = game.level()
  els.sideLevel.innerHTML = `
    <div class="side-level-row">
      <span class="side-level-badge" title="레벨 ${lv.level}">${lv.level}</span>
      <div class="side-level-text">
        <b>Lv.${lv.level} ${esc(lv.title)}</b>
        <small>${lv.current} / ${lv.need} XP</small>
      </div>
    </div>
    <div class="bar tone-purple"><div class="bar-fill" style="width:${Math.round(lv.progress * 100)}%"></div></div>`
}

function renderTopbar() {
  if (view === 'dashboard') {
    els.topbarTitle.innerHTML = `<h1>대시보드</h1><p>${esc(COURSE.title)} · ${esc(COURSE.subtitle)}</p>`
  } else {
    const unit = unitOf(lesson())
    els.topbarTitle.innerHTML = `
      <h1>학습하기</h1>
      <p><span class="crumb tone-${unit.tone}">${esc(unit.title)}</span>${index + 1}차시 · ${esc(lesson().title)}</p>`
  }
}

function renderChrome() {
  const lv = game.level()
  const name = game.state.profile.name || '학생'
  els.streakCount.textContent = game.streak()
  els.streakPill.classList.toggle('is-active', game.studiedToday())
  els.xpCount.textContent = game.state.xp.toLocaleString('ko-KR')
  els.avatar.textContent = name.slice(0, 1)
  els.profileName.textContent = name
  els.profileLevel.textContent = `Lv.${lv.level} ${lv.title}`
  els.notifDot.hidden = game.unreadCount() === 0
  renderSidebar()
  renderTopbar()
  if (view === 'dashboard') renderDashboard(els.dashboard, { progress, game })
}

function renderProfileCard() {
  const lv = game.level()
  const name = game.state.profile.name || '학생'
  els.profileCard.innerHTML = `
    <div class="profile-card-top">
      <span class="avatar avatar-lg">${esc(name.slice(0, 1))}</span>
      <div><b>${esc(name)}</b><small>Lv.${lv.level} · ${esc(lv.title)}</small></div>
    </div>
    <div class="bar tone-purple"><div class="bar-fill" style="width:${Math.round(lv.progress * 100)}%"></div></div>
    <p class="profile-xp">다음 레벨까지 ${lv.need - lv.current} XP</p>
    <dl class="profile-stats">
      <div><dt>${icon('zap')}경험치</dt><dd>${game.state.xp.toLocaleString('ko-KR')}</dd></div>
      <div><dt>${icon('flame')}연속</dt><dd>${game.streak()}일</dd></div>
      <div><dt>${icon('award')}배지</dt><dd>${Object.keys(game.state.badges).length}개</dd></div>
    </dl>`
  els.profileNameInput.value = game.state.profile.name
}

function renderNotifications() {
  const items = game.state.notifications
  els.notifList.innerHTML = items.length
    ? items
        .map(
          (n) => `
          <li class="notif-item ${n.read ? '' : 'is-unread'}">
            <span class="notif-icon tone-${n.tone}">${icon(n.icon)}</span>
            <div><b>${esc(n.title)}</b><p>${esc(n.body)}</p><time>${timeAgo(n.at)}</time></div>
          </li>`,
        )
        .join('')
    : `<li class="notif-empty">${icon('bell')}<p>아직 알림이 없어요.<br />미션을 완료하면 성취 소식이 여기에 쌓여요.</p></li>`
  game.markAllRead()
  els.notifDot.hidden = true
}

function timeAgo(at) {
  const s = Math.floor((Date.now() - at) / 1000)
  if (s < 60) return '방금 전'
  if (s < 3600) return `${Math.floor(s / 60)}분 전`
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`
  return new Date(at).toLocaleDateString('ko-KR')
}

// =========================================================
// 화면 전환 (#/dashboard, #/learn/<차시 id>)
// =========================================================

function route() {
  const [, page, id] = location.hash.split('/')
  if (page === 'learn') {
    const i = LESSONS.findIndex((l) => l.id === id)
    showLearn(i === -1 ? index : i)
  } else {
    showDashboard()
  }
}

function setView(next) {
  view = next
  els.app.dataset.view = next
  applySidebarMode()
  closeDrawer()
  document.querySelector('.main').scrollTop = 0
}

function showDashboard() {
  setView('dashboard')
  renderChrome()
  document.title = '대시보드 · Python Lab'
}

function showLearn(i) {
  const changed = i !== index || view !== 'learn'
  if (busyRun && i !== index) runner.stop()
  if (i !== index || !openedOnce) openLesson(i)
  setView('learn')
  renderChrome()
  if (changed) {
    game.visit(lesson().id)
    logActivity('visit', { lessonId: lesson().id, lessonTitle: lesson().title })
  }
  document.title = `${index + 1}차시 ${lesson().title} · Python Lab`
}

const goLesson = (i) => {
  location.hash = `#/learn/${LESSONS[clampIndex(i)].id}`
}

// =========================================================
// 학습 화면
// =========================================================

let openedOnce = false

function openLesson(i) {
  openedOnce = true
  index = clampIndex(i)
  save('lesson', index)
  const rec = record()
  editor.setCode(rec.code ?? lesson().starter)
  els.stdin.value = rec.stdin ?? lesson().tests[0].stdin
  els.stdinCard.classList.remove('is-attention')
  renderLesson()
  showConsolePlaceholder()
  tutor.render()
  renderTeacherBadge()
}

function renderLesson() {
  const item = lesson()
  const unit = unitOf(item)
  const unitNo = UNITS.indexOf(unit) + 1
  const rec = record()

  els.lessonUnitIcon.className = `unit-icon tone-${unit.tone}`
  els.lessonUnitIcon.innerHTML = icon(unit.icon)
  els.problemNumber.textContent = `UNIT ${unitNo} · ${unit.title} · ${index + 1}차시`
  els.lessonPickerTitle.textContent = item.title
  els.lessonMinutes.innerHTML = `${icon('clock')}${item.minutes}분`
  els.lessonXp.innerHTML = `${icon('zap')}${rec.done ? `${item.xp} XP 획득` : `+${item.xp} XP`}`
  els.problemDone.hidden = !rec.done

  els.problemTitle.textContent = item.title
  els.problemGoal.textContent = item.goal
  els.problemBody.innerHTML = renderMarkdown(item.concept)
  els.problemMission.innerHTML = renderMarkdown(item.mission)
  renderMissionState()

  const example = item.tests[0]
  els.problemExamples.innerHTML = `
    ${example.stdin ? `<figure class="example"><figcaption>${icon('keyboard')}입력 예시</figcaption><pre></pre></figure>` : ''}
    <figure class="example"><figcaption>${icon('terminal')}출력 예시</figcaption><pre></pre></figure>`
  const pres = els.problemExamples.querySelectorAll('pre')
  if (example.stdin) pres[0].textContent = example.stdin
  pres[pres.length - 1].textContent = example.expected

  els.problemConcepts.replaceChildren(
    ...item.concepts.map((c) => {
      const li = document.createElement('li')
      li.textContent = c
      return li
    }),
  )

  els.prev.disabled = index === 0
  els.next.disabled = index === LESSONS.length - 1
  els.lessonMenu.innerHTML = lessonListHTML({ compact: true })
  document.querySelector('.problem-scroll').scrollTop = 0
}

function renderMissionState() {
  const item = lesson()
  const rec = record()
  els.missionCard.classList.toggle('is-done', rec.done)
  els.missionReward.innerHTML = rec.done ? `${icon('circle-check')}완료 · ${item.xp} XP` : `${icon('zap')}+${item.xp} XP`
  els.missionFoot.innerHTML = rec.done
    ? `${icon('trophy')}<span>미션을 완료했어요! 다른 방법으로도 풀어 보세요.</span>`
    : `${icon('clipboard')}<span>테스트 ${item.tests.length}개로 채점해요 · <b>채점</b> 버튼을 눌러 제출하세요</span>`
}

function showConsolePlaceholder() {
  output.clear()
  els.runMeta.textContent = ''
  const p = document.createElement('div')
  p.className = 'console-placeholder'
  p.innerHTML = `
    <span class="console-placeholder-icon">${icon('play')}</span>
    <span><b>실행</b> <kbd>Ctrl</kbd>+<kbd>Enter</kbd> 결과가 여기에 표시돼요<br /><b>채점</b> <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Enter</kbd> 미션 통과 여부를 확인해요</span>`
  els.console.append(p)
}

// =========================================================
// 실행 · 채점 (기존 기능 + 경험치 연동)
// =========================================================

let busyRun = null // 'run' | 'grade' | null

function setBusy(mode) {
  busyRun = mode
  els.app.dataset.running = mode ?? ''
  els.runLabel.textContent = mode ? '중지' : '실행'
  els.run.title = mode ? '실행 중지' : '실행 (Ctrl+Enter)'
  els.run.classList.toggle('is-running', Boolean(mode))
  els.grade.disabled = Boolean(mode)
  els.resetCode.disabled = Boolean(mode)
}

function toggleRun() {
  if (busyRun) runner.stop()
  else run()
}

function waitingNotice() {
  if (pythonReady) return
  els.runMeta.textContent = 'Python 준비 중…'
  output.append(notice('info', '처음 실행할 때는 파이썬 실행 환경을 불러오느라 몇 초 걸릴 수 있어요.'))
}

async function run() {
  if (busyRun) return
  const code = editor.getCode()
  const stdin = els.stdin.value
  const item = lesson()
  const rec = record()
  setMobileTab('code')
  editor.clearErrorLine()
  output.clear()
  setBusy('run')
  waitingNotice()
  if (/\binput\s*\(/.test(code) && !stdin.trim()) {
    output.append(notice('info', '코드에 input()이 있는데 입력값 칸이 비어 있어요. 입력값 칸에 값을 한 줄에 하나씩 적어 주세요.'))
    els.stdinCard.classList.add('is-attention')
  }

  let printed = ''
  let result
  try {
    result = await runner.run(code, {
      stdin,
      onOutput(kind, text) {
        if (els.runMeta.textContent !== '실행 중…') els.runMeta.textContent = '실행 중…'
        output.write(kind, text)
        if (printed.length < 4000) printed += text
      },
    })
  } catch (err) {
    result = { ok: false, errorType: 'RuntimeError', traceback: err.message, elapsed: 0 }
  }
  output.flush()
  rec.runCount += 1

  lastRunCode[item.id] = code
  if (result.ok) {
    if (!output.hasOutput()) output.append(notice('muted', '출력된 내용이 없어요. print()로 결과를 출력해 보세요.'))
    els.runMeta.textContent = `완료 · ${formatTime(result.elapsed)}`
    lastRunText[item.id] = `실행 성공 (입력값: ${stdin.trim() ? JSON.stringify(stdin) : '없음'})\n출력:\n\`\`\`\n${clip(printed) || '(출력 없음)'}\n\`\`\``
  } else {
    showFailure(result)
    lastRunText[item.id] = `실행 실패 (입력값: ${stdin.trim() ? JSON.stringify(stdin) : '없음'})\n출력:\n\`\`\`\n${clip(printed) || '(출력 없음)'}\n\`\`\`\n오류:\n\`\`\`\n${failureText(result)}\n\`\`\``
    if (!result.stopped) markStuck()
  }
  persist()
  setBusy(null)
  if (!result.stopped) {
    game.recordRun(result.ok)
    logActivity('run', {
      lessonId: item.id,
      lessonTitle: item.title,
      ok: result.ok,
      errorType: result.ok ? null : result.errorType,
      code: clip(code, 2000),
    })
  }
  renderChrome()
}

async function grade() {
  if (busyRun) return
  const code = editor.getCode()
  const item = lesson()
  const rec = record()
  setMobileTab('code')
  editor.clearErrorLine()
  output.clear()
  setBusy('grade')
  waitingNotice()
  els.runMeta.textContent = '채점 중…'

  const results = []
  for (const test of item.tests) {
    let printed = ''
    let result
    try {
      result = await runner.run(code, {
        stdin: test.stdin,
        silentInput: true,
        onOutput: (kind, text) => kind === 'stdout' && (printed += text),
      })
    } catch (err) {
      result = { ok: false, errorType: 'RuntimeError', traceback: err.message }
    }
    results.push({ test, result, printed, pass: result.ok && normalize(printed) === normalize(test.expected) })
    if (result.stopped) break
  }
  rec.runCount += 1

  const stopped = results.some((r) => r.result.stopped)
  const passed = results.filter((r) => r.pass).length
  const allPass = !stopped && passed === item.tests.length
  if (!stopped) rec.gradeCount += 1

  if (stopped) {
    els.runMeta.textContent = '채점 중지'
    output.append(notice('muted', '채점을 중지했어요.'))
  } else {
    els.runMeta.textContent = `채점 · ${passed}/${item.tests.length} 통과`
    output.append(gradeCard(results, allPass))
    const firstError = results.find((r) => r.result.line)
    if (firstError) editor.markErrorLine(firstError.result.line)
  }

  lastRunText[item.id] = gradeSummary(results, passed, item.tests.length)
  lastRunCode[item.id] = code
  if (!stopped) {
    logActivity('grade', {
      lessonId: item.id,
      lessonTitle: item.title,
      ok: allPass,
      passed,
      total: item.tests.length,
      firstClear: allPass && !rec.done,
      code: clip(code, 2000),
    })
  }

  if (allPass) {
    const firstClear = !rec.done
    const stuckBefore = rec.stuck
    rec.done = true
    rec.stuck = 0
    if (teacherCall?.lessonId === item.id) setTeacherCall(null)
    persist()
    setBusy(null)
    renderLesson()
    tutor.updateMeta()
    if (firstClear) burst({ big: true })
    else toast({ icon: 'circle-check', tone: 'green', title: '모든 테스트 통과!', body: '이미 완료한 미션이에요.' })
    game.recordPass({ lesson: item, firstClear, attempts: rec.gradeCount, hintLevel: rec.hintLevel, stuckBefore, doneCount: doneCount() })
    if (firstClear && doneCount() === LESSONS.length) {
      setTimeout(
        () =>
          celebrate({
            icon: 'crown',
            tone: 'orange',
            eyebrow: 'COURSE COMPLETE',
            title: '파이썬 기초 완주!',
            body: '모든 미션을 완료했어요. 정말 멋져요! 대시보드에서 획득한 배지를 확인해 보세요.',
          }),
        900,
      )
    }
  } else {
    if (!stopped) {
      markStuck()
      game.recordGradeFail()
    }
    persist()
    setBusy(null)
  }
  renderChrome()
}

function markStuck() {
  record().stuck += 1
  tutor.updateMeta()
}

function normalize(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim()
}

// ---------- 결과 표시 ----------

const ERROR_TIPS = {
  SyntaxError: '문법 오류예요. 괄호·따옴표 짝, 콜론(:)이 빠지지 않았는지 확인해 보세요.',
  IndentationError: '들여쓰기 오류예요. if·for·def 아래 줄이 같은 칸만큼 들여써졌는지 확인해 보세요.',
  NameError: '정의되지 않은 이름을 사용했어요. 변수 이름의 철자와 대소문자를 확인해 보세요.',
  TypeError: '자료형이 맞지 않아요. 문자열과 숫자를 함께 계산하고 있지 않은지 확인해 보세요.',
  ValueError: '값을 변환할 수 없어요. int()에 숫자가 아닌 값이 들어가지 않았는지 확인해 보세요.',
  ZeroDivisionError: '0으로 나누려고 했어요.',
  IndexError: '리스트의 범위를 벗어난 위치에 접근했어요.',
  KeyError: '딕셔너리에 없는 키를 사용했어요.',
  AttributeError: '해당 값에 없는 기능(메서드)을 사용했어요.',
  EOFError: '입력값이 부족해요. 입력값 칸에 input() 개수만큼 값을 한 줄에 하나씩 적어 주세요.',
  ModuleNotFoundError: '이 실습 환경에서 사용할 수 없는 모듈이에요.',
}

function failureText(result) {
  if (result.timeout) return `실행 시간이 ${RUN_TIMEOUT_MS / 1000}초를 넘어 중지됨 (무한 반복 가능성)`
  if (result.stopped) return '학생이 실행을 중지함'
  return clip(result.traceback ?? result.errorType, 1500)
}

function showFailure(result) {
  if (result.stopped) {
    els.runMeta.textContent = '중지됨'
    output.append(notice('muted', '실행을 중지했어요.'))
    return
  }
  if (result.timeout) {
    els.runMeta.textContent = '시간 초과'
    output.append(
      notice('error', `실행 시간이 ${RUN_TIMEOUT_MS / 1000}초를 넘어 중지했어요. 반복문이 끝나지 않는 무한 반복이 아닌지 확인해 보세요.`),
    )
    return
  }
  els.runMeta.textContent = `오류 · ${result.errorType}`
  if (result.line) editor.markErrorLine(result.line)
  output.append(errorCard(result))
}

function errorCard(result) {
  const card = document.createElement('div')
  card.className = 'console-card-block is-error'
  const tip = ERROR_TIPS[result.errorType] ?? '오류 메시지의 마지막 줄을 먼저 읽어 보세요.'
  card.innerHTML = `
    <div class="block-head">
      ${icon('alert')}
      <strong></strong>
      ${result.line ? `<span class="block-sub">${result.line}번째 줄</span>` : ''}
    </div>
    <p class="block-tip"></p>
    <pre class="block-trace"></pre>
    <div class="block-actions">
      ${result.line ? `<button type="button" class="ide-btn" data-action="goto">${icon('goto')}<span>${result.line}번째 줄로 이동</span></button>` : ''}
      <button type="button" class="ide-btn ide-btn-ai" data-action="ask">${icon('bot')}<span>튜터에게 오류 묻기</span></button>
    </div>`
  card.querySelector('strong').textContent = result.errorType
  card.querySelector('.block-tip').textContent = tip
  card.querySelector('.block-trace').textContent = result.traceback ?? ''
  card.querySelector('[data-action="goto"]')?.addEventListener('click', () => editor.gotoLine(result.line))
  card.querySelector('[data-action="ask"]').addEventListener('click', () => {
    setMobileTab('tutor')
    tutor.ask(`${result.errorType} 오류가 났어요. 무슨 뜻인지 알려 주세요.`)
  })
  return card
}

function gradeCard(results, allPass) {
  const card = document.createElement('div')
  card.className = `console-card-block grade ${allPass ? 'is-pass' : 'is-fail'}`
  const total = lesson().tests.length
  const passed = results.filter((r) => r.pass).length
  card.innerHTML = `
    <div class="block-head">
      ${icon(allPass ? 'party' : 'target')}
      <strong>${allPass ? '미션 성공! 모든 테스트 통과' : '아직 통과하지 못한 테스트가 있어요'}</strong>
      <span class="block-sub">${passed} / ${total}</span>
    </div>
    <div class="grade-bar">${results.map((r) => `<i class="${r.pass ? 'pass' : 'fail'}"></i>`).join('')}</div>
    <ol class="grade-list"></ol>
    <div class="block-actions"></div>`

  const list = card.querySelector('.grade-list')
  results.forEach((r, i) => {
    const li = document.createElement('li')
    li.className = r.pass ? 'pass' : 'fail'
    li.innerHTML = `<div class="grade-row">${icon(r.pass ? 'check' : 'x')}<span>테스트 ${i + 1}</span><span class="grade-state">${r.pass ? '통과' : '실패'}</span></div>`
    if (!r.pass) {
      const detail = document.createElement('div')
      detail.className = 'grade-detail'
      const actual = r.result.ok ? r.printed : `${r.printed}${r.printed ? '\n' : ''}${failureText(r.result)}`
      detail.append(
        ...(r.test.stdin ? [pair('입력', r.test.stdin)] : []),
        pair('기대 출력', r.test.expected),
        pair('내 출력', actual.trim() || '(출력 없음)'),
      )
      li.append(detail)
    }
    list.append(li)
  })

  const actions = card.querySelector('.block-actions')
  if (allPass && index < LESSONS.length - 1) {
    const next = document.createElement('button')
    next.type = 'button'
    next.className = 'ide-btn ide-btn-run'
    next.innerHTML = `<span>다음 차시로</span>${icon('arrow-right')}`
    next.addEventListener('click', () => goLesson(index + 1))
    actions.append(next)
  } else if (!allPass) {
    const ask = document.createElement('button')
    ask.type = 'button'
    ask.className = 'ide-btn ide-btn-ai'
    ask.innerHTML = `${icon('bot')}<span>튜터에게 물어보기</span>`
    ask.addEventListener('click', () => {
      setMobileTab('tutor')
      tutor.ask('채점에서 실패한 테스트가 있어요. 어디를 다시 살펴보면 좋을까요?')
    })
    actions.append(ask)
  }
  return card
}

function pair(label, text) {
  const wrap = document.createElement('div')
  wrap.className = 'grade-pair'
  const span = document.createElement('span')
  span.textContent = label
  const pre = document.createElement('pre')
  pre.textContent = text
  wrap.append(span, pre)
  return wrap
}

function gradeSummary(results, passed, total) {
  const lines = [`채점 결과: ${passed}/${total} 통과`]
  results.forEach((r, i) => {
    if (r.pass) return
    lines.push(
      `- 테스트 ${i + 1} 실패 | 입력: ${JSON.stringify(r.test.stdin)} | 기대 출력: ${JSON.stringify(r.test.expected)} | 학생 출력: ${JSON.stringify(clip(r.printed, 300))}` +
        (r.result.ok ? '' : ` | 오류: ${failureText(r.result)}`),
    )
  })
  return lines.join('\n')
}

function notice(tone, text) {
  const p = document.createElement('p')
  p.className = `console-notice is-${tone}`
  p.textContent = text
  return p
}

function clip(text, max = 1500) {
  return text.length > max ? `${text.slice(0, max)}\n…(생략)` : text
}

function formatTime(ms) {
  return ms < 1000 ? `${Math.max(1, Math.round(ms))}ms` : `${(ms / 1000).toFixed(2)}초`
}

// =========================================================
// 선생님 호출
// =========================================================

function setTeacherCall(lessonId) {
  teacherCall = lessonId ? { lessonId, at: Date.now() } : null
  save('teacherCall', teacherCall)
  renderTeacherBadge()
  tutor.updateMeta()
  if (lessonId) {
    toast({ icon: 'bell-ring', tone: 'orange', title: '선생님을 호출했어요', body: '잠시만 기다려 주세요.' })
    const called = LESSONS.find((l) => l.id === lessonId)
    logActivity('teacherCall', { lessonId, lessonTitle: called?.title })
  }
}

// 교사 대시보드에서 '호출 해결'을 누르면 학생 화면에도 반영
onRemoteChange('teacherCall', (value) => {
  const resolved = teacherCall && !value
  teacherCall = value
  renderTeacherBadge()
  tutor.updateMeta()
  if (resolved) toast({ icon: 'circle-check', tone: 'green', title: '선생님이 호출을 확인했어요', body: '곧 도와주실 거예요.' })
})

function renderTeacherBadge() {
  els.teacherBadge.hidden = !teacherCall
  if (teacherCall) {
    const i = LESSONS.findIndex((l) => l.id === teacherCall.lessonId)
    els.teacherBadge.title = `${i + 1}차시에서 선생님을 호출했어요. 누르면 호출을 취소해요.`
  }
  // 학습 화면 상단의 '선생님 호출' 버튼 (항상 표시)
  const helpButton = document.getElementById('help-call')
  if (helpButton) {
    const calling = Boolean(teacherCall)
    helpButton.classList.toggle('is-calling', calling)
    helpButton.setAttribute('aria-pressed', String(calling))
    document.getElementById('help-call-label').textContent = calling ? '호출 중 · 취소' : '선생님 호출'
    helpButton.title = calling ? '선생님을 호출했어요. 누르면 호출을 취소해요.' : '막히면 선생님께 도움을 요청하세요'
  }
}

document.getElementById('help-call')?.addEventListener('click', () => {
  setTeacherCall(teacherCall ? null : lesson().id)
})

// =========================================================
// 레이아웃 · 테마
// =========================================================

const desktop = window.matchMedia('(min-width: 1024px)')
const sidebarPref = load('sidebarPref', { dashboard: 'expanded', learn: null })

/** 사이드바: 넓게(expanded) / 아이콘만(rail). 학습 화면은 공간이 좁으면 자동으로 아이콘만 표시 */
function applySidebarMode() {
  const pref = sidebarPref[view]
  const mode = pref ?? (view === 'learn' && window.innerWidth < 1600 ? 'rail' : 'expanded')
  els.app.dataset.sidebar = mode
}

function toggleSidebar() {
  if (desktop.matches) {
    const next = els.app.dataset.sidebar === 'rail' ? 'expanded' : 'rail'
    sidebarPref[view] = next
    save('sidebarPref', sidebarPref)
    els.app.dataset.sidebar = next
  } else {
    const open = !els.app.classList.contains('drawer-open')
    els.app.classList.toggle('drawer-open', open)
    els.backdrop.hidden = !open
  }
}

function closeDrawer() {
  els.app.classList.remove('drawer-open')
  els.backdrop.hidden = true
}

function setMobileTab(tab) {
  els.app.dataset.tab = tab
  document.querySelectorAll('[data-tab-target]').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.tabTarget === tab))
  })
}

function applyTheme(theme) {
  if (theme) document.documentElement.dataset.theme = theme
  else delete document.documentElement.dataset.theme
}

function currentTheme() {
  return document.documentElement.dataset.theme ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
}

// 에디터 / 결과창 크기 조절
function initSplitter() {
  const saved = load('editorHeight', null)
  if (saved) els.work.style.setProperty('--editor-height', `${saved}px`)

  const clampHeight = (h) => Math.min(Math.max(h, 160), els.work.clientHeight - 180)
  const setHeight = (h) => {
    const value = Math.round(clampHeight(h))
    els.work.style.setProperty('--editor-height', `${value}px`)
    return value
  }

  els.splitter.addEventListener('pointerdown', (event) => {
    event.preventDefault()
    els.splitter.setPointerCapture(event.pointerId)
    const top = els.editorCard.getBoundingClientRect().top
    els.app.classList.add('is-resizing')
    const move = (e) => setHeight(e.clientY - top)
    const up = (e) => {
      save('editorHeight', setHeight(e.clientY - top))
      els.app.classList.remove('is-resizing')
      els.splitter.removeEventListener('pointermove', move)
      els.splitter.removeEventListener('pointerup', up)
    }
    els.splitter.addEventListener('pointermove', move)
    els.splitter.addEventListener('pointerup', up)
  })
  els.splitter.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const current = els.editorCard.getBoundingClientRect().height
    save('editorHeight', setHeight(current + (event.key === 'ArrowUp' ? -24 : 24)))
  })
}

// =========================================================
// 이벤트 연결
// =========================================================

els.run.addEventListener('click', toggleRun)
els.grade.addEventListener('click', grade)
els.clearConsole.addEventListener('click', showConsolePlaceholder)
els.resetCode.addEventListener('click', () => {
  editor.replaceCode(lesson().starter)
  editor.focus()
  toast({ icon: 'rotate', tone: 'indigo', title: '처음 코드로 되돌렸어요', body: 'Ctrl+Z로 취소할 수 있어요.' })
})
els.stdin.addEventListener('input', () => {
  record().stdin = els.stdin.value
  els.stdinCard.classList.remove('is-attention')
  persistSoon()
})
els.stdin.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    toggleRun()
  }
})

// 차시 선택 (사이드바, 차시 메뉴, 대시보드 카드)
document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-lesson-index], [data-open-lesson]')
  if (!target) return
  event.preventDefault()
  lessonMenu.close()
  goLesson(Number(target.dataset.lessonIndex ?? target.dataset.openLesson))
})
$('side-learn-link').addEventListener('click', (event) => {
  event.preventDefault()
  goLesson(index)
})
els.prev.addEventListener('click', () => goLesson(index - 1))
els.next.addEventListener('click', () => goLesson(index + 1))

const lessonMenu = setupPopover(els.lessonPicker, els.lessonMenu)
setupPopover(els.notifButton, els.notifPanel, { onOpen: renderNotifications })
setupPopover(els.profileButton, els.profilePanel, { onOpen: renderProfileCard })
els.profileNameInput.addEventListener('input', () => {
  game.setName(els.profileNameInput.value)
  renderChrome()
  renderProfileCard()
  els.profileNameInput.focus()
})

els.sidebarToggle.addEventListener('click', toggleSidebar)
els.backdrop.addEventListener('click', closeDrawer)
els.teacherBadge.addEventListener('click', () => setTeacherCall(null))
els.themeToggle.addEventListener('click', () => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark'
  applyTheme(next)
  save('theme', next)
})

document.querySelectorAll('[data-tab-target]').forEach((button) => {
  button.addEventListener('click', () => setMobileTab(button.dataset.tabTarget))
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeDrawer()
})

window.addEventListener('hashchange', route)
window.addEventListener('resize', () => {
  if (!sidebarPref[view]) applySidebarMode()
})

// =========================================================
// 시작
// =========================================================

applyTheme(load('theme', null))
initSplitter()
setMobileTab('code')
renderTeacherBadge()
route()
