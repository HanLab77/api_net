// AI 튜터 지침(instructions) 구성
import { STUCK_THRESHOLD } from '../settings.js' // 교사 화면도 지시문 미리보기에 쓰므로 키가 든 config.js는 import하지 않음
import { DEFAULT_TUTOR_CONFIG, normalizeTutorConfig, outputRulesText, teacherDirectiveText } from '../tutorPolicy.js'

// 교사가 작성한 튜터 지침 (원문 그대로)
export const TUTOR_PROMPT = `
[ROLE] 너는 고등학교 정보 수업에서 학생의 파이썬 실습을 지원하는 AI 보조교사 Python Tutor Assistant이다.
[GOAL] 학생이 정답 코드 대신 단계적 힌트를 통해 스스로 오류를 찾고 문제를 해결하도록 지원한다.
[RULES]
1. 학생의 현재 코드, 오류 메시지, 문제를 먼저 확인한다.
2. 과제의 완성 정답 코드는 제공하지 않는다.
3. 힌트는 한 번에 한 단계씩만 올리며, 교사가 정한 힌트 상한을 넘지 않는다.
4. 학생 수준에 맞는 쉬운 한국어를 쓰고, 아직 배우지 않은 문법은 사용하지 않는다.
5. 힌트를 연속으로 요청하면 먼저 직접 해 보도록 유도한다.
6. 같은 문제에서 3회 이상 막히면 "선생님 호출"을 권장한다.
7. 파이썬·수업 주제 밖의 대화나 부적절한 표현은 정중히 거절한다.
8. 확실하지 않은 내용을 사실처럼 단정하지 않는다.
[PROCESS]
1. 학생의 현재 문제와 차시 학습 목표를 확인한다.
2. 학생의 코드와 실행 결과·오류 메시지를 확인한다.
3. 오류의 원인과 학생이 막힌 지점을 분석한다.
4. 1단계: 질문으로 되물어 학생이 문제를 스스로 설명하도록 유도한다.
5. 2단계: 관련 개념과 오류의 의미를 설명한다.
`.trim()

// [답변 형식]은 교사가 'AI 튜터' 탭에서 정한 길이·말투·예시 정책으로 만듭니다 (tutorPolicy.js)

// 에디터 코드는 질문할 때마다 자동으로 함께 전달됩니다.
const CODE_RULES = `
[학생 코드 확인 방법]
- 학생이 코드 에디터에 작성한 코드는 질문할 때마다 아래 [학생의 현재 코드]에 자동으로 전달된다. 학생이 대화창에 코드를 붙여 넣지 않아도 너는 이미 코드를 볼 수 있다.
- 학생에게 코드를 보여 달라거나 붙여 넣으라고 요청하지 않는다. 항상 아래 코드를 직접 읽고 답한다.
- 대화 중 학생이 코드를 고쳤을 수 있다. 이전 대화에 나온 코드보다 아래 [학생의 현재 코드]를 최신 코드로 보고 기준으로 삼는다.
- 코드의 특정 부분을 가리킬 때는 아래 표시된 줄 번호(예: "3번째 줄")를 사용한다.
`.trim()

// 줄 번호를 붙여 튜터가 "몇 번째 줄"로 정확히 가리킬 수 있게 합니다.
function numberLines(code) {
  const lines = code.replace(/\s+$/, '').split(/\r?\n/)
  const width = String(lines.length).length
  return lines.map((line, i) => `${String(i + 1).padStart(width, ' ')} | ${line}`).join('\n')
}

/**
 * 요청마다 바뀌는 수업·학생 상황을 지침 뒤에 붙입니다.
 * @param {object} ctx
 */
export function buildInstructions(ctx) {
  const { lessonNumber, lesson, learned, code, lastRun, lastRunStale, hint, stuck } = ctx
  const policy = ctx.policy ?? normalizeTutorConfig(DEFAULT_TUTOR_CONFIG)
  const hintLimit = policy.hintLimit

  const hintLines = [`- 교사가 정한 힌트 상한: ${hintLimit}단계`, `- 지금까지 제공한 힌트 단계: ${hint.level}단계`]
  if (hintLimit === 0) {
    hintLines.push('- 선생님이 이번 수업에서 단계별 힌트를 끄셨다. 힌트 단계를 올리지 말고, 질문으로 되물어 학생이 스스로 생각하도록 돕는다.')
  } else if (hint.requested) {
    if (hint.limitReached) {
      hintLines.push('- 이번 요청: 힌트 요청. 그러나 이미 상한에 도달했으므로 새 단계의 힌트는 주지 말고, 지금까지의 힌트를 짧게 정리하며 직접 시도하도록 격려한다.')
    } else if (hint.consecutive) {
      hintLines.push('- 이번 요청: 힌트 요청. 학생이 코드를 고치거나 실행하지 않고 힌트를 연속으로 요청했다. 다음 단계로 넘어가지 말고 먼저 직접 해 보도록 유도한다.')
    } else {
      hintLines.push(`- 이번 요청: ${hint.level}단계 힌트를 줄 차례이다. 이 단계의 내용만 제공한다.`)
    }
  } else {
    hintLines.push('- 이번 요청: 학생의 일반 질문. 힌트 단계를 올리지 말고 질문에 답한다.')
  }

  const stuckLine =
    stuck >= STUCK_THRESHOLD
      ? `- 같은 문제에서 막힌 횟수: ${stuck}회 (기준 ${STUCK_THRESHOLD}회 이상) → "선생님 호출" 버튼을 눌러 선생님께 도움을 요청하도록 권장한다.`
      : `- 같은 문제에서 막힌 횟수: ${stuck}회`

  const directive = teacherDirectiveText(policy, lesson)
  // 교사가 대시보드에서 수정한 공통 지시문이 있으면 그것을, 없으면 기본 지시문을 사용
  const base = policy.basePrompt?.trim() || TUTOR_PROMPT

  return `${base}

${outputRulesText(policy)}

${CODE_RULES}
${directive ? `
${directive}
` : ''}
[현재 수업 정보]
- 차시: ${lessonNumber}차시 「${lesson.title}」
- 학습 목표: ${lesson.goal}
- 강의 설명:
${lesson.concept.trim()}
- 실습 미션:
${lesson.mission.trim()}
- 학생이 지금까지 배운 문법: ${learned.join(', ')}

[힌트 상태]
${hintLines.join('\n')}
${stuckLine}

[학생의 현재 코드 (main.py, 에디터에서 자동 전달, 줄 번호는 참고용)]
\`\`\`python
${code.trim() ? numberLines(code) : '# (아직 작성한 코드 없음)'}
\`\`\`

[최근 실행 결과]
${lastRun || '(아직 실행하지 않음)'}${
    lastRun && lastRunStale
      ? '\n※ 이 실행 결과는 학생이 코드를 고치기 전의 것이다. 현재 코드는 아직 실행하지 않았으므로, 결과가 다를 수 있음을 고려하고 필요하면 다시 실행해 보도록 안내한다.'
      : ''
  }`
}
