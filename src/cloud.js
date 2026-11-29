// Firebase 연동: Google 로그인 · 역할(학생/관리자) 확인 · 학생 기록 저장 · 로그인/활동 기록
import { onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth'
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore'
import { auth, db, googleProvider } from './firebaseConfig.js'
import { LESSONS } from './data/lessons.js'
import { levelInfo } from './game.js'

export const normalizeEmail = (email) => (email ?? '').trim().toLowerCase()
export const displayNameOf = (user) => user.displayName || normalizeEmail(user.email).split('@')[0] || '학생'

// ---------- 로그인 ----------

export function watchAuth(callback) {
  return onAuthStateChanged(auth, callback)
}

export async function signInWithGoogle() {
  try {
    await signInWithPopup(auth, googleProvider)
  } catch (err) {
    // 팝업이 막힌 환경에서는 페이지 이동 방식으로 로그인
    if (err?.code === 'auth/popup-blocked' || err?.code === 'auth/operation-not-supported-in-environment') {
      await signInWithRedirect(auth, googleProvider)
      return
    }
    throw err
  }
}

export const logout = () => signOut(auth)

// .env의 VITE_ADMIN_UIDS (쉼표로 여러 명 가능) — 로그인 직후 바로 관리자 페이지로 보내기 위한 목록
const ADMIN_UIDS = (import.meta.env.VITE_ADMIN_UIDS ?? '')
  .split(/[,\s;]+/)
  .map((s) => s.trim())
  .filter(Boolean)

/**
 * 관리자 판별 (하나라도 해당하면 관리자)
 * 1. VITE_ADMIN_UIDS에 UID가 있음
 * 2. Firestore admins/{UID} 문서가 있음
 * 3. Firestore admins/{소문자 이메일} 문서가 있음
 * 실제 데이터 접근 권한은 firestore.rules가 2·3번 문서로 확인합니다.
 */
export async function checkAdmin(user) {
  if (!user) return false
  if (ADMIN_UIDS.includes(user.uid)) return true
  const ids = [user.uid, normalizeEmail(user.email)].filter(Boolean)
  for (const id of ids) {
    try {
      if ((await getDoc(doc(db, 'admins', id))).exists()) return true
    } catch (err) {
      console.warn(`관리자 확인 실패 (admins/${id})`, err)
    }
  }
  return false
}

export function authErrorMessage(err) {
  const code = err?.code ?? ''
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return '로그인 창이 닫혔어요. 다시 시도해 주세요.'
  if (code === 'auth/unauthorized-domain')
    return `이 주소(${location.hostname})는 Firebase에 승인되지 않았어요. Firebase 콘솔 → Authentication → 설정 → 승인된 도메인에 추가해 주세요.`
  if (code === 'auth/operation-not-allowed') return 'Firebase 콘솔에서 Google 로그인 제공업체가 사용 설정되어 있지 않아요.'
  if (code === 'auth/network-request-failed') return '네트워크 연결을 확인해 주세요.'
  if (code === 'auth/invalid-api-key' || code === 'auth/api-key-not-valid.-please-pass-a-valid-api-key.')
    return 'Firebase API 키가 올바르지 않아요. .env.local의 VITE_FIREBASE_API_KEY를 확인해 주세요.'
  if (code === 'permission-denied') return '권한이 없어요. Firestore 보안 규칙(firestore.rules)이 배포되었는지 확인해 주세요.'
  return `로그인 중 문제가 생겼어요. (${code || err?.message || '알 수 없는 오류'})`
}

// ---------- 로그인 기록 ----------

export function recordLogin(user, role) {
  return addDoc(collection(db, 'logins'), {
    uid: user.uid,
    name: displayNameOf(user),
    email: normalizeEmail(user.email),
    role,
    at: serverTimestamp(),
    userAgent: navigator.userAgent.slice(0, 180),
  }).catch((err) => console.warn('로그인 기록 실패', err))
}

// ---------- 학생 기록 ----------

/**
 * 학생 문서(users/{uid})를 읽고 프로필·로그인 정보를 갱신합니다.
 * 로그인 기록은 브라우저 세션마다 한 번만 남깁니다. (새로고침할 때마다 쌓이지 않도록)
 * @returns {Promise<{ data: object | null }>} 저장되어 있던 학습 기록 (첫 로그인이면 null)
 */
export async function openStudentRecord(user) {
  const ref = doc(db, 'users', user.uid)
  const snap = await getDoc(ref)
  const data = snap.exists() ? snap.data() : null
  const newSession = isNewSession(user.uid, 'student')
  await setDoc(
    ref,
    {
      uid: user.uid,
      name: displayNameOf(user),
      email: normalizeEmail(user.email),
      photoURL: user.photoURL ?? null,
      role: 'student',
      ...(newSession ? { lastLoginAt: serverTimestamp(), loginCount: increment(1) } : {}),
      ...(data ? {} : { createdAt: serverTimestamp() }),
    },
    { merge: true },
  )
  if (newSession) recordLogin(user, 'student')
  return { data }
}

/** 이 브라우저 세션(탭을 닫기 전까지)에서 처음 접속했는지 */
export function isNewSession(uid, role) {
  const key = `pylab:session:${role}`
  try {
    if (sessionStorage.getItem(key) === uid) return false
    sessionStorage.setItem(key, uid)
  } catch {
    /* 저장소를 쓸 수 없으면 매번 기록 */
  }
  return true
}

/** 동기화할 학습 기록을 Firestore에 저장 (교사용 요약 통계 포함) */
export function writeStudentState(uid, state) {
  const progress = {}
  for (const [id, rec] of Object.entries(state.progress ?? {})) {
    // 문서 크기(최대 1MB)를 넘지 않도록 대화는 최근 30개만 저장
    progress[id] = { ...rec, chat: Array.isArray(rec.chat) ? rec.chat.slice(-30) : [] }
  }
  return setDoc(
    doc(db, 'users', uid),
    {
      progress,
      game: state.game ?? null,
      lesson: state.lesson ?? 0,
      teacherCall: state.teacherCall ?? null,
      summary: buildSummary(state),
      clientUpdatedAt: state.__updatedAt ?? Date.now(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  )
}

/** 다른 곳(교사)에서 바뀐 값을 받아오기 위한 실시간 구독 */
export function watchStudentRecord(uid, callback) {
  return onSnapshot(doc(db, 'users', uid), (snap) => {
    if (snap.exists() && !snap.metadata.hasPendingWrites) callback(snap.data())
  })
}

/** 교사 대시보드에서 바로 쓰는 요약 */
export function buildSummary(state) {
  const progress = state.progress ?? {}
  const game = state.game ?? {}
  const doneLessons = LESSONS.filter((l) => progress[l.id]?.done).map((l) => l.id)
  const lesson = LESSONS[Math.min(Math.max(Number(state.lesson) || 0, 0), LESSONS.length - 1)]
  const lv = levelInfo(game.xp ?? 0)
  const records = Object.values(progress)
  return {
    doneCount: doneLessons.length,
    doneLessons,
    lessonCount: LESSONS.length,
    currentLesson: lesson.id,
    xp: game.xp ?? 0,
    level: lv.level,
    levelTitle: lv.title,
    streak: game.streak?.count ?? 0,
    streakLast: game.streak?.last ?? null,
    bestStreak: game.streak?.best ?? 0,
    totalRuns: game.totals?.runs ?? 0,
    totalAsks: game.totals?.asks ?? 0,
    badgeCount: Object.keys(game.badges ?? {}).length,
    hintsUsed: records.reduce((sum, r) => sum + (r.hintLevel ?? 0), 0),
    gradeAttempts: records.reduce((sum, r) => sum + (r.gradeCount ?? 0), 0),
    currentStuck: progress[lesson.id]?.stuck ?? 0,
    lastActiveAt: Date.now(),
  }
}

// ---------- 활동 기록 ----------

/** 학생 활동(실행·채점·질문 등)을 activity 컬렉션에 남기는 함수를 만듭니다. */
export function createActivityLogger(user) {
  const base = { uid: user.uid, name: displayNameOf(user), email: normalizeEmail(user.email) }
  return (type, info = {}) =>
    addDoc(collection(db, 'activity'), { ...base, type, ...info, at: serverTimestamp() }).catch((err) =>
      console.warn('활동 기록 실패', err),
    )
}

// ---------- 교사 → 학생 메시지 ----------
// users/{학생 uid}/messages/{메시지 id}: { text, fromUid, fromName, at, readAt }
// 보내기·삭제는 관리자만, 읽음 표시(readAt)는 학생 본인만 (firestore.rules)

export const MESSAGE_MAX_LENGTH = 500

const messagesOf = (uid) => collection(db, 'users', uid, 'messages')

/** 교사가 학생에게 조언 메시지를 보냅니다. */
export function sendTeacherMessage(uid, text, from) {
  return addDoc(messagesOf(uid), {
    text: text.trim().slice(0, MESSAGE_MAX_LENGTH),
    fromUid: from.uid,
    fromName: from.name,
    at: serverTimestamp(),
    readAt: null,
  })
}

/**
 * 여러 학생에게 같은 메시지를 한 번에 보냅니다. (batch: 모두 성공하거나 모두 실패)
 * @param {string[]} uids
 */
export async function sendTeacherMessages(uids, text, from) {
  const data = {
    text: text.trim().slice(0, MESSAGE_MAX_LENGTH),
    fromUid: from.uid,
    fromName: from.name,
    at: serverTimestamp(),
    readAt: null,
  }
  // batch 하나에 최대 500개까지 쓸 수 있음
  for (let i = 0; i < uids.length; i += 500) {
    const batch = writeBatch(db)
    for (const uid of uids.slice(i, i + 500)) batch.set(doc(messagesOf(uid)), data)
    await batch.commit()
  }
}

/**
 * 메시지 목록 실시간 구독 (최신순 50개)
 * @param {(messages: { id: string, text: string, fromName: string, at: number, readAt: number | null }[]) => void} callback
 */
export function watchTeacherMessages(uid, callback, onError = (err) => console.warn('메시지 구독 실패', err)) {
  return onSnapshot(
    query(messagesOf(uid), orderBy('at', 'desc'), limit(50)),
    (snap) =>
      callback(
        snap.docs.map((d) => {
          // 방금 보낸 메시지는 서버 시간이 정해지기 전이라 추정값을 사용
          const m = d.data({ serverTimestamps: 'estimate' })
          return { id: d.id, text: m.text ?? '', fromName: m.fromName ?? '선생님', at: m.at?.toMillis?.() ?? Date.now(), readAt: m.readAt?.toMillis?.() ?? null }
        }),
      ),
    onError,
  )
}

/** 학생이 메시지를 확인했음을 기록합니다. */
export function markTeacherMessageRead(uid, id) {
  return updateDoc(doc(db, 'users', uid, 'messages', id), { readAt: serverTimestamp() })
}

export function deleteTeacherMessage(uid, id) {
  return deleteDoc(doc(db, 'users', uid, 'messages', id))
}
