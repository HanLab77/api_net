// ===== OpenAI Responses API =====
// 참고: https://developers.openai.com/api/docs/guides/text
export const API_URL = 'https://api.openai.com/v1/responses'
export const MODEL = 'gpt-6.1-terra'
// 주의: VITE_ 로 시작하는 환경 변수는 빌드 결과물(JS)에 그대로 포함됩니다.
export const API_KEY = (import.meta.env.VITE_OPENAI_API_KEY ?? '').trim()

// ===== 교사 설정 =====
/** 한 문제에서 받을 수 있는 힌트 단계 상한 (1단계: 되묻기 질문, 2단계: 개념·오류 설명) */
export const HINT_LIMIT = 2
/** 같은 문제에서 이 횟수 이상 막히면 '선생님 호출'을 권장 */
export const STUCK_THRESHOLD = 3

// ===== 실행 환경 =====
/** 코드 1회 실행 제한 시간 (무한 반복 방지) */
export const RUN_TIMEOUT_MS = 8000
