// ===== OpenAI Responses API (학생 화면 전용) =====
// 참고: https://developers.openai.com/api/docs/guides/text
export const API_URL = 'https://api.openai.com/v1/responses'
export const MODEL = 'gpt-6.1-terra'
// 주의: VITE_ 로 시작하는 환경 변수는 빌드 결과물(JS)에 그대로 포함됩니다.
// 교사 대시보드 번들에 섞이지 않도록 이 파일은 교사 페이지(admin.js)에서 import하지 않습니다.
export const API_KEY = (import.meta.env.VITE_OPENAI_API_KEY ?? '').trim()

// ===== 교사 설정 · 실행 환경 (settings.js) =====
export { HINT_LIMIT, RUN_TIMEOUT_MS, STUCK_THRESHOLD } from './settings.js'
