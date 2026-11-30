// 학생 학습 진단 (교사 대시보드용, 규칙 기반 · API 키 불필요)
// 입력: 학생 기록(progress: 차시별 진도·막힘·힌트·AI 대화) + 활동 기록(activity: 실행·채점·질문·호출)
// 출력: AI 튜터 대화 분석 + 역량 지표 + 잘하는 점 / 어려워하는 점 / 부족한 개념 / 지도 제안
import { LESSONS } from './data/lessons.js'
import { STUCK_THRESHOLD } from './settings.js'

// ---------- AI 튜터 대화 분석 ----------

/** 학생 메시지 종류 (학생 화면의 버튼 문구 기준) */
export const MESSAGE_KINDS = {
  hint: { label: '힌트 요청', tone: 'orange', icon: 'bulb' },
  error: { label: '오류 설명 요청', tone: 'rose', icon: 'alert' },
  review: { label: '코드 점검 요청', tone: 'cyan', icon: 'scan' },
  grade: { label: '채점 실패 질문', tone: 'purple', icon: 'clipboard' },
  question: { label: '직접 질문', tone: 'indigo', icon: 'message' },
}

export function messageKind(text = '') {
  const t = text.trim()
  if (t === '힌트를 주세요.') return 'hint'
  if (/오류가 났어요|오류가 무슨 뜻|오류.*뜻인지/.test(t)) return 'error'
  if (/점검해 주세요/.test(t)) return 'review'
  if (/채점에서 실패/.test(t)) return 'grade'
  return 'question'
}

/** 학생이 직접 쓴 질문에서 찾는 주제 */
const TOPICS = [
  { id: 'answer', label: '정답 요구', warn: true, re: /정답|답(을|좀| 좀)? ?(알려|주세요|줘)|코드(를|좀)? ?(짜|써|알려)|그냥 알려|답 뭐/ },
  { id: 'lost', label: '막막함 표현', warn: true, re: /모르겠|모름|어려워|어렵|못하겠|헷갈|이해가 안|이해 안|감이 안/ },
  { id: 'error', label: '오류 해석', re: /오류|에러|error|빨간|안 ?돼|안 ?되|실행이 안/i },
  { id: 'why', label: '원리·이유', re: /왜|이유|어째서|원리|의미|무슨 뜻/ },
  { id: 'how', label: '해결 방법', re: /어떻게|방법|뭘 해야|무엇을 해야|어떡/ },
  { id: 'input', label: 'input · 형 변환', re: /input|int\(|int |형 ?변환|문자열|숫자로/i },
  { id: 'output', label: '출력 형식', re: /print|출력|띄어쓰기|줄바꿈|공백/i },
  { id: 'cond', label: '조건문', re: /\bif\b|elif|else|조건|짝수|홀수|등급/i },
  { id: 'loop', label: '반복문', re: /\bfor\b|while|range|반복|무한/i },
  { id: 'list', label: '리스트', re: /리스트|list|append|split|평균|최댓값|최솟값/i },
  { id: 'func', label: '함수', re: /함수|\bdef\b|return|매개변수/i },
  { id: 'var', label: '변수 · 연산', re: /변수|연산|나머지|몫|%|\/\//i },
]

export function topicsOf(text = '') {
  return TOPICS.filter((t) => t.re.test(text))
}

/**
 * 학생의 AI 튜터 대화를 차시별로 정리합니다.
 * @returns {{ lessons: object[], totals: object, topics: object[] }}
 */
export function analyzeChats(progress = {}) {
  const totals = { questions: 0, hint: 0, error: 0, review: 0, grade: 0, question: 0 }
  const topicCount = new Map()
  const lessons = []

  LESSONS.forEach((lesson, index) => {
    const chat = Array.isArray(progress[lesson.id]?.chat) ? progress[lesson.id].chat : []
    if (!chat.length) return
    const turns = []
    chat.forEach((m, i) => {
      if (m.role !== 'user') return
      const kind = messageKind(m.content)
      const reply = chat[i + 1]?.role === 'assistant' ? chat[i + 1].content : ''
      const topics = kind === 'question' ? topicsOf(m.content) : []
      topics.forEach((t) => topicCount.set(t.id, { ...t, count: (topicCount.get(t.id)?.count ?? 0) + 1 }))
      totals.questions += 1
      totals[kind] += 1
      turns.push({ kind, text: m.content, reply, topics })
    })
    if (turns.length) {
      const kinds = turns.reduce((acc, t) => ((acc[t.kind] = (acc[t.kind] ?? 0) + 1), acc), {})
      lessons.push({ lesson, index, turns, kinds, messages: chat.length })
    }
  })

  return {
    lessons: lessons.sort((a, b) => b.turns.length - a.turns.length || a.index - b.index),
    totals,
    topics: [...topicCount.values()].sort((a, b) => b.count - a.count),
  }
}

// ---------- 오류 유형 → 부족한 개념 ----------

export const ERROR_CONCEPTS = {
  SyntaxError: { concept: '기본 문법 (괄호·따옴표·콜론)', tip: '괄호·따옴표 짝과 if/for 끝의 콜론(:)을 스스로 점검하는 체크리스트를 주세요.' },
  IndentationError: { concept: '들여쓰기와 코드 블록', tip: 'if·for·def 아래 줄이 같은 칸만큼 들여써져야 하는 이유를 블록 개념으로 설명해 주세요.' },
  NameError: { concept: '변수 정의와 이름', tip: '변수를 먼저 만든 뒤 사용해야 한다는 순서와 철자·대소문자 확인 습관을 지도해 주세요.' },
  TypeError: { concept: '자료형과 형 변환 (int·str)', tip: 'input()은 항상 문자열을 돌려준다는 점을 짚고, type()으로 자료형을 직접 확인해 보게 하세요.' },
  ValueError: { concept: '입력값 형 변환', tip: 'int()에 어떤 값이 들어가는지 입력값 칸과 함께 확인하게 하세요.' },
  EOFError: { concept: 'input()과 입력값 개수', tip: 'input() 호출 횟수와 입력값 줄 수를 맞추는 연습을 시켜 주세요.' },
  Timeout: { concept: '반복문 종료 조건', tip: '반복 변수의 값이 매 회 어떻게 바뀌는지 표로 추적해 보게 하세요. (무한 반복)' },
  ZeroDivisionError: { concept: '연산 전 조건 확인', tip: '나누기 전에 0인지 확인하는 조건문을 생각해 보게 하세요.' },
  IndexError: { concept: '리스트 인덱스 범위', tip: '리스트 길이와 인덱스가 0부터 시작함을 그림으로 확인하게 하세요.' },
  AttributeError: { concept: '메서드 사용법', tip: '자료형마다 쓸 수 있는 기능(메서드)이 다름을 예시로 보여 주세요.' },
}

// ---------- 종합 진단 ----------

const LEVELS = [
  { min: 0.75, label: '상', tone: 'green' },
  { min: 0.45, label: '중', tone: 'orange' },
  { min: 0, label: '하', tone: 'rose' },
]
const levelOf = (v) => LEVELS.find((l) => v >= l.min)
const clamp01 = (v) => Math.min(Math.max(v, 0), 1)
const pct = (v) => `${Math.round(v * 100)}%`

/**
 * @param {object} s 교사 대시보드의 학생 정보 (progress, doneCount, runs, asks, loginCount, lastActive …)
 * @param {object[] | null} activity 학생 활동 기록 (불러오는 중이면 null)
 */
export function evaluateStudent(s, activity) {
  const acts = activity ?? []
  const chats = analyzeChats(s.progress)
  const progress = s.progress ?? {}

  // 차시별 지표
  const perLesson = LESSONS.map((lesson, index) => {
    const r = progress[lesson.id] ?? {}
    const runs = acts.filter((a) => a.lessonId === lesson.id && a.type === 'run')
    const errors = runs.filter((a) => !a.ok && a.errorType && a.errorType !== 'Stopped')
    const calls = acts.filter((a) => a.lessonId === lesson.id && a.type === 'teacherCall').length
    const chat = chats.lessons.find((c) => c.lesson.id === lesson.id)
    const questions = chat?.turns.length ?? 0
    const started = Boolean(r.done || r.runCount || r.code || questions)
    const attempts = r.gradeCount ?? 0
    const score =
      (r.stuck ?? 0) * 2 +
      Math.max(0, attempts - 1) * 1.2 +
      (r.hintLevel ?? 0) * 1.5 +
      questions * 0.6 +
      calls * 3 +
      errors.length * 0.3 +
      (!r.done && (r.runCount ?? 0) >= 6 ? 2 : 0)
    return { lesson, index, r, started, done: Boolean(r.done), attempts, errors, calls, questions, score }
  })

  const started = perLesson.filter((l) => l.started)
  const done = perLesson.filter((l) => l.done)
  const difficult = started.filter((l) => l.score >= 4 || (l.r.stuck ?? 0) >= STUCK_THRESHOLD).sort((a, b) => b.score - a.score)
  const strong = done.filter((l) => l.attempts <= 1 && (l.r.hintLevel ?? 0) === 0 && (l.r.stuck ?? 0) === 0 && l.calls === 0)

  // 오류 유형 빈도
  const errorCounts = new Map()
  acts.filter((a) => a.type === 'run' && !a.ok && a.errorType && a.errorType !== 'Stopped').forEach((a) => {
    errorCounts.set(a.errorType, (errorCounts.get(a.errorType) ?? 0) + 1)
  })
  const errorTypes = [...errorCounts.entries()].map(([type, count]) => ({ type, count, ...(ERROR_CONCEPTS[type] ?? {}) })).sort((a, b) => b.count - a.count)
  const totalRuns = acts.filter((a) => a.type === 'run').length
  const totalErrors = errorTypes.reduce((n, e) => n + e.count, 0)
  const teacherCalls = acts.filter((a) => a.type === 'teacherCall').length
  const hintsUsed = Object.values(progress).reduce((n, r) => n + (r.hintLevel ?? 0), 0)

  // 역량 지표 (0~1)
  const avgAttempts = done.length ? done.reduce((n, l) => n + Math.max(l.attempts, 1), 0) / done.length : 0
  const solving = done.length ? clamp01(1 - (avgAttempts - 1) / 3) * 0.6 + (done.filter((l) => l.attempts <= 1).length / done.length) * 0.4 : started.length ? 0.2 : 0
  const selfDirected = started.length
    ? clamp01(1 - hintsUsed / (started.length * 2) * 0.6 - teacherCalls / started.length * 0.3 - (chats.totals.hint / Math.max(started.length * 3, 1)) * 0.3)
    : 0
  const debugging = totalRuns ? clamp01(1 - totalErrors / totalRuns) * 0.5 + (difficult.filter((l) => l.done).length / Math.max(difficult.length, 1)) * 0.5 : started.length ? 0.4 : 0
  const engagement = clamp01((s.loginCount ?? 0) / 8) * 0.3 + clamp01((s.runs ?? 0) / 40) * 0.4 + clamp01(started.length / LESSONS.length) * 0.3
  const metrics = [
    { id: 'solving', label: '과제 해결력', value: solving, desc: `완료 미션 평균 채점 ${avgAttempts ? avgAttempts.toFixed(1) : '-'}회` },
    { id: 'self', label: '자기 주도성', value: selfDirected, desc: `힌트 ${hintsUsed}단계 · 선생님 호출 ${teacherCalls}회` },
    { id: 'debug', label: '오류 해결력', value: debugging, desc: totalRuns ? `실행 ${totalRuns}회 중 오류 ${totalErrors}회 (${pct(totalErrors / totalRuns)})` : '실행 기록 없음' },
    { id: 'engage', label: '학습 참여도', value: engagement, desc: `로그인 ${s.loginCount ?? 0}회 · 실행 ${s.runs ?? 0}회` },
  ].map((m) => ({ ...m, level: levelOf(m.value) }))

  // 부족한 개념 (오류 유형 + 어려운 차시의 문법 + 질문 주제)
  const weak = new Map()
  const addWeak = (label, reason, weight) => {
    const cur = weak.get(label) ?? { label, reasons: [], weight: 0 }
    if (!cur.reasons.includes(reason)) cur.reasons.push(reason)
    cur.weight += weight
    weak.set(label, cur)
  }
  errorTypes.filter((e) => e.concept && e.count >= 2).forEach((e) => addWeak(e.concept, `${e.type} ${e.count}회`, e.count))
  difficult.slice(0, 3).forEach((l) => l.lesson.concepts.forEach((c) => addWeak(c, `${l.index + 1}차시에서 막힘`, l.score / 3)))
  chats.topics.filter((t) => !t.warn && t.count >= 2).forEach((t) => addWeak(t.label, `AI 질문 ${t.count}회`, t.count))
  const weakConcepts = [...weak.values()].sort((a, b) => b.weight - a.weight).slice(0, 6)

  // 잘하는 점
  const strengths = []
  if (strong.length) strengths.push(`${strong.map((l) => `${l.index + 1}차시 「${l.lesson.title}」`).slice(0, 3).join(', ')}를 힌트 없이 한 번에 해결했어요.`)
  if (done.length && avgAttempts <= 1.5) strengths.push(`완료한 미션의 평균 채점 횟수가 ${avgAttempts.toFixed(1)}회로, 문제를 정확히 이해하고 풀어요.`)
  if (difficult.some((l) => l.done)) strengths.push(`어려웠던 ${difficult.filter((l) => l.done).map((l) => `${l.index + 1}차시`).join(', ')}도 끝까지 해결해 낸 끈기가 있어요.`)
  if (chats.totals.question >= 2 && !chats.topics.some((t) => t.id === 'answer'))
    strengths.push(`AI 튜터에게 직접 질문 ${chats.totals.question}회 — 모르는 것을 스스로 묻는 태도가 좋아요.`)
  if (chats.topics.some((t) => t.id === 'why')) strengths.push('"왜"를 묻는 질문이 있어 원리를 이해하려는 태도가 보여요.')
  if ((s.streak ?? 0) >= 3) strengths.push(`${s.streak}일 연속으로 학습하고 있어요.`)
  if (!strengths.length && done.length) strengths.push(`미션 ${done.length}개를 완료했어요.`)

  // 어려워하는 점
  const difficulties = []
  difficult.slice(0, 3).forEach((l) => {
    const parts = []
    if ((l.r.stuck ?? 0) > 0) parts.push(`막힘 ${l.r.stuck}회`)
    if (l.attempts > 1) parts.push(`채점 ${l.attempts}회`)
    if ((l.r.hintLevel ?? 0) > 0) parts.push(`힌트 ${l.r.hintLevel}단계`)
    if (l.questions) parts.push(`AI 질문 ${l.questions}회`)
    if (l.calls) parts.push(`선생님 호출 ${l.calls}회`)
    if (l.errors.length) parts.push(`오류 ${l.errors.length}회`)
    difficulties.push(`${l.index + 1}차시 「${l.lesson.title}」${l.done ? '(결국 해결)' : '(미해결)'} — ${parts.join(', ')}`)
  })
  errorTypes.slice(0, 2).filter((e) => e.count >= 2).forEach((e) => difficulties.push(`${e.type} 오류를 ${e.count}번 겪었어요 → ${e.concept ?? '오류 메시지 해석'}`))
  const answerSeeking = chats.topics.find((t) => t.id === 'answer')
  if (answerSeeking) difficulties.push(`AI 튜터에게 정답을 바로 요구한 질문이 ${answerSeeking.count}번 있어요.`)
  const lost = chats.topics.find((t) => t.id === 'lost')
  if (lost) difficulties.push(`"모르겠다·어렵다"는 표현이 ${lost.count}번 나왔어요. 정서적 지원이 필요할 수 있어요.`)

  // 지도 제안
  const tips = []
  errorTypes.filter((e) => e.tip && e.count >= 2).slice(0, 2).forEach((e) => tips.push(e.tip))
  if (answerSeeking || chats.totals.hint >= started.length * 2)
    tips.push('정답이나 힌트를 바로 찾기보다, 문제가 요구하는 입력·출력을 말로 설명해 보게 하는 질문으로 시작해 주세요.')
  if (difficult.some((l) => (l.r.stuck ?? 0) >= STUCK_THRESHOLD) && chats.totals.questions === 0 && teacherCalls === 0)
    tips.push('여러 번 막혔는데도 도움을 요청하지 않았어요. 먼저 다가가 상황을 확인해 주세요.')
  if (teacherCalls >= 2) tips.push(`선생님 호출이 ${teacherCalls}번 있었어요. 다음 시간에 짧은 개별 지도를 계획해 보세요.`)
  if (done.some((l) => l.attempts >= 3) && totalErrors <= 1)
    tips.push('오류는 적은데 채점을 여러 번 했어요. "기대 출력"과 "내 출력"을 한 글자씩 비교하는 습관을 지도해 주세요.')
  if (lost) tips.push('짧은 칭찬과 함께 작은 단계(한 줄씩 실행)로 나눠 성공 경험을 만들어 주세요.')
  if (s.lastActive && Date.now() - s.lastActive > 7 * 86400000) tips.push('일주일 넘게 접속하지 않았어요. 학습 참여를 독려해 주세요.')
  if (!difficult.length && done.length >= 3) tips.push('기본 미션을 안정적으로 해결해요. 조건을 바꾼 심화 과제를 제시해 보세요.')
  if (!tips.length) tips.push(started.length ? '현재 특별한 어려움은 보이지 않아요. 진행 상황을 계속 지켜봐 주세요.' : '아직 학습 기록이 거의 없어요. 첫 미션을 시작하도록 안내해 주세요.')

  // 요약
  const name = s.name
  const overall = metrics.reduce((n, m) => n + m.value, 0) / metrics.length
  const overallLevel = levelOf(overall)
  let summary
  if (!started.length) {
    summary = `${name} 학생은 아직 실습을 시작하지 않았어요.`
  } else {
    summary = `${name} 학생은 ${LESSONS.length}개 차시 중 ${done.length}개를 완료했고, ${started.length - done.length}개를 진행 중이에요.`
    if (weakConcepts.length) summary += ` 주로 ${weakConcepts.slice(0, 2).map((w) => `'${w.label}'`).join(', ')}에서 어려움을 보여요.`
    if (chats.totals.questions) summary += ` AI 튜터에게 ${chats.totals.questions}번 도움을 받았고(힌트 ${chats.totals.hint}회),`
    else summary += ' AI 튜터는 거의 사용하지 않았고,'
    summary += teacherCalls ? ` 선생님 호출은 ${teacherCalls}번이었어요.` : ' 선생님 호출은 없었어요.'
  }

  // 차시별 현황 (진단 창 · 복사 텍스트용)
  const difficultIds = new Set(difficult.map((l) => l.lesson.id))
  const strongIds = new Set(strong.map((l) => l.lesson.id))
  const lessons = perLesson.map((l) => ({
    id: l.lesson.id,
    index: l.index,
    title: l.lesson.title,
    status: l.done ? 'done' : l.started ? 'progress' : 'todo',
    attempts: l.attempts,
    runs: l.r.runCount ?? 0,
    hints: l.r.hintLevel ?? 0,
    stuck: l.r.stuck ?? 0,
    questions: l.questions,
    errors: l.errors.length,
    calls: l.calls,
    flag: difficultIds.has(l.lesson.id) ? 'difficult' : strongIds.has(l.lesson.id) ? 'strong' : null,
  }))

  return {
    summary,
    lessons,
    overallLevel,
    metrics,
    strengths,
    difficulties,
    weakConcepts,
    tips,
    errorTypes,
    chats,
    difficultLessons: difficult,
    activityLoaded: activity !== null,
  }
}

/** 상담 기록·메모용 텍스트 */
export function evaluationText(s, ev) {
  const lines = [
    `[학습 진단] ${s.name} (${new Date().toLocaleDateString('ko-KR')})`,
    ev.summary,
    '',
    `■ 역량 지표: ${ev.metrics.map((m) => `${m.label} ${m.level.label}`).join(' · ')}`,
  ]
  if (ev.strengths.length) lines.push('', '■ 잘하는 점', ...ev.strengths.map((t) => `- ${t}`))
  if (ev.difficulties.length) lines.push('', '■ 어려워하는 점', ...ev.difficulties.map((t) => `- ${t}`))
  if (ev.weakConcepts.length) lines.push('', `■ 보충이 필요한 개념: ${ev.weakConcepts.map((w) => w.label).join(', ')}`)
  lines.push('', '■ 지도 제안', ...ev.tips.map((t) => `- ${t}`))

  lines.push('', '■ 차시별 현황')
  const started = ev.lessons.filter((l) => l.status !== 'todo')
  started.forEach((l) => {
    const parts = [`채점 ${l.attempts}회`, `실행 ${l.runs}회`]
    if (l.hints) parts.push(`힌트 ${l.hints}단계`)
    if (l.stuck) parts.push(`막힘 ${l.stuck}회`)
    if (l.questions) parts.push(`AI 질문 ${l.questions}회`)
    if (l.errors) parts.push(`오류 ${l.errors}회`)
    if (l.calls) parts.push(`선생님 호출 ${l.calls}회`)
    const flag = l.flag === 'difficult' ? ' ※ 어려움' : l.flag === 'strong' ? ' ※ 한 번에 해결' : ''
    lines.push(`- ${l.index + 1}차시 ${l.title}: ${l.status === 'done' ? '완료' : '진행 중'} (${parts.join(', ')})${flag}`)
  })
  const todo = ev.lessons.filter((l) => l.status === 'todo')
  if (todo.length) lines.push(`- 미시작: ${todo.map((l) => `${l.index + 1}차시`).join(', ')}`)
  if (!started.length) lines.push('- 아직 시작한 차시가 없어요.')
  return lines.join('\n')
}
