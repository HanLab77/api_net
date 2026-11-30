// 메인 페이지(index.html) 진입 파일: Google 로그인 → 역할 확인 → 학생 화면 또는 교사 대시보드
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/600.css'
import './styles.css'

import { mountIconSprite } from './icons.js'
import { isFirebaseConfigured } from './firebaseConfig.js'
import {
  authErrorMessage,
  checkAdmin,
  createActivityLogger,
  displayNameOf,
  logout,
  openStudentRecord,
  signInWithGoogle,
  watchAuth,
  watchStudentRecord,
  writeStudentState,
} from './cloud.js'
import { applyRemote, attachCloud, flush, load, onSyncStatus, save, useScope } from './storage.js'
import { setActivityLogger } from './activity.js'
import { startTeacherMessages } from './teacherMessages.js'
import { startPresence } from './presence.js'
import { startNudges } from './nudges.js'
import { startTutorConfig } from './tutorConfig.js'
import './nudges.css'

mountIconSprite()

const $ = (id) => document.getElementById(id)
const els = {
  screen: $('auth-screen'),
  status: $('auth-status'),
  statusText: $('auth-status-text'),
  login: $('google-login'),
  error: $('auth-error'),
  app: $('app'),
}

// 관리자도 ?view=student 로 학생 화면을 미리 볼 수 있음
const previewAsStudent = new URLSearchParams(location.search).get('view') === 'student'
let currentUid = null

// ---------- 로그인 화면 상태 ----------

function showStatus(text) {
  els.status.hidden = false
  els.statusText.textContent = text
  els.login.hidden = true
}

function showLogin(message = '') {
  els.screen.hidden = false
  els.app.hidden = true
  els.status.hidden = true
  els.login.hidden = false
  els.login.disabled = false
  showError(message)
}

function showError(message, { withLogout = false } = {}) {
  els.error.hidden = !message
  els.error.textContent = message
  if (withLogout) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'btn btn-sm'
    button.textContent = '다른 계정으로 로그인'
    button.addEventListener('click', () => logout().then(() => location.reload()))
    els.error.append(document.createElement('br'), button)
  }
}

els.login.addEventListener('click', async () => {
  els.login.disabled = true
  showError('')
  try {
    await signInWithGoogle()
  } catch (err) {
    console.error(err)
    showLogin(authErrorMessage(err))
  }
})

// ---------- 학생 화면 시작 ----------

async function startStudent(user, isAdmin) {
  showStatus('내 학습 기록을 불러오는 중…')
  useScope(user.uid)

  let data = null
  try {
    ;({ data } = await openStudentRecord(user))
  } catch (err) {
    console.error(err)
    if (err?.code === 'permission-denied') {
      els.status.hidden = true
      showError(authErrorMessage(err), { withLogout: true })
      return
    }
    // 네트워크 문제 등: 이 기기에 저장된 기록으로 시작하고, 연결되면 다시 저장 시도
    console.warn('클라우드 기록을 불러오지 못해 이 기기의 기록으로 시작합니다.')
  }

  attachCloud({ initial: data, write: (state) => writeStudentState(user.uid, state) })

  // 표시 이름이 없으면 Google 계정 이름 사용
  const game = load('game', null)
  if (!game?.profile?.name) save('game', { ...(game ?? {}), profile: { ...(game?.profile ?? {}), name: displayNameOf(user) } })

  setActivityLogger(createActivityLogger(user))
  watchStudentRecord(user.uid, (doc) => applyRemote('teacherCall', doc.teacherCall ?? null))

  // 프로필 메뉴: 계정 정보 · 저장 상태 · 로그아웃
  $('account-email').textContent = user.email ?? ''
  $('teacher-link').hidden = !isAdmin
  const syncState = $('sync-state')
  onSyncStatus((state) => {
    syncState.dataset.state = state
    syncState.textContent = state === 'saving' ? '저장 중…' : state === 'saved' ? '클라우드에 저장됨' : '저장 실패 · 다시 시도 중'
  })
  $('logout-button').addEventListener('click', async () => {
    await flush()
    try {
      sessionStorage.removeItem('pylab:session:student')
    } catch {
      /* 무시 */
    }
    await logout()
    location.replace('/')
  })

  els.screen.hidden = true
  els.app.hidden = false
  startTutorConfig(user.uid) // 선생님이 정한 AI 튜터 운영 정책 (튜터가 만들어지기 전에 구독 시작)
  await import('./main.js')
  startTeacherMessages(user.uid) // 선생님 조언 메시지 실시간 수신
  startPresence(user.uid) // 접속 상태 기록 (교사 대시보드 순찰용)
  startNudges(user.uid) // 뿅망치 등 주의 환기 이벤트 수신
}

// ---------- 시작 ----------

if (!isFirebaseConfigured) {
  els.status.hidden = true
  showError('Firebase 설정이 필요해요. .env.local에 VITE_FIREBASE_* 값을 입력한 뒤 개발 서버를 재시작해 주세요.')
} else {
  watchAuth(async (user) => {
    if (!user) {
      if (currentUid) location.reload() // 다른 탭에서 로그아웃한 경우
      showLogin()
      return
    }
    if (currentUid) {
      if (currentUid !== user.uid) location.reload() // 다른 계정으로 바뀐 경우
      return
    }
    currentUid = user.uid
    showStatus('계정을 확인하는 중…')
    const isAdmin = await checkAdmin(user)
    if (isAdmin && !previewAsStudent) {
      location.replace('/teacherMonitor.html')
      return
    }
    await startStudent(user, isAdmin)
  })
}
