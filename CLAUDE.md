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
- `src/adminBoard.js`, `src/adminAlerts.js`, `src/adminOps.css`: 교사 대시보드 운영 기능 (실시간 수업 현황판, 호출 알림, 탭·반 선택 스타일)
- `src/patrol.js`: 교사 집중 순찰 판단 (규칙 기반, 조건 종류 `PATROL_TYPES` · 강도 · 가중치) · `src/adminPatrolSettings.js`, `src/adminPatrolSettings.css`: 순찰 설정 창 (강도·주의 기준 점수·숨김 시간·조건 켜기/끄기·기준값·가중치·추가/삭제, 교사별 Firestore `adminSettings/{uid}` + 기기 캐시)
- `src/presence.js`: 학생 접속 상태 기록 (`users/{uid}.presence`)
- `src/nudges.js`, `src/nudges.css`: 주의 환기 이벤트(뿅망치·기상 알람·집중 로켓) 학생 화면 연출 (`users/{uid}/nudges`)
- `src/adminOverview.js`, `src/adminOverview.css`: 수업 현황 탭 (지금 수업 요약·추천 조치·진도 분포·자주 나는 오류·질문 주제·시간대별 실습량·오늘의 성과)
- `src/adminClasses.js`, `src/adminClasses.css`: 반 관리·출석부·명부 등록 (미가입 학생 명부: Firestore `roster/{소문자 이메일}`, 첫 로그인 때 교사 대시보드가 `studentMeta`로 옮김)
- `src/adminTutor.js`, `src/adminTutor.css`: AI 튜터 관리 탭 (켜기/끄기·수업 안내·지시·힌트/질문 제한·답변 스타일·차시별 메모·반별 설정·사용 현황). 적용 범위는 전체 · 반별 · 학생별이며 학생에게는 개별 → 반 → 전체 순으로 적용. Firestore `tutorConfig/global`, 반별 `tutorConfig/class_*` (`uids`로 그 반 학생만 읽음, 교사 화면이 반 구성에 맞춰 자동 갱신), 학생별 `tutorConfig/student_{uid}` (`uids: [uid]`)
- `src/adminTutorBase.js`: 튜터 공통 지시문([ROLE]~[PROCESS]) 편집 창. Firestore `tutorConfig/base` (`prompt`, 모든 학생 공통 · 문서가 없으면 `src/tutor/prompt.js`의 `TUTOR_PROMPT` 기본값 사용)
- `src/tutorPolicy.js`: 튜터 정책 기본값·프리셋·지시문 생성 (학생·교사 공용, 키 import 금지) · `src/tutorConfig.js`: 학생 화면에서 정책 실시간 구독 → `src/tutor/tutor.js`, `src/tutor/prompt.js`에 반영
- 반·번호: Firestore `studentMeta/{uid}` (교사 전용, 학생 문서와 분리)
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
- 교사 페이지(`admin.js`)에서 `src/config.js`(OpenAI 키)를 import하지 않습니다. 공통 설정은 `src/settings.js`를 사용합니다. (교사 화면이 지시문 미리보기에 `src/tutor/prompt.js`를 쓰므로 prompt.js도 config.js를 import하지 않습니다.)
- 교사 대시보드에 탭을 추가하면 `src/adminOps.css`의 탭 숨김 규칙(`.admin[data-tab='…']`)에도 추가합니다. `admin.js`는 문서 전체에서 `data-preset`, `data-open` 등을 클릭 위임으로 처리하므로 새 기능은 고유한 `data-*` 이름을 씁니다.
