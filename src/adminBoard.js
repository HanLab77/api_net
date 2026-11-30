// 교사 대시보드 · 실시간 수업 현황판 (학생 카드)
import { LESSONS } from './data/lessons.js'
import { STUCK_THRESHOLD } from './settings.js'
import { icon } from './icons.js'

/** 현황판 상태 분류 (statusOf().key 기준) */
export const BOARD_FILTERS = [
  { id: 'all', label: '전체', test: () => true },
  { id: 'help', label: '도움 필요', test: (k) => k === 'call' || k === 'stuck' },
  { id: 'active', label: '학습 중', test: (k) => k === 'active' },
  { id: 'today', label: '오늘 접속', test: (k) => k === 'today' || k === 'active' || k === 'call' || k === 'stuck' },
  { id: 'offline', label: '오늘 미접속', test: (k) => k === 'recent' || k === 'away' },
]

const PRIORITY = { call: 0, stuck: 1, active: 2, today: 3, recent: 4, away: 5 }

const byNumber = (a, b) =>
  (a.group || '힣').localeCompare(b.group || '힣', 'ko', { numeric: true }) ||
  (a.number ?? 9999) - (b.number ?? 9999) ||
  a.name.localeCompare(b.name, 'ko')

export const BOARD_SORTS = {
  help: { label: '도움 필요 우선', fn: (a, b, st) => PRIORITY[st(a).key] - PRIORITY[st(b).key] || byNumber(a, b) },
  number: { label: '반 · 번호순', fn: (a, b) => byNumber(a, b) },
  name: { label: '이름순', fn: (a, b) => a.name.localeCompare(b.name, 'ko') },
  progress: { label: '진도 낮은순', fn: (a, b) => a.doneCount - b.doneCount || byNumber(a, b) },
}

/**
 * @param {HTMLElement} root
 * @param {object} ctx
 * @param {object[]} ctx.students 현재 반 범위의 학생
 * @param {string} ctx.filter BOARD_FILTERS id
 * @param {string} ctx.sort BOARD_SORTS key
 * @param {Function} ctx.statusOf
 * @param {Function} ctx.avatar
 * @param {Function} ctx.timeAgo
 * @param {Function} ctx.esc
 * @param {Function} [ctx.presence] 학생 → { text, tone } | null (화면 이탈·무반응 표시)
 */
export function renderBoard(root, { students, filter, sort, statusOf, avatar, timeAgo, esc, presence = () => null }) {
  const f = BOARD_FILTERS.find((x) => x.id === filter) ?? BOARD_FILTERS[0]
  const sorter = (BOARD_SORTS[sort] ?? BOARD_SORTS.help).fn
  const list = students.filter((s) => f.test(statusOf(s).key)).sort((a, b) => sorter(a, b, statusOf))

  if (!list.length) {
    root.innerHTML = `<div class="empty board-empty">${icon('users')}<p>${
      students.length ? '이 조건에 해당하는 학생이 없어요.' : '아직 학생이 없어요. 학생이 로그인하면 자동으로 나타나요.'
    }</p></div>`
    return
  }

  root.innerHTML = list
    .map((s) => {
      const st = statusOf(s)
      const lessonIndex = LESSONS.findIndex((l) => l.id === s.currentLesson)
      const lesson = LESSONS[lessonIndex]
      const callLesson = s.teacherCall ? LESSONS.find((l) => l.id === s.teacherCall.lessonId) : null
      const stuckWarn = s.currentStuck >= STUCK_THRESHOLD
      const pl = presence(s)
      const distracted = pl && pl.tone !== 'green'
      return `
        <article class="seat tone-${st.tone} is-${st.key}" data-seat="${s.uid}">
          <header class="seat-head">
            <span class="seat-no" title="반 · 번호">${s.number ?? '–'}</span>
            ${avatar(s)}
            <div class="seat-name">
              <b>${esc(s.name)}</b>
              <small>${s.group ? esc(s.group) : '반 미지정'}</small>
            </div>
            <span class="chip chip-xs tone-${st.tone}">${icon(st.icon, 'icon icon-xs')}${st.label}</span>
          </header>

          ${
            s.teacherCall
              ? `<p class="seat-call">${icon('bell-ring', 'icon icon-xs')}${callLesson ? `${LESSONS.indexOf(callLesson) + 1}차시` : ''} 호출 · ${timeAgo(s.teacherCall.at)}</p>`
              : ''
          }

          ${distracted ? `<p class="seat-presence tone-${pl.tone}"><i></i>${pl.text}</p>` : ''}

          <p class="seat-lesson">${lesson ? `<span>${lessonIndex + 1}차시</span>${esc(lesson.title)}` : '-'}</p>
          <div class="seat-progress">
            <div class="bar tone-green"><div class="bar-fill" style="width:${Math.round(s.ratio * 100)}%"></div></div>
            <span>${s.doneCount}/${LESSONS.length}</span>
          </div>
          <p class="seat-meta">
            <span class="${stuckWarn ? 'is-warn' : ''}">막힘 ${s.currentStuck}</span>
            <span>힌트 ${s.hints}</span>
            <span>${timeAgo(s.lastActive)}</span>
          </p>

          <footer class="seat-actions">
            ${s.teacherCall ? `<button type="button" class="seat-btn is-primary" data-resolve="${s.uid}">${icon('check')}해결</button>` : ''}
            ${distracted ? `<button type="button" class="seat-btn is-hammer" data-seat-nudge="${s.uid}" title="뿅망치로 주의 환기">${icon('zap')}<span>뿅</span></button>` : ''}
            <button type="button" class="seat-btn" data-seat-message="${s.uid}" title="조언 메시지 보내기">${icon('send')}<span>메시지</span></button>
            <button type="button" class="seat-btn" data-seat-diagnose="${s.uid}" title="학습 진단 보기">${icon('chart')}<span>진단</span></button>
            <button type="button" class="seat-btn" data-open="${s.uid}" title="학생 상세">${icon('eye')}<span>상세</span></button>
          </footer>
        </article>`
    })
    .join('')
}

/** 상태별 인원 (현황판 범례) */
export function boardCounts(students, statusOf) {
  return Object.fromEntries(BOARD_FILTERS.map((f) => [f.id, students.filter((s) => f.test(statusOf(s).key)).length]))
}
