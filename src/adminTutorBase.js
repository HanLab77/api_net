// 교사 대시보드 · AI 튜터 공통 지시문 편집
// 모든 학생의 튜터에 들어가는 기본 지침([ROLE] ~ [PROCESS])을 Firestore tutorConfig/base에 저장합니다.
// 문서가 없으면 코드에 들어 있는 기본 지시문(TUTOR_PROMPT)을 사용합니다.
// [답변 형식] · [학생 코드 확인 방법] · [선생님의 추가 지시] · [현재 수업 정보] 등은 자동으로 붙으므로 여기서 다루지 않습니다.
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from './firebaseConfig.js'
import { icon } from './icons.js'
import { toast } from './ui.js'
import { TUTOR_PROMPT } from './tutor/prompt.js'
import { BASE_PROMPT_DOC, TUTOR_LIMITS, normalizeBasePrompt } from './tutorPolicy.js'

const SECTIONS = ['[ROLE]', '[GOAL]', '[RULES]', '[PROCESS]']

/** 지시문 점검 (저장을 막지는 않고 알려 주기만 함) */
export function checkBasePrompt(text) {
  const warnings = []
  const missing = SECTIONS.filter((s) => !text.includes(s))
  if (missing.length) warnings.push(`${missing.join(' ')} 항목이 없어요. 튜터가 역할이나 규칙을 덜 분명하게 이해할 수 있어요.`)
  if (!/정답/.test(text)) warnings.push("'정답 코드를 주지 않는다'는 규칙이 없어요. 튜터가 완성된 정답 코드를 알려 줄 수 있어요.")
  if (!/힌트/.test(text)) warnings.push('힌트 단계에 대한 규칙이 없어요. 힌트 받기 버튼이 의도대로 동작하지 않을 수 있어요.')
  return { sections: SECTIONS.map((s) => ({ name: s, ok: text.includes(s) })), warnings }
}

/**
 * @param {object} deps
 * @param {(text: string) => string} deps.esc
 * @param {() => { name: string } | null} deps.getAdmin
 * @param {() => void} deps.onChange 저장된 지시문이 바뀌었을 때 (미리보기 다시 그리기)
 */
export function createBasePromptEditor({ esc, getAdmin, onChange }) {
  const $ = (id) => document.getElementById(id)
  const dialog = $('tutor-base-dialog')
  const input = $('tutor-base-input')
  let saved = null // { prompt, by, updatedAt } | null (기본 지시문 사용)
  let saving = false

  /** 지금 학생 튜터에 적용 중인 공통 지시문 */
  const current = () => saved?.prompt || TUTOR_PROMPT
  const isDefault = () => !saved?.prompt

  function renderStatus() {
    const el = $('tutor-base-state')
    if (isDefault()) {
      el.dataset.state = 'default'
      el.textContent = '공통 지시문: 기본값'
    } else {
      const at = saved.updatedAt?.toMillis?.()
      el.dataset.state = 'custom'
      el.textContent = `공통 지시문: 수정됨${saved.by ? ` · ${saved.by}` : ''}${at ? ` · ${new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}`
    }
  }

  function renderCheck() {
    const text = input.value
    const { sections, warnings } = checkBasePrompt(text)
    $('tutor-base-count').textContent = `${text.length.toLocaleString()} / ${TUTOR_LIMITS.basePrompt.toLocaleString()}`
    $('tutor-base-sections').innerHTML = sections.map((s) => `<span class="tb-sec ${s.ok ? 'is-ok' : 'is-miss'}">${icon(s.ok ? 'check' : 'alert')}${esc(s.name)}</span>`).join('')
    $('tutor-base-warn').innerHTML = warnings.map((w) => `<li>${icon('alert')}<span>${esc(w)}</span></li>`).join('')
    $('tutor-base-warn').hidden = !warnings.length
    const tooShort = text.trim().length < TUTOR_LIMITS.basePromptMin
    const changed = normalizeBasePrompt(text) !== current().trim()
    $('tutor-base-save').disabled = saving || tooShort || !changed
    $('tutor-base-state-edit').textContent = tooShort ? `${TUTOR_LIMITS.basePromptMin}자 이상 입력해 주세요` : changed ? '저장하지 않은 변경 있음' : '저장된 지시문'
    $('tutor-base-state-edit').dataset.state = tooShort ? 'error' : changed ? 'dirty' : 'saved'
    $('tutor-base-default').disabled = text.trim() === TUTOR_PROMPT.trim()
  }

  function open() {
    input.value = current()
    renderCheck()
    dialog.showModal()
    input.focus()
    input.setSelectionRange(0, 0)
    input.scrollTop = 0
  }

  const dirty = () => normalizeBasePrompt(input.value) !== current().trim()
  const confirmClose = () => !dirty() || confirm('저장하지 않은 변경이 있어요. 닫을까요?')

  async function saveText() {
    const text = normalizeBasePrompt(input.value)
    if (text.length < TUTOR_LIMITS.basePromptMin) return
    saving = true
    renderCheck()
    try {
      const ref = doc(db, 'tutorConfig', BASE_PROMPT_DOC)
      // 기본 지시문과 같으면 문서를 지워 코드의 기본값을 따르게 함 (나중에 기본값이 바뀌어도 반영)
      if (text === TUTOR_PROMPT.trim()) {
        await deleteDoc(ref)
        saved = null
      } else {
        await setDoc(ref, { prompt: text, updatedAt: serverTimestamp(), by: getAdmin()?.name ?? '' })
        saved = { prompt: text, by: getAdmin()?.name ?? '', updatedAt: { toMillis: () => Date.now() } }
      }
      renderStatus()
      onChange()
      dialog.close()
      toast({ icon: 'bot', tone: 'green', title: '공통 지시문을 적용했어요', body: '모든 학생의 AI 튜터가 다음 질문부터 새 지시문을 사용해요.' })
    } catch (err) {
      console.error(err)
      toast({
        icon: 'alert',
        tone: 'rose',
        title: '공통 지시문을 저장하지 못했어요',
        body: err?.code === 'permission-denied' ? 'firestore.rules에 추가된 tutorConfig/base 규칙을 게시했는지 확인해 주세요.' : err.message,
        duration: 9000,
      })
    } finally {
      saving = false
      if (dialog.open) renderCheck()
    }
  }

  input.addEventListener('input', renderCheck)
  input.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault()
      if (!$('tutor-base-save').disabled) saveText()
    }
  })
  $('tutor-base-save').addEventListener('click', saveText)
  $('tutor-base-default').addEventListener('click', () => {
    input.value = TUTOR_PROMPT
    renderCheck()
    input.focus()
  })
  dialog.addEventListener('click', (e) => {
    if ((e.target === dialog || e.target.closest('[data-tb-close]')) && confirmClose()) dialog.close()
  })
  dialog.addEventListener('cancel', (e) => {
    if (!confirmClose()) e.preventDefault()
  })

  renderStatus()

  return {
    open,
    current,
    isDefault,
    /** Firestore tutorConfig/base 문서 (없으면 null) */
    set(data) {
      const next = data?.prompt ? { prompt: normalizeBasePrompt(data.prompt), by: data.by ?? '', updatedAt: data.updatedAt } : null
      if (JSON.stringify(next?.prompt ?? null) === JSON.stringify(saved?.prompt ?? null) && next?.by === saved?.by) {
        saved = next
        renderStatus()
        return
      }
      saved = next
      renderStatus()
      onChange()
    },
  }
}
