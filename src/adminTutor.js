// 교사 대시보드 · AI 튜터 관리 탭
// 교사가 정한 운영 정책(켜기/끄기 · 수업 안내 · 지시 · 힌트/질문 제한 · 답변 스타일 · 차시별 메모)을
// Firestore tutorConfig에 저장하면 학생 튜터(src/tutorConfig.js)가 실시간으로 받아 지침에 반영합니다.
// ※ OpenAI 키가 든 config.js는 import하지 않습니다. (prompt.js는 settings.js만 사용)
import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore'
import { db } from './firebaseConfig.js'
import { LESSONS } from './data/lessons.js'
import { icon } from './icons.js'
import { toast } from './ui.js'
import { buildInstructions } from './tutor/prompt.js'
import {
  DEFAULT_OFF_MESSAGE,
  DEFAULT_TUTOR_CONFIG,
  EXAMPLE_OPTIONS,
  LENGTH_OPTIONS,
  QUICK_INSTRUCTIONS,
  TONE_OPTIONS,
  TUTOR_LIMITS,
  TUTOR_PRESETS,
  normalizeTutorConfig,
  sameTutorConfig,
} from './tutorPolicy.js'

const GLOBAL = 'global'
const MAX_CHOICES = [0, 5, 10, 20]

/** 반 이름 → 문서 ID (Firestore ID에 쓸 수 없는 문자를 피하기 위해 코드값으로 변환) */
export function classDocId(group) {
  return `class_${[...group].map((c) => c.codePointAt(0).toString(36)).join('-')}`
}

const startOfDay = (ms = Date.now()) => {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
const toMillis = (v) => (v?.toMillis ? v.toMillis() : typeof v === 'number' ? v : 0)

/**
 * 오늘 튜터 사용 현황
 * @param {object[]} students 대상 학생 (normalizeStudent 결과)
 * @param {object[]} activity 활동 기록
 * @param {object} config 적용 중인 정책
 */
export function tutorUsage(students, activity, config, now = Date.now()) {
  const uids = new Set(students.map((s) => s.uid))
  const today = startOfDay(now)
  const asks = activity.filter((a) => a.type === 'ask' && uids.has(a.uid) && toMillis(a.at) >= today)
  const perStudent = new Map()
  const perLesson = new Map()
  for (const a of asks) {
    perStudent.set(a.uid, (perStudent.get(a.uid) ?? 0) + 1)
    if (a.lessonId) perLesson.set(a.lessonId, (perLesson.get(a.lessonId) ?? 0) + 1)
  }
  const byUid = new Map(students.map((s) => [s.uid, s]))
  const top = [...perStudent]
    .map(([uid, count]) => ({ student: byUid.get(uid), count }))
    .filter((x) => x.student)
    .sort((a, b) => b.count - a.count)
  const lessons = LESSONS.map((l, i) => ({ lesson: l, number: i + 1, count: perLesson.get(l.id) ?? 0 })).filter((x) => x.count)

  // 지금 공부 중인 차시에서 질문 횟수 · 힌트를 모두 쓴 학생
  const limited = []
  const hintMaxed = []
  for (const s of students) {
    const rec = s.progress?.[s.currentLesson]
    if (!rec || rec.done) continue
    if (config.maxQuestions && (rec.askCount ?? 0) >= config.maxQuestions) limited.push(s)
    if (config.hintLimit > 0 && (rec.hintLevel ?? 0) >= config.hintLimit) hintMaxed.push(s)
  }
  return { total: asks.length, askers: perStudent.size, top, lessons, limited, hintMaxed }
}

/**
 * @param {object} deps
 * @param {(text: string) => string} deps.esc
 * @param {(s: object, size?: string) => string} deps.avatar
 * @param {() => object[]} deps.getRawStudents 모든 학생
 * @param {() => Map<string, {group: string}>} deps.getMeta 반·번호
 * @param {() => boolean} deps.isReady 학생·반 정보를 모두 받았는지
 * @param {() => string[]} deps.groupNames
 * @param {() => object[]} deps.getActivity 활동 기록 (모든 반)
 * @param {() => { uid: string, name: string, email: string }} deps.getAdmin
 * @param {() => string} deps.getClassFilter 상단에서 고른 반
 * @param {(uid: string) => void} deps.openStudent
 * @param {() => boolean} deps.isActive 'AI 튜터' 탭이 열려 있는지
 */
export function createTutorAdmin(deps) {
  const $ = (id) => document.getElementById(id)
  const { esc } = deps
  const t = {
    configs: new Map(), // 문서 ID → 원본 데이터
    loaded: false,
    scope: null, // GLOBAL | 반 이름
    base: null, // 저장된 설정 (비교용)
    draft: null, // 편집 중인 설정
    saving: false,
    syncing: new Set(), // uids 동기화 중인 문서
    promptLesson: LESSONS[0].id,
  }

  // ---------- 범위 ----------

  const docIdOf = (scope) => (scope === GLOBAL ? GLOBAL : classDocId(scope))
  const globalConfig = () => normalizeTutorConfig(t.configs.get(GLOBAL) ?? DEFAULT_TUTOR_CONFIG)
  const hasOverride = (scope) => scope !== GLOBAL && t.configs.has(classDocId(scope))
  /** 이 범위에 실제로 적용 중인 설정 */
  const effectiveOf = (scope) => normalizeTutorConfig(scope !== GLOBAL && hasOverride(scope) ? t.configs.get(classDocId(scope)) : (t.configs.get(GLOBAL) ?? DEFAULT_TUTOR_CONFIG))
  const overriddenGroups = () => deps.groupNames().filter((g) => hasOverride(g))
  const studentsOf = (scope) => {
    const all = deps.getRawStudents()
    if (scope === GLOBAL) return all
    const meta = deps.getMeta()
    return all.filter((s) => meta.get(s.uid)?.group === scope)
  }

  function loadDraft(scope = t.scope) {
    t.scope = scope
    t.base = effectiveOf(scope)
    t.draft = structuredClone(t.base)
  }

  const isDirty = () => t.draft && !sameTutorConfig(t.draft, t.base)

  // ---------- Firestore ----------

  function subscribe() {
    onSnapshot(
      collection(db, 'tutorConfig'),
      (snap) => {
        const dirty = t.loaded && isDirty()
        t.configs = new Map(snap.docs.map((d) => [d.id, d.data()]))
        t.loaded = true
        if (!t.scope) {
          const filter = deps.getClassFilter()
          t.scope = filter !== 'all' && filter !== '__none' && deps.groupNames().includes(filter) ? filter : GLOBAL
        }
        // 편집 중이 아니면 저장된 값으로 새로 고침 (편집 중인 내용은 지키기)
        if (!dirty) loadDraft()
        else t.base = effectiveOf(t.scope)
        syncClassMembers()
        renderBadge()
        if (deps.isActive()) render()
      },
      (err) => {
        console.warn('AI 튜터 설정을 불러오지 못했어요', err)
        t.loaded = true
        if (!t.draft) loadDraft(GLOBAL)
        if (err?.code === 'permission-denied')
          toast({ icon: 'alert', tone: 'orange', title: 'AI 튜터 관리를 쓰려면 규칙을 다시 게시해 주세요', body: 'firestore.rules에 tutorConfig 규칙이 추가됐어요.', duration: 9000 })
        if (deps.isActive()) render()
      },
    )
  }

  /** 반별 설정 문서의 학생 목록(uids)을 현재 반 구성과 맞춤 → 학생이 자기 반 설정을 읽을 수 있음 */
  function syncClassMembers() {
    if (!t.loaded || !deps.isReady()) return
    for (const [id, data] of t.configs) {
      if (id === GLOBAL || data.scope !== 'class' || t.syncing.has(id)) continue
      const uids = studentsOf(data.group)
        .map((s) => s.uid)
        .sort()
      const current = [...(data.uids ?? [])].sort()
      if (uids.join() === current.join()) continue
      t.syncing.add(id)
      updateDoc(doc(db, 'tutorConfig', id), { uids, updatedAt: serverTimestamp() })
        .catch((err) => console.warn('반 튜터 설정의 학생 목록을 맞추지 못했어요', err))
        .finally(() => t.syncing.delete(id))
    }
  }

  async function saveDraft() {
    if (t.saving || !t.draft) return
    const config = normalizeTutorConfig(t.draft)
    const admin = deps.getAdmin()
    const data = { ...config, updatedAt: serverTimestamp(), by: admin?.name ?? '' }
    if (t.scope !== GLOBAL) {
      data.scope = 'class'
      data.group = t.scope
      data.uids = studentsOf(t.scope).map((s) => s.uid)
    }
    t.saving = true
    renderSaveState()
    try {
      await setDoc(doc(db, 'tutorConfig', docIdOf(t.scope)), data)
      t.base = structuredClone(config)
      t.draft = structuredClone(config)
      toast({
        icon: config.enabled ? 'bot' : 'moon',
        tone: config.enabled ? 'green' : 'orange',
        title: `${scopeLabel()} AI 튜터 설정을 적용했어요`,
        body: config.enabled ? '학생 화면의 튜터에 바로 반영돼요.' : '학생 화면에서 AI 튜터가 잠겼어요.',
      })
    } catch (err) {
      console.error(err)
      toast({
        icon: 'alert',
        tone: 'rose',
        title: '설정을 저장하지 못했어요',
        body: err?.code === 'permission-denied' ? 'firestore.rules에 추가된 tutorConfig 규칙을 게시했는지 확인해 주세요.' : err.message,
        duration: 9000,
      })
    } finally {
      t.saving = false
      render()
    }
  }

  async function removeOverride() {
    if (t.scope === GLOBAL || !hasOverride(t.scope)) return
    if (!confirm(`${t.scope}의 개별 설정을 지우고 전체 설정을 따르게 할까요?`)) return
    try {
      await deleteDoc(doc(db, 'tutorConfig', classDocId(t.scope)))
      t.configs.delete(classDocId(t.scope))
      loadDraft()
      toast({ icon: 'check', tone: 'green', title: `${t.scope}은(는) 이제 전체 설정을 따라요` })
    } catch (err) {
      console.error(err)
      toast({ icon: 'alert', tone: 'rose', title: '반 설정을 지우지 못했어요', body: err.message })
    }
    render()
  }

  const scopeLabel = (scope = t.scope) => (scope === GLOBAL ? '전체 학생' : scope)

  // ---------- 렌더링 ----------

  function segHTML(options, value) {
    return options
      .map(
        (o) =>
          `<button type="button" class="seg-btn" role="radio" data-value="${esc(o.value)}" aria-checked="${String(o.value) === String(value)}" aria-selected="${String(o.value) === String(value)}" ${o.title ? `title="${esc(o.title)}"` : ''}>${esc(o.label)}</button>`,
      )
      .join('')
  }

  function renderScope() {
    const select = $('tutor-scope')
    const groups = deps.groupNames()
    if (t.scope !== GLOBAL && !groups.includes(t.scope)) loadDraft(GLOBAL)
    const html = [
      `<option value="${GLOBAL}">전체 학생 (기본 설정)</option>`,
      ...groups.map((g) => `<option value="${esc(g)}">${esc(g)}${hasOverride(g) ? ' · 개별 설정' : ''}</option>`),
    ].join('')
    if (select.innerHTML !== html) select.innerHTML = html
    select.value = t.scope

    const note = $('tutor-scope-note')
    const overridden = overriddenGroups()
    if (t.scope === GLOBAL) {
      note.hidden = !overridden.length
      note.innerHTML = overridden.length
        ? `${icon('alert')}<span><b>${overridden.map(esc).join(', ')}</b>은(는) 반별 설정이 있어 이 기본 설정 대신 반 설정이 적용돼요.</span>`
        : ''
    } else if (hasOverride(t.scope)) {
      note.hidden = false
      note.innerHTML = `${icon('users')}<span><b>${esc(t.scope)}</b>만 따로 설정했어요 (학생 ${studentsOf(t.scope).length}명). 전체 설정을 바꿔도 이 반에는 적용되지 않아요.</span>
        <button type="button" class="btn btn-sm" data-tutor-action="remove-override">전체 설정 따르기</button>`
    } else {
      note.hidden = false
      note.innerHTML = `${icon('users')}<span><b>${esc(t.scope)}</b>은(는) 지금 전체 설정을 따르고 있어요. 여기서 바꾸고 적용하면 <b>이 반만</b> 따로 설정돼요.</span>`
    }
  }

  function renderForm() {
    const d = t.draft
    $('tutor-enabled').checked = d.enabled
    $('tutor-enabled-label').textContent = d.enabled ? 'AI 튜터 사용 중' : 'AI 튜터 꺼짐'
    $('tutor-power').classList.toggle('is-off', !d.enabled)
    $('tutor-off-field').hidden = d.enabled
    setValue('tutor-off-message', d.offMessage)
    setValue('tutor-announcement', d.announcement)
    setValue('tutor-instructions', d.instructions)

    $('tutor-hint').innerHTML = segHTML(
      [
        { value: 0, label: '힌트 끔', title: '힌트 버튼을 숨기고 되묻기 위주로 도와요' },
        { value: 1, label: '1단계', title: '질문으로 되묻기까지만' },
        { value: 2, label: '2단계', title: '개념과 오류 의미 설명까지' },
      ],
      d.hintLimit,
    )
    $('tutor-hint-help').textContent = ['힌트 버튼이 사라지고, 튜터는 되묻기 위주로만 도와요.', '1단계: 질문으로 되물어 학생이 스스로 설명하게 해요.', '2단계: 1단계 + 관련 개념과 오류의 의미까지 설명해요.'][d.hintLimit]
    $('tutor-max').innerHTML = segHTML(
      MAX_CHOICES.map((n) => ({ value: n, label: n ? `${n}회` : '제한 없음' })),
      MAX_CHOICES.includes(d.maxQuestions) ? d.maxQuestions : -1,
    )
    if (!MAX_CHOICES.includes(d.maxQuestions)) $('tutor-max').insertAdjacentHTML('beforeend', `<button type="button" class="seg-btn" aria-checked="true" aria-selected="true" data-value="${d.maxQuestions}">${d.maxQuestions}회</button>`)
    $('tutor-max-help').textContent = d.maxQuestions
      ? `한 차시에서 ${d.maxQuestions}번 질문하면 그 차시의 튜터가 잠겨요. 대화를 지워도 횟수는 줄지 않아요.`
      : '질문 횟수를 제한하지 않아요.'
    $('tutor-length').innerHTML = segHTML(Object.entries(LENGTH_OPTIONS).map(([value, o]) => ({ value, label: o.label, title: o.rule })), d.length)
    $('tutor-tone').innerHTML = segHTML(Object.entries(TONE_OPTIONS).map(([value, o]) => ({ value, label: o.label, title: o.rule })), d.tone)
    $('tutor-examples').innerHTML = segHTML(Object.entries(EXAMPLE_OPTIONS).map(([value, o]) => ({ value, label: o.label, title: o.rule })), d.examples)

    // 빠른 지시: 이미 들어 있는 문장은 '추가됨' 표시
    const lines = new Set(d.instructions.split(/\r?\n/).map((s) => s.trim()))
    $('tutor-quick').innerHTML = QUICK_INSTRUCTIONS.map(
      (text, i) => `<button type="button" class="tutor-chip${lines.has(text) ? ' is-on' : ''}" data-quick="${i}" aria-pressed="${lines.has(text)}">${icon(lines.has(text) ? 'check' : 'sparkle')}<span>${esc(text)}</span></button>`,
    ).join('')

    $('tutor-presets').innerHTML = TUTOR_PRESETS.map((p) => {
      const on = matchesPreset(p)
      return `<button type="button" class="tutor-preset${on ? ' is-on' : ''}${p.id === 'exam' ? ' is-exam' : ''}" data-tutor-preset="${p.id}" aria-pressed="${on}">
        <span class="tutor-preset-icon">${icon(p.icon)}</span>
        <span><b>${esc(p.label)}</b><small>${esc(p.desc)}</small></span>
      </button>`
    }).join('')

    renderNotes()
    renderCounts()
  }

  function matchesPreset(p) {
    const d = t.draft
    return Object.entries(p.config).every(([k, v]) => (k === 'offMessage' ? true : d[k] === v))
  }

  function renderNotes() {
    const notes = t.draft.lessonNotes
    const list = $('tutor-notes')
    if (!list.children.length) {
      list.innerHTML = LESSONS.map(
        (l, i) => `<label class="tutor-note">
          <span class="tutor-note-title"><b>${i + 1}차시</b> ${esc(l.title)}</span>
          <textarea class="tutor-input" rows="1" maxlength="${TUTOR_LIMITS.lessonNote}" data-note="${l.id}" placeholder="이 차시에서 튜터가 특히 신경 쓸 점"></textarea>
        </label>`,
      ).join('')
    }
    list.querySelectorAll('[data-note]').forEach((ta) => {
      const value = notes[ta.dataset.note] ?? ''
      if (ta.value !== value && document.activeElement !== ta) ta.value = value
      ta.closest('.tutor-note').classList.toggle('has-note', Boolean(value.trim()))
    })
    const count = Object.values(notes).filter((v) => v.trim()).length
    $('tutor-notes-count').textContent = count ? `${count}개 차시` : ''
  }

  function renderCounts() {
    document.querySelectorAll('[data-count-for]').forEach((el) => {
      const input = $(el.dataset.countFor)
      el.textContent = `${input.value.length} / ${input.maxLength}`
    })
  }

  function setValue(id, value) {
    const el = $(id)
    if (el.value !== value && document.activeElement !== el) el.value = value
  }

  function renderSaveState() {
    const dirty = isDirty()
    const el = $('tutor-save-state')
    el.dataset.state = t.saving ? 'saving' : dirty ? 'dirty' : 'saved'
    el.textContent = t.saving ? '적용 중…' : dirty ? '적용하지 않은 변경 있음' : t.configs.has(docIdOf(t.scope)) ? '학생 튜터에 적용됨' : '기본값 사용 중'
    $('tutor-save').disabled = t.saving || !dirty
    $('tutor-revert').disabled = t.saving || !dirty
  }

  function renderPreview() {
    const d = normalizeTutorConfig(t.draft)
    const notice = []
    if (!d.enabled) notice.push(['moon', 'AI 튜터 쉬는 중', d.offMessage.trim() || DEFAULT_OFF_MESSAGE, 'off'])
    if (d.announcement.trim()) notice.push(['note', '선생님 안내', d.announcement.trim(), 'info'])
    const sample = {
      short: '좋은 질문이에요! 3번째 줄의 input()이 돌려주는 값은 어떤 자료형일까요?',
      normal: '좋은 질문이에요! 3번째 줄의 input()이 돌려주는 값은 어떤 자료형일까요? 숫자끼리 더하려면 값이 어떤 형태여야 하는지 떠올려 보세요.',
      detail: '좋은 질문이에요! 3번째 줄의 input()이 돌려주는 값은 어떤 자료형일까요? 숫자끼리 더하려면 값이 어떤 형태여야 하는지 떠올려 보세요. 오류 메시지 마지막 줄의 TypeError는 "자료형이 맞지 않는다"는 뜻이에요. 차근차근 함께 살펴봐요.',
    }[d.length]
    const reply = d.tone === 'casual' ? sample.replace(/에요/g, '야').replace(/세요/g, '봐').replace(/까요\?/g, '까?').replace(/봐요/g, '보자') : sample
    $('tutor-preview').innerHTML = `
      <div class="tp-window${d.enabled ? '' : ' is-off'}">
        <div class="tp-head">${icon('bot')}<b>AI 튜터</b><span class="tp-status">${d.enabled ? '사용 가능' : '잠김'}</span></div>
        <div class="tp-meter">
          <span>힌트 <b>${d.hintLimit ? `0/${d.hintLimit}` : '사용 안 함'}</b></span>
          ${d.maxQuestions ? `<span>남은 질문 <b>${d.maxQuestions}/${d.maxQuestions}</b></span>` : ''}
        </div>
        ${notice.length ? `<div class="tutor-notice" data-tone="${notice[0][3]}">${notice.map(([ic, title, text]) => `<div class="tutor-notice-row">${icon(ic)}<p><b>${esc(title)}</b><span>${esc(text)}</span></p></div>`).join('')}</div>` : ''}
        ${d.enabled ? `<div class="tp-bubble">${esc(reply)}</div>` : ''}
        <div class="tp-input">
          ${d.enabled && d.hintLimit ? `<span class="tp-chip">${icon('bulb')}힌트 받기 1/${d.hintLimit}</span>` : ''}
          <span class="tp-field">${d.enabled ? '튜터에게 질문하기…' : 'AI 튜터가 꺼져 있어요'}</span>
        </div>
      </div>`
  }

  function renderPrompt() {
    const select = $('tutor-prompt-lesson')
    if (!select.options.length) select.innerHTML = LESSONS.map((l, i) => `<option value="${l.id}">${i + 1}차시 · ${esc(l.title)}</option>`).join('')
    select.value = t.promptLesson
    const index = Math.max(0, LESSONS.findIndex((l) => l.id === t.promptLesson))
    const lesson = LESSONS[index]
    const text = buildInstructions({
      lessonNumber: index + 1,
      lesson,
      learned: LESSONS.slice(0, index + 1).flatMap((l) => l.concepts ?? []),
      code: '# (학생이 에디터에 작성한 코드가 여기에 자동으로 들어가요)',
      lastRun: '',
      lastRunStale: false,
      hint: { requested: false, level: 0, consecutive: false, limitReached: false },
      stuck: 0,
      policy: normalizeTutorConfig(t.draft),
    })
    // 교사가 바꾼 부분(답변 형식 · 선생님의 추가 지시 · 힌트 상태)을 강조
    const html = esc(text).replace(/(\[답변 형식\][\s\S]*?)(?=\n\n)|(\[선생님의 추가 지시\][\s\S]*?)(?=\n\n)/g, (m) => `<mark>${m}</mark>`)
    $('tutor-prompt-text').innerHTML = html
  }

  function renderUsage() {
    const students = studentsOf(t.scope)
    const u = tutorUsage(students, deps.getActivity(), t.base)
    const chip = (s, extra = '') => `<button type="button" class="tutor-student" data-tutor-open="${esc(s.uid)}">${deps.avatar(s, 'avatar-sm')}<span>${esc(s.name)}</span>${extra}</button>`
    const max = Math.max(1, ...u.lessons.map((x) => x.count))
    $('tutor-usage').innerHTML = `
      <div class="tu-stats">
        <div><b>${u.total}</b><span>오늘 질문</span></div>
        <div><b>${u.askers}<small>/${students.length}</small></b><span>질문한 학생</span></div>
        <div class="${u.limited.length ? 'is-warn' : ''}"><b>${t.base.maxQuestions ? u.limited.length : '–'}</b><span>질문 한도 도달</span></div>
      </div>
      ${
        u.top.length
          ? `<h4 class="tu-sub">질문을 많이 한 학생</h4><div class="tu-chips">${u.top
              .slice(0, 6)
              .map((x) => chip(x.student, `<b>${x.count}</b>`))
              .join('')}</div>`
          : '<p class="tu-empty">오늘은 아직 AI 튜터에게 질문한 학생이 없어요.</p>'
      }
      ${
        u.lessons.length
          ? `<h4 class="tu-sub">차시별 질문</h4><ul class="tu-lessons">${u.lessons
              .map((x) => `<li><span>${x.number}차시 ${esc(x.lesson.title)}</span><i style="--w:${(x.count / max) * 100}%"></i><b>${x.count}</b></li>`)
              .join('')}</ul>`
          : ''
      }
      ${u.limited.length ? `<h4 class="tu-sub">질문 한도를 모두 쓴 학생 <small>직접 도와주세요</small></h4><div class="tu-chips">${u.limited.map((s) => chip(s)).join('')}</div>` : ''}
      ${u.hintMaxed.length ? `<h4 class="tu-sub">힌트를 모두 쓴 학생</h4><div class="tu-chips">${u.hintMaxed.map((s) => chip(s)).join('')}</div>` : ''}`
  }

  function renderBadge() {
    const off = [...t.configs.entries()].filter(([, d]) => d.enabled === false)
    const badge = $('tab-tutor-badge')
    badge.hidden = !off.length
    badge.title = off.length ? `AI 튜터가 꺼진 대상: ${off.map(([id, d]) => (id === GLOBAL ? '전체 학생' : d.group)).join(', ')}` : ''
  }

  /** 입력값만 바뀌었을 때 (폼 전체를 다시 그리지 않음) */
  function refresh() {
    renderSaveState()
    renderPreview()
    renderPrompt()
    renderCounts()
  }

  function render() {
    if (!t.draft) loadDraft(t.scope ?? GLOBAL)
    renderScope()
    renderForm()
    refresh()
    renderUsage()
    renderBadge()
  }

  // ---------- 이벤트 ----------

  function update(patch, { full = false } = {}) {
    Object.assign(t.draft, patch)
    if (full) renderForm()
    refresh()
  }

  function bind() {
    $('tutor-scope').addEventListener('change', (e) => {
      if (isDirty() && !confirm('적용하지 않은 변경이 있어요. 버리고 다른 대상으로 바꿀까요?')) {
        e.target.value = t.scope
        return
      }
      loadDraft(e.target.value)
      render()
    })
    $('tutor-enabled').addEventListener('change', (e) => update({ enabled: e.target.checked }, { full: true }))
    $('tutor-off-message').addEventListener('input', (e) => update({ offMessage: e.target.value }))
    $('tutor-announcement').addEventListener('input', (e) => update({ announcement: e.target.value }))
    $('tutor-instructions').addEventListener('input', (e) => {
      update({ instructions: e.target.value })
      // 빠른 지시 칩의 '추가됨' 표시만 갱신
      const lines = new Set(e.target.value.split(/\r?\n/).map((s) => s.trim()))
      $('tutor-quick')
        .querySelectorAll('[data-quick]')
        .forEach((b) => {
          const on = lines.has(QUICK_INSTRUCTIONS[b.dataset.quick])
          b.classList.toggle('is-on', on)
          b.setAttribute('aria-pressed', String(on))
        })
    })
    $('tutor-notes').addEventListener('input', (e) => {
      const ta = e.target.closest('[data-note]')
      if (!ta) return
      const notes = { ...t.draft.lessonNotes }
      if (ta.value.trim()) notes[ta.dataset.note] = ta.value
      else delete notes[ta.dataset.note]
      t.draft.lessonNotes = notes
      ta.closest('.tutor-note').classList.toggle('has-note', Boolean(ta.value.trim()))
      const count = Object.values(notes).filter((v) => v.trim()).length
      $('tutor-notes-count').textContent = count ? `${count}개 차시` : ''
      refresh()
    })

    const segs = { 'tutor-hint': 'hintLimit', 'tutor-max': 'maxQuestions', 'tutor-length': 'length', 'tutor-tone': 'tone', 'tutor-examples': 'examples' }
    for (const [id, key] of Object.entries(segs)) {
      $(id).addEventListener('click', (e) => {
        const btn = e.target.closest('[data-value]')
        if (!btn) return
        const numeric = key === 'hintLimit' || key === 'maxQuestions'
        update({ [key]: numeric ? Number(btn.dataset.value) : btn.dataset.value }, { full: true })
      })
    }

    $('tutor-quick').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-quick]')
      if (!btn) return
      const text = QUICK_INSTRUCTIONS[btn.dataset.quick]
      const lines = t.draft.instructions.split(/\r?\n/).filter((s) => s.trim())
      const has = lines.some((s) => s.trim() === text)
      const next = has ? lines.filter((s) => s.trim() !== text) : [...lines, text]
      const joined = next.join('\n')
      if (joined.length > TUTOR_LIMITS.instructions) {
        toast({ icon: 'alert', tone: 'orange', title: `지시는 ${TUTOR_LIMITS.instructions}자까지 쓸 수 있어요` })
        return
      }
      $('tutor-instructions').value = joined
      update({ instructions: joined }, { full: true })
    })

    $('tutor-presets').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tutor-preset]')
      if (!btn) return
      const preset = TUTOR_PRESETS.find((p) => p.id === btn.dataset.tutorPreset)
      const patch = { ...preset.config }
      // 평가 시간: 다른 설정은 그대로 두고 끄기만
      if (preset.id === 'exam' && t.draft.offMessage.trim()) delete patch.offMessage
      $('tutor-instructions').value = patch.instructions ?? t.draft.instructions
      if (patch.offMessage) $('tutor-off-message').value = patch.offMessage
      update(patch, { full: true })
      toast({ icon: preset.icon, tone: 'indigo', title: `'${preset.label}' 설정을 불러왔어요`, body: "확인한 뒤 '학생 튜터에 적용'을 눌러 주세요.", duration: 3500 })
    })

    $('tutor-save').addEventListener('click', saveDraft)
    $('tutor-revert').addEventListener('click', () => {
      loadDraft()
      render()
    })
    $('tutor-form').addEventListener('submit', (e) => e.preventDefault())
    $('tutor-form').addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault()
        saveDraft()
      }
    })
    $('tutor-scope-note').addEventListener('click', (e) => {
      if (e.target.closest('[data-tutor-action="remove-override"]')) removeOverride()
    })
    $('tutor-prompt-lesson').addEventListener('change', (e) => {
      t.promptLesson = e.target.value
      renderPrompt()
    })
    $('tutor-usage').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tutor-open]')
      if (btn) deps.openStudent(btn.dataset.tutorOpen)
    })
    window.addEventListener('beforeunload', (e) => {
      if (isDirty()) e.preventDefault()
    })
  }

  bind()

  return {
    subscribe,
    render,
    /** 학생·반 정보가 바뀔 때마다 (renderAll) */
    sync() {
      syncClassMembers()
      renderBadge()
      if (deps.isActive() && t.loaded) {
        renderScope()
        renderUsage()
      }
    },
    isDirty,
  }
}
