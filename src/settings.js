// 교사 설정 · 실행 환경 (비밀 값이 없으므로 학생 화면과 교사 대시보드에서 함께 사용)

/** 한 문제에서 받을 수 있는 힌트 단계 상한 (1단계: 되묻기 질문, 2단계: 개념·오류 설명) */
export const HINT_LIMIT = 2
/** 같은 문제에서 이 횟수 이상 막히면 '선생님 호출'을 권장 */
export const STUCK_THRESHOLD = 3

/** 코드 1회 실행 제한 시간 (무한 반복 방지) */
export const RUN_TIMEOUT_MS = 8000
