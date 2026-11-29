// 학생 활동 기록 연결 지점
// main.js는 logActivity()만 호출하고, 실제 저장 방법(Firestore)은 index.js가 로그인 후 연결합니다.
let logger = null

export function setActivityLogger(fn) {
  logger = fn
}

/**
 * @param {'visit' | 'run' | 'grade' | 'ask' | 'teacherCall'} type
 * @param {object} info
 */
export function logActivity(type, info = {}) {
  logger?.(type, info)
}
