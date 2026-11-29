# 프로젝트 작업 규칙

이 프로젝트는 Vanilla JavaScript를 사용하는 Vite 프로젝트이며, GitHub에 업로드한 후 Netlify와 연동하여 배포합니다.
코드 작업 전에 반드시 아래 규칙을 확인하세요.

1. HTML, CSS, JavaScript 코드는 각각 분리된 파일로 작성합니다.
2. `index.html`은 프로젝트 루트에, 애플리케이션의 CSS와 JavaScript 파일은 `src` 폴더에 작성합니다. `vite.config.js` 등 설정 파일은 프로젝트 루트에 둡니다.
3. JavaScript는 모듈 방식(`<script type="module">`)으로 연결하고, CSS는 JavaScript 진입 파일(`src/main.js`)에서 import하여 Vite 빌드에 포함되도록 합니다.
4. 외부 JavaScript 라이브러리는 `npm install`로 설치하고 import하여 사용합니다. CDN 방식은 사용하지 않습니다.
5. 기존 파일과 설정이 있다면 먼저 확인하고 필요한 부분만 수정합니다.

## 빌드 및 배포

- 빌드: `npm run build` (출력 폴더: `dist`)
- Netlify 설정
  - Build command: `npm run build`
  - Publish directory: `dist`

## 페이지와 주요 파일

- `index.html` → `src/index.js`: Google 로그인 후 역할 확인. 학생은 학습 화면(`src/main.js`), 관리자는 `teacherMonitor.html`로 이동 (`?view=student`로 학생 화면 미리보기)
- `teacherMonitor.html` → `src/admin.js`, `src/admin.css`: 교사 모니터링 대시보드
- `src/firebaseConfig.js`: Firebase 초기화 (`VITE_FIREBASE_*` 환경 변수)
- `src/cloud.js`: 로그인·관리자 확인·학생 기록 저장·로그인/활동 기록
- `src/teacherMessages.js`: 학생 화면에서 교사 조언 메시지 실시간 수신·표시 (`users/{uid}/messages`, 교사는 `admin.js` 학생 상세에서 전송)
- `src/insights.js`: 교사 대시보드의 학생 학습 진단·AI 대화 분석 (규칙 기반, API 키 불필요)
- `src/storage.js`: 학생별 로컬 저장 + Firestore 자동 동기화 (`progress`, `game`, `lesson`, `teacherCall`)
- `src/styles.css`: 공통·학생 화면 스타일
- `firestore.rules`: Firestore 보안 규칙 (관리자 = `admins/{UID}` 또는 `admins/{소문자 이메일}` 문서)
- 관리자 판별(`cloud.js` checkAdmin): `.env`의 `VITE_ADMIN_UIDS` 또는 위 admins 문서 중 하나

## 주의

- `import.meta.env`를 변수에 통째로 담지 않습니다. (모든 `VITE_` 값이 번들에 들어감)
- 교사 페이지(`admin.js`)에서 `src/config.js`(OpenAI 키)를 import하지 않습니다. 공통 설정은 `src/settings.js`를 사용합니다.
