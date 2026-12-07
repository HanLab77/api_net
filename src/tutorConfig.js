// 학생 화면: 교사가 정한 AI 튜터 운영 정책을 실시간으로 받아 적용
// - tutorConfig/global : 전체 학생 공통 설정
// - tutorConfig/class_* : 반별 설정 (uids에 내 uid가 있으면 전체 설정 대신 적용)
// - tutorConfig/student_{uid} : 나만의 개별 설정 (반 · 전체 설정보다 우선)
// - tutorConfig/base : 교사가 수정한 공통 지시문 ([ROLE] ~ [PROCESS], 모든 학생 공통)
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore'
import { db } from './firebaseConfig.js'
import { BASE_PROMPT_DOC, DEFAULT_TUTOR_CONFIG, normalizeBasePrompt, normalizeTutorConfig } from './tutorPolicy.js'

let globalConfig = null
let classConfig = null // 반 설정 또는 개별 설정 (개별 설정이 우선)
let basePrompt = '' // 교사가 수정한 공통 지시문 ('' = 기본 지시문)
let current = normalizeTutorConfig(DEFAULT_TUTOR_CONFIG)
const listeners = new Set()

function update() {
  const source = classConfig ?? globalConfig
  current = { ...normalizeTutorConfig(source ?? DEFAULT_TUTOR_CONFIG), scope: classConfig?.scope ?? 'global', group: classConfig?.group ?? '', basePrompt }
  for (const fn of listeners) fn(current)
}

/** 현재 적용 중인 튜터 정책 */
export const getTutorPolicy = () => current

/** 정책이 바뀔 때마다 호출 (해제 함수 반환) */
export function onTutorPolicyChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 로그인한 학생의 튜터 정책 구독 시작 */
export function startTutorConfig(uid) {
  const warn = (err) => console.warn('AI 튜터 설정을 불러오지 못했어요 (기본 설정으로 동작)', err)
  onSnapshot(
    doc(db, 'tutorConfig', 'global'),
    (snap) => {
      globalConfig = snap.exists() ? snap.data() : null
      update()
    },
    warn,
  )
  onSnapshot(
    doc(db, 'tutorConfig', BASE_PROMPT_DOC),
    (snap) => {
      basePrompt = snap.exists() ? normalizeBasePrompt(snap.data().prompt) : ''
      update()
    },
    warn,
  )
  onSnapshot(
    query(collection(db, 'tutorConfig'), where('uids', 'array-contains', uid)),
    (snap) => {
      // 개별 설정 → 반 설정 순. 같은 종류가 여럿이면 가장 최근에 저장한 설정
      const rank = (d) => (d.scope === 'student' ? 0 : 1)
      const docs = snap.docs
        .map((d) => d.data())
        .sort((a, b) => rank(a) - rank(b) || (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0))
      classConfig = docs[0] ?? null
      update()
    },
    warn,
  )
}
