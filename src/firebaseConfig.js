// Firebase 설정 (Google 로그인 + Firestore)
// 값은 .env.local의 VITE_FIREBASE_* 환경 변수에서 읽습니다.
// Firebase 웹 설정값은 비밀 키가 아니며, 데이터 보호는 firestore.rules(보안 규칙)가 담당합니다.
import { initializeApp } from 'firebase/app'
import { GoogleAuthProvider, getAuth } from 'firebase/auth'
import { initializeFirestore } from 'firebase/firestore'

// 주의: import.meta.env를 변수에 통째로 담으면 다른 환경 변수(OpenAI 키 등)까지 번들에 포함되므로
// 반드시 필요한 값만 하나씩 읽습니다.
export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

/** 필수 설정값이 모두 있는지 */
export const isFirebaseConfigured = Boolean(firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId)

export const app = isFirebaseConfigured ? initializeApp(firebaseConfig) : null
export const auth = app ? getAuth(app) : null
// undefined 값이 섞여 있어도 저장되도록 설정
export const db = app ? initializeFirestore(app, { ignoreUndefinedProperties: true }) : null

export const googleProvider = new GoogleAuthProvider()
googleProvider.setCustomParameters({ prompt: 'select_account' })
