// AI 튜터 패널
import { API_KEY, MODEL, STUCK_THRESHOLD } from '../config.js'
import { getTutorPolicy, onTutorPolicyChange } from '../tutorConfig.js'
import { DEFAULT_OFF_MESSAGE } from '../tutorPolicy.js'
import { renderMarkdown } from '../markdown.js'
import { createResponse } from './openai.js'
import { buildInstructions } from './prompt.js'
import { icon } from '../icons.js'

const STATUS = {
  missing: { text: '키 미설정', tone: 'off' },
  unchecked: { text: '연결 미확인', tone: 'idle' },
  loading: { text: '요청 중…', tone: 'busy' },
  ok: { text: '요청 성공', tone: 'ok' },
  error: { text: '요청 실패', tone: 'error' },
}

/**
 * @param {object} options
 * @param {() => object} options.getContext 현재 차시·코드·실행 결과·학습 기록
 * @param {() => void} options.persist 학습 기록 저장
 * @param {() => void} options.onCallTeacher '선생님 호출' 버튼
 * @param {() => void} [options.onAnswered] 튜터 답변을 정상적으로 받았을 때 (학습 기록·목표 반영)
 */
export function createTutor({ getContext, persist, onCallTeacher, onAnswered = () => {} }) {
  const $ = (id) => document.getElementById(id)
  const els = {
    statusDot: $('tutor-status-dot'),
    statusText: $('tutor-status-text'),
    statusDetail: $('tutor-status-detail'),
    meter: $('tutor-meter'),
    notice: $('tutor-notice'),
    banner: $('teacher-banner'),
    bannerText: $('teacher-banner-text'),
    bannerButton: $('teacher-banner-button'),
    messages: $('tutor-messages'),
    hint: $('tutor-hint'),
    hintLabel: $('tutor-hint-label'),
    quick: document.querySelectorAll('[data-tutor-ask]'),
    form: $('tutor-form'),
    input: $('tutor-input'),
    send: $('tutor-send'),
    reset: $('tutor-reset'),
    logButton: $('tutor-log'),
    dialog: $('api-dialog'),
    dialogBody: $('api-dialog-body'),
  }

  let busy = false
  let renderedLessonId = null
  let lastLog = null
  let policy = getTutorPolicy()
  const defaultPlaceholder = els.input.placeholder

  // ---------- 선생님이 정한 운영 정책 ----------

  /** 이 차시에서 더 할 수 있는 질문 수 (Infinity = 제한 없음) */
  function questionsLeft(record = getContext().record) {
    if (!policy.maxQuestions) return Infinity
    return Math.max(0, policy.maxQuestions - (record.askCount ?? 0))
  }

  /** 지금 질문할 수 없는 이유 (없으면 '') */
  function blockedReason() {
    if (!policy.enabled) return policy.offMessage.trim() || DEFAULT_OFF_MESSAGE
    if (questionsLeft() === 0) return `이 차시에서 AI 튜터에게 할 수 있는 질문 ${policy.maxQuestions}회를 모두 사용했어요. 이제 스스로 해결해 보거나 선생님께 질문해 주세요.`
    return ''
  }

  function renderNotice() {
    const blocked = blockedReason()
    const announcement = policy.announcement.trim()
    els.notice.replaceChildren()
    els.notice.hidden = !blocked && !announcement
    els.notice.dataset.tone = blocked ? 'off' : 'info'
    const add = (iconName, title, text) => {
      const row = document.createElement('div')
      row.className = 'tutor-notice-row'
      row.innerHTML = `${icon(iconName)}<p><b></b><span></span></p>`
      row.querySelector('b').textContent = title
      row.querySelector('span').textContent = text
      els.notice.append(row)
    }
    if (blocked) add(policy.enabled ? 'lock' : 'moon', policy.enabled ? '질문 횟수를 모두 썼어요' : 'AI 튜터 쉬는 중', blocked)
    if (announcement) add('note', '선생님 안내', announcement)
    els.input.placeholder = blocked ? (policy.enabled ? '이 차시의 질문 횟수를 모두 사용했어요' : 'AI 튜터가 꺼져 있어요') : API_KEY ? defaultPlaceholder : els.input.placeholder
  }

  function flashNotice() {
    els.notice.classList.remove('is-flash')
    void els.notice.offsetWidth
    els.notice.classList.add('is-flash')
  }

  // ---------- 상태 ----------

  function setStatus(key, detail = '') {
    const { text, tone } = STATUS[key]
    els.statusText.textContent = text
    els.statusDot.dataset.tone = tone
    els.statusDetail.textContent = detail
    els.statusDetail.hidden = !detail
  }

  function setBusy(value) {
    busy = value
    const disabled = value || !API_KEY || Boolean(blockedReason())
    els.input.disabled = disabled
    els.send.disabled = disabled
    els.hint.disabled = disabled
    els.hint.hidden = policy.hintLimit === 0
    els.quick.forEach((b) => (b.disabled = disabled))
    els.reset.disabled = value
    els.form.setAttribute('aria-busy', String(value))
  }

  // ---------- 렌더링 ----------

  function bubble(role, content) {
    const item = document.createElement('div')
    item.className = `chat-msg chat-${role}`
    if (role === 'assistant') {
      item.innerHTML = renderMarkdown(content, { breaks: true })
    } else {
      item.textContent = content
    }
    els.messages.append(item)
    scrollToEnd()
    return item
  }

  function pendingBubble() {
    const item = document.createElement('div')
    item.className = 'chat-msg chat-assistant chat-pending'
    item.innerHTML = '<span class="typing" aria-hidden="true"><i></i><i></i><i></i></span><span>튜터가 코드를 살펴보는 중…</span>'
    els.messages.append(item)
    scrollToEnd()
    return item
  }

  function errorNotice(message, onRetry) {
    const box = document.createElement('div')
    box.className = 'chat-notice'
    const text = document.createElement('p')
    text.textContent = message
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.className = 'btn btn-sm'
    retry.innerHTML = `${icon('rotate')}<span>다시 시도</span>`
    retry.addEventListener('click', () => {
      box.remove()
      onRetry()
    })
    box.append(text, retry)
    els.messages.append(box)
    scrollToEnd()
  }

  function emptyState() {
    const box = document.createElement('div')
    box.className = 'chat-empty'
    box.innerHTML = `
      <div class="chat-empty-mark">${icon('bot')}</div>
      <p class="chat-empty-title">막히는 부분이 있나요?</p>
      <p>정답 코드 대신 <strong>단계별 힌트</strong>로 스스로 해결하도록 도와드려요.</p>
      <ol class="chat-empty-steps">
        <li><b>1단계</b> 질문으로 생각 정리하기</li>
        <li><b>2단계</b> 개념과 오류의 의미 설명</li>
      </ol>
      <p class="chat-empty-foot">코드와 실행 결과는 질문할 때 자동으로 함께 전달돼요.</p>`
    els.messages.append(box)
  }

  function scrollToEnd() {
    els.messages.scrollTop = els.messages.scrollHeight
  }

  function updateMeta() {
    const { record } = getContext()
    const limit = policy.hintLimit
    const level = Math.min(record.hintLevel, limit)
    els.hintLabel.textContent = level >= limit ? '힌트 모두 사용' : `힌트 받기 ${level + 1}/${limit}`
    const left = questionsLeft(record)
    els.meter.innerHTML = `
      ${
        limit > 0
          ? `<span class="meter-item" title="교사가 정한 힌트 상한: ${limit}단계">
        <span class="meter-label">힌트</span>
        <span class="meter-steps">${Array.from({ length: limit }, (_, i) => `<i class="${i < level ? 'on' : ''}"></i>`).join('')}</span>
        <span class="meter-value">${level}/${limit}</span>
      </span>`
          : '<span class="meter-item" title="선생님이 이번 수업에서 단계별 힌트를 껐어요"><span class="meter-label">힌트</span><span class="meter-value">사용 안 함</span></span>'
      }
      ${
        policy.maxQuestions
          ? `<span class="meter-item${left === 0 ? ' is-empty' : ''}" title="선생님이 정한 이 차시의 질문 횟수">
        <span class="meter-label">남은 질문</span>
        <span class="meter-value">${left}/${policy.maxQuestions}</span>
      </span>`
          : ''
      }
      <span class="meter-item" title="실행 오류 또는 채점 실패 횟수">
        <span class="meter-label">막힘</span>
        <span class="meter-value">${record.stuck}회</span>
      </span>`

    const showBanner = record.stuck >= STUCK_THRESHOLD
    els.banner.hidden = !showBanner
    if (showBanner) {
      const called = getContext().teacherCalled
      els.bannerText.textContent = called
        ? '선생님을 호출했어요. 잠시만 기다려 주세요.'
        : `같은 문제에서 ${record.stuck}번 막혔어요. 선생님께 도움을 요청해 보세요.`
      els.bannerButton.textContent = called ? '호출 취소' : '선생님 호출'
      els.bannerButton.classList.toggle('is-active', called)
    }
    renderNotice()
    setBusy(busy)
  }

  /** 현재 차시의 대화를 다시 그립니다. */
  function render() {
    const { lesson, record } = getContext()
    renderedLessonId = lesson.id
    els.messages.replaceChildren()
    if (!record.chat.length) emptyState()
    for (const msg of record.chat) bubble(msg.role, msg.content)
    updateMeta()
  }

  // ---------- 전송 ----------

  /**
   * @param {string} text 학생 메시지
   * @param {{ hint?: boolean }} options hint: '힌트 받기' 버튼으로 보낸 요청
   */
  async function ask(text, { hint = false } = {}) {
    if (busy || !API_KEY || !text.trim()) return
    if (blockedReason()) {
      renderNotice()
      flashNotice()
      return
    }
    const ctx = getContext()
    const askPolicy = policy
    const { record, lesson } = ctx
    const lessonId = lesson.id

    // 힌트 단계 계산 (응답이 성공했을 때만 기록에 반영)
    const mark = `${hashCode(ctx.code)}:${record.runCount}`
    const hintInfo = { requested: hint, level: record.hintLevel, consecutive: false, limitReached: false }
    if (hint) {
      if (record.hintLevel >= askPolicy.hintLimit) hintInfo.limitReached = true
      else if (record.hintLevel > 0 && record.hintMark === mark) hintInfo.consecutive = true
      else hintInfo.level = record.hintLevel + 1
    }

    const history = [...record.chat, { role: 'user', content: text.trim() }]
    els.messages.querySelector('.chat-empty')?.remove()
    const userBubble = bubble('user', text.trim())
    const pending = pendingBubble()
    setBusy(true)
    setStatus('loading')

    try {
      const { text: reply } = await createResponse(
        { instructions: buildInstructions({ ...ctx, hint: hintInfo, stuck: record.stuck, policy: askPolicy }), input: history },
        (log) => (lastLog = log),
      )
      record.chat = [...history, { role: 'assistant', content: reply }]
      record.askCount = (record.askCount ?? 0) + 1 // 대화를 지워도 줄지 않는 질문 수 (선생님의 질문 횟수 제한용)
      if (hint && !hintInfo.limitReached && !hintInfo.consecutive) {
        record.hintLevel = hintInfo.level
        record.hintMark = mark
      }
      persist()
      if (renderedLessonId === lessonId) {
        pending.replaceWith(bubble('assistant', reply))
      }
      setStatus('ok', `${MODEL} · 응답을 정상적으로 받았어요.`)
      onAnswered()
    } catch (err) {
      console.error(err)
      setStatus('error', err.message)
      if (renderedLessonId === lessonId) {
        pending.remove()
        userBubble.classList.add('is-failed')
        errorNotice(err.message, () => {
          userBubble.remove()
          ask(text, { hint })
        })
      }
    } finally {
      setBusy(false)
      if (renderedLessonId === lessonId) updateMeta()
    }
  }

  function reset() {
    if (busy) return
    const { record } = getContext()
    if (!record.chat.length) return
    record.chat = []
    persist()
    render()
    els.input.focus()
  }

  // ---------- API 로그 창 ----------

  function openLog() {
    if (!lastLog) {
      els.dialogBody.innerHTML = '<p class="dialog-empty">아직 보낸 요청이 없어요. 튜터에게 질문하면 실제 요청과 응답 JSON을 여기에서 볼 수 있어요.</p>'
    } else {
      const { request, response, at } = lastLog
      const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ••••••••  (키는 화면에 표시하지 않음)' }
      els.dialogBody.replaceChildren(
        section(`요청 · ${at.toLocaleTimeString('ko-KR')}`, `${request.method} ${request.url}`, { headers, body: request.body }),
        section('응답', response.status ? `HTTP ${response.status}` : '응답 없음', response.body ?? response),
      )
    }
    els.dialog.showModal()
  }

  function section(title, sub, json) {
    const wrap = document.createElement('section')
    wrap.className = 'dialog-section'
    const head = document.createElement('div')
    head.className = 'dialog-section-head'
    head.innerHTML = `<h3></h3><code></code>`
    head.querySelector('h3').textContent = title
    head.querySelector('code').textContent = sub
    const pre = document.createElement('pre')
    pre.className = 'json'
    pre.textContent = JSON.stringify(json, null, 2)
    wrap.append(head, pre)
    return wrap
  }

  // ---------- 이벤트 ----------

  els.form.addEventListener('submit', (event) => {
    event.preventDefault()
    const text = els.input.value
    if (!text.trim() || busy) return
    els.input.value = ''
    autoResize()
    ask(text)
  })
  els.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      els.form.requestSubmit()
    }
  })
  els.input.addEventListener('input', autoResize)
  els.hint.addEventListener('click', () => ask('힌트를 주세요.', { hint: true }))
  els.quick.forEach((button) => button.addEventListener('click', () => ask(button.dataset.tutorAsk)))
  els.reset.addEventListener('click', reset)
  els.logButton.addEventListener('click', openLog)
  els.bannerButton.addEventListener('click', onCallTeacher)
  els.dialog.addEventListener('click', (event) => {
    if (event.target === els.dialog || event.target.closest('[data-close]')) els.dialog.close()
  })

  function autoResize() {
    els.input.style.height = 'auto'
    els.input.style.height = `${Math.min(els.input.scrollHeight, 140)}px`
  }

  // ---------- 초기 상태 ----------
  if (API_KEY) {
    setStatus('unchecked', '첫 질문을 보내면 실제 요청 결과로 연결 상태를 확인해요.')
  } else {
    setStatus('missing', '.env.local 파일에 VITE_OPENAI_API_KEY를 입력한 뒤 개발 서버를 재시작하세요.')
    els.input.placeholder = 'API 키를 설정하면 튜터를 사용할 수 있어요'
  }
  setBusy(false)

  // 선생님이 대시보드에서 설정을 바꾸면 바로 반영
  onTutorPolicyChange((next) => {
    policy = next
    updateMeta()
  })

  return { render, updateMeta, ask, isBusy: () => busy }
}

function hashCode(text) {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0
  return h
}
