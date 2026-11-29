// 저장 도우미
// - 기본: 브라우저 localStorage (사생활 보호 모드 등에서 실패해도 앱은 동작)
// - 로그인 후: 학생별 저장 공간을 쓰고, 학습 기록(SYNCED_KEYS)은 Firestore와 자동 동기화
const PREFIX = 'pylab:'
export const SYNCED_KEYS = ['progress', 'game', 'lesson', 'teacherCall']

let scope = '' // 학생별 로컬 저장 공간 ('u:<uid>:')
let cache = null // 동기화 대상 값의 메모리 사본 (클라우드 연결 시)
let writer = null // (state) => Promise  — Firestore 저장 함수
let timer = 0
const dirty = new Set()
const remoteListeners = new Map()
const statusListeners = new Set()

const localKey = (key) => PREFIX + scope + key

function readLocal(key, fallback) {
  try {
    const raw = localStorage.getItem(localKey(key))
    return raw === null ? fallback : JSON.parse(raw)
  } catch {
    return fallback
  }
}

function writeLocal(key, value) {
  try {
    localStorage.setItem(localKey(key), JSON.stringify(value))
  } catch {
    /* 저장 실패는 무시 */
  }
}

export function load(key, fallback) {
  if (cache && SYNCED_KEYS.includes(key)) return key in cache ? cache[key] : fallback
  return readLocal(key, fallback)
}

export function save(key, value) {
  writeLocal(key, value)
  if (!cache || !SYNCED_KEYS.includes(key)) return
  cache[key] = value
  cache.__updatedAt = Date.now()
  writeLocal('__updatedAt', cache.__updatedAt)
  dirty.add(key)
  // 선생님 호출은 바로, 나머지는 잠시 모아서 저장
  scheduleSync(key === 'teacherCall' ? 0 : 1500)
}

export function remove(key) {
  try {
    localStorage.removeItem(localKey(key))
  } catch {
    /* 무시 */
  }
}

// ---------- 로그인 사용자 전용 ----------

/** 로그인한 사용자별 로컬 저장 공간을 사용 (같은 PC를 여러 학생이 써도 기록이 섞이지 않음) */
export function useScope(id) {
  scope = id ? `u:${id}:` : ''
}

/**
 * Firestore 동기화 시작
 * @param {{ initial: object | null, write: (state: object) => Promise<void> }} options
 *   initial: Firestore에 저장되어 있던 값 (첫 로그인이면 null)
 */
export function attachCloud({ initial, write }) {
  const localUpdated = readLocal('__updatedAt', 0)
  const cloudUpdated = initial?.clientUpdatedAt ?? 0
  // 이 기기에 서버보다 최근 기록이 있으면(저장 전에 창을 닫은 경우 등) 그것을 사용하고 서버에 올림
  const useLocal = localUpdated > cloudUpdated
  cache = {}
  for (const key of SYNCED_KEYS) {
    const local = readLocal(key, undefined)
    const remote = initial?.[key]
    const value = useLocal ? (local !== undefined ? local : remote) : remote !== undefined ? remote : local
    if (value !== undefined) {
      cache[key] = value
      writeLocal(key, value)
    }
  }
  cache.__updatedAt = Math.max(localUpdated, cloudUpdated)
  writer = write
  if (useLocal) {
    SYNCED_KEYS.forEach((k) => dirty.add(k))
    scheduleSync(500)
  }
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush())
}

function scheduleSync(delay = 1500) {
  clearTimeout(timer)
  timer = setTimeout(flush, delay)
}

/** 바뀐 기록을 지금 바로 Firestore에 저장 */
export async function flush() {
  clearTimeout(timer)
  timer = 0
  if (!writer || !dirty.size) return
  const keys = [...dirty]
  dirty.clear()
  emitStatus('saving')
  try {
    await writer({ ...cache })
    emitStatus('saved')
  } catch (err) {
    console.warn('기록 저장 실패', err)
    keys.forEach((k) => dirty.add(k))
    emitStatus('error', err)
    scheduleSync(10000)
  }
}

/** 교사 화면 등 다른 곳에서 바뀐 값을 반영 (아직 저장 안 된 내 변경이 있으면 무시) */
export function applyRemote(key, value) {
  if (!cache || dirty.has(key)) return
  if (JSON.stringify(cache[key] ?? null) === JSON.stringify(value ?? null)) return
  cache[key] = value
  writeLocal(key, value)
  remoteListeners.get(key)?.forEach((fn) => fn(value))
}

export function onRemoteChange(key, fn) {
  if (!remoteListeners.has(key)) remoteListeners.set(key, new Set())
  remoteListeners.get(key).add(fn)
}

/** 저장 상태 알림: 'saving' | 'saved' | 'error' */
export function onSyncStatus(fn) {
  statusListeners.add(fn)
}

function emitStatus(state, error) {
  statusListeners.forEach((fn) => fn(state, error))
}
