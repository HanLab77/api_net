// OpenAI Responses API 호출 모듈 (교육용: 브라우저에서 직접 호출)
// 참고 문서
// - 텍스트 생성:     https://developers.openai.com/api/docs/guides/text
// - 대화 상태 관리:  https://developers.openai.com/api/docs/guides/conversation-state
// - 오류 코드:       https://developers.openai.com/api/docs/guides/error-codes
import { API_KEY, API_URL, MODEL } from '../config.js'

/**
 * @param {{ instructions: string, input: { role: 'user' | 'assistant', content: string }[] }} params
 * @param {(log: object) => void} [onLog] 요청·응답 원문을 확인하기 위한 콜백 (API 로그 창)
 * @returns {Promise<{ text: string, data: object }>}
 */
export async function createResponse({ instructions, input }, onLog = () => {}) {
  const body = {
    model: MODEL,
    // instructions는 이번 요청에만 적용됩니다. 차시·코드 정보가 매번 바뀌므로 요청마다 새로 만듭니다.
    instructions,
    // 대화 기록 전체를 input 배열로 다시 보냅니다. (role: user / assistant)
    input,
    // 대화를 직접 관리하므로 OpenAI 서버에 응답을 저장하지 않습니다.
    store: false,
  }
  const log = { at: new Date(), request: { method: 'POST', url: API_URL, body }, response: null }

  let res
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify(body),
    })
  } catch (cause) {
    log.response = { error: String(cause) }
    onLog(log)
    throw new ApiError(
      '네트워크 연결에 실패했습니다. 인터넷 연결을 확인하고, 브라우저 확장 프로그램이나 방화벽이 요청을 막고 있지 않은지 확인하세요.',
      { cause },
    )
  }

  const data = await res.json().catch(() => null)
  log.response = { status: res.status, body: data }
  onLog(log)

  if (!res.ok) {
    throw new ApiError(describeError(res.status, data?.error), { status: res.status })
  }

  const text = extractText(data)
  if (!text) {
    const reason = data?.incomplete_details?.reason
    throw new ApiError(
      reason ? `답변이 중간에 끊겼습니다. (사유: ${reason})` : '응답은 받았지만 답변 텍스트가 비어 있습니다.',
      { status: res.status },
    )
  }
  return { text, data }
}

// REST 응답에는 SDK의 output_text 편의 속성이 없습니다.
// output 배열에는 reasoning 등 다른 항목도 섞일 수 있으므로
// type이 'message'인 항목의 'output_text' 조각만 모읍니다.
function extractText(data) {
  return (data?.output ?? [])
    .filter((item) => item.type === 'message')
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === 'output_text')
    .map((part) => part.text)
    .join('')
    .trim()
}

function describeError(status, error) {
  const code = `${error?.code ?? ''} ${error?.type ?? ''}`
  let message
  if (status === 401) {
    message = 'API 키가 올바르지 않습니다. .env.local의 VITE_OPENAI_API_KEY 값을 확인한 뒤 개발 서버를 재시작하세요.'
  } else if (status === 403) {
    message = '접근이 거부되었습니다. 지원되지 않는 국가·지역이거나 이 키에 권한이 없습니다.'
  } else if (status === 404) {
    message = `모델 '${MODEL}'을(를) 찾을 수 없거나 이 계정에서 사용할 수 없습니다. src/config.js의 MODEL 값을 확인하세요.`
  } else if (status === 429 && /quota|credit|spend|usage_limit/.test(code)) {
    message = '사용 한도 또는 크레딧이 부족합니다. OpenAI 대시보드에서 결제·한도 설정을 확인하세요.'
  } else if (status === 429) {
    message = '요청이 너무 많습니다. 잠시 후 다시 시도하세요.'
  } else if (status === 400) {
    message = '요청 형식이 올바르지 않습니다.'
  } else if (status >= 500) {
    message = 'OpenAI 서버에 일시적인 문제가 있습니다. 잠시 후 다시 시도하세요.'
  } else {
    message = `요청이 실패했습니다. (HTTP ${status})`
  }
  return error?.message ? `${message}\n서버 메시지: ${error.message}` : message
}

export class ApiError extends Error {
  constructor(message, { status, cause } = {}) {
    super(message, { cause })
    this.name = 'ApiError'
    this.status = status
  }
}
