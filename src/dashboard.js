// 학습 대시보드
import { LESSONS, UNITS, lessonsOfUnit, unitOf } from './data/lessons.js'
import { BADGES, DAILY_GOALS, XP_RULES, completedUnits } from './game.js'
import { icon } from './icons.js'

const esc = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** 원형 진행 표시 (그려진 뒤 animateDashboard()로 채워짐) */
function ring(ratio, { size = 120, stroke = 12, tone = 'indigo', label = '' } = {}) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return `
    <svg class="ring tone-${tone}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${esc(label)}">
      <circle class="ring-track" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}" />
      <circle class="ring-value" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"
        stroke-dasharray="${c}" stroke-dashoffset="${c}" data-offset="${c * (1 - Math.min(Math.max(ratio, 0), 1))}" />
    </svg>`
}

function bar(ratio, tone = 'indigo') {
  return `<div class="bar tone-${tone}"><div class="bar-fill" data-width="${Math.round(Math.min(Math.max(ratio, 0), 1) * 100)}%"></div></div>`
}

function greeting() {
  const h = new Date().getHours()
  if (h < 6) return '늦은 밤에도 열공 중이네요'
  if (h < 12) return '좋은 아침이에요'
  if (h < 18) return '좋은 오후예요'
  return '오늘 하루도 수고했어요'
}

/**
 * @param {HTMLElement} root
 * @param {{ progress: object, game: object }} data
 */
export function renderDashboard(root, { progress, game }) {
  const doneCount = LESSONS.filter((l) => progress[l.id]?.done).length
  const ratio = doneCount / LESSONS.length
  const lv = game.level()
  const today = game.today()
  const streak = game.streak()
  const unitsDone = completedUnits(progress)
  const nextIndex = LESSONS.findIndex((l) => !progress[l.id]?.done)
  const next = LESSONS[nextIndex]
  const name = game.state.profile.name || '학생'
  const goalsDone = DAILY_GOALS.filter((g) => today[g.id] >= g.target).length
  const earned = BADGES.filter((b) => game.state.badges[b.id])
  const dateText = new Date().toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' })

  // ---------- 히어로 ----------
  const hero = `
    <section class="card hero span-8">
      <div class="hero-text">
        <p class="hero-eyebrow">${esc(dateText)} · ${greeting()}</p>
        <h1 class="hero-title">${esc(name)}님, 오늘도<br />한 줄씩 성장해 볼까요?</h1>
        <p class="hero-desc">${
          streak > 0
            ? `<b>${streak}일 연속</b> 학습 중이에요. ${game.studiedToday() ? '오늘 기록도 이어졌어요!' : '오늘도 기록을 이어가세요!'}`
            : '오늘 첫 코드를 실행하면 연속 학습 기록이 시작돼요.'
        }</p>
        <div class="hero-actions">
          ${
            next
              ? `<button class="btn btn-light btn-lg" type="button" data-open-lesson="${nextIndex}">
                   ${icon('play')}<span>${doneCount ? '이어서 학습하기' : '첫 수업 시작하기'}</span>
                 </button>
                 <span class="hero-next">다음 · ${nextIndex + 1}차시 ${esc(next.title)}</span>`
              : `<button class="btn btn-light btn-lg" type="button" data-open-lesson="0">${icon('rotate')}<span>처음부터 복습하기</span></button>
                 <span class="hero-next">모든 미션을 완료했어요!</span>`
          }
        </div>
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="hero-window">
          <div class="hero-window-bar"><i></i><i></i><i></i><span>today.py</span></div>
<pre><span class="tk-k">for</span> day <span class="tk-k">in</span> <span class="tk-f">range</span>(<span class="tk-n">${Math.max(streak, 1)}</span>):
    <span class="tk-f">study</span>(<span class="tk-s">"python"</span>)
    xp <span class="tk-o">+=</span> <span class="tk-n">${today.xp || 10}</span>

<span class="tk-f">print</span>(<span class="tk-s">"레벨 업!"</span>)</pre>
        </div>
        <span class="hero-float hero-float-1">${icon('zap')}+${today.xp} XP</span>
        <span class="hero-float hero-float-2">${icon('flame')}${streak}일</span>
      </div>
    </section>`

  // ---------- 레벨 ----------
  const level = `
    <section class="card level-card span-4">
      <div class="card-head">
        <h2 class="card-title"><span class="card-icon tone-purple">${icon('trophy')}</span>나의 레벨</h2>
        <span class="chip tone-purple">${esc(lv.title)}</span>
      </div>
      <div class="level-body">
        <div class="ring-wrap">
          ${ring(lv.progress, { size: 132, stroke: 12, tone: 'purple', label: `레벨 ${lv.level} 진행률` })}
          <div class="ring-center"><small>LEVEL</small><b data-count="${lv.level}">${lv.level}</b></div>
        </div>
        <div class="level-info">
          <p class="level-xp"><b data-count="${lv.current}">${lv.current}</b> / ${lv.need} XP</p>
          <p class="muted">다음 레벨까지 <b>${lv.need - lv.current} XP</b></p>
          <p class="level-today">${icon('zap')}오늘 획득 <b>+${today.xp} XP</b></p>
        </div>
      </div>
    </section>`

  // ---------- 통계 카드 ----------
  const stats = `
    <section class="card stat-card span-3">
      <div class="stat-top">
        <span class="card-icon tone-indigo">${icon('map')}</span>
        <span class="stat-label">전체 진도율</span>
      </div>
      <div class="stat-row">
        <p class="stat-value"><b data-count="${Math.round(ratio * 100)}">${Math.round(ratio * 100)}</b><small>%</small></p>
        <div class="ring-sm">${ring(ratio, { size: 56, stroke: 7, tone: 'indigo', label: '전체 진도율' })}</div>
      </div>
      <p class="stat-foot">미션 ${LESSONS.length}개 중 <b>${doneCount}개</b> 완료</p>
    </section>

    <section class="card stat-card span-3">
      <div class="stat-top">
        <span class="card-icon tone-orange">${icon('flame')}</span>
        <span class="stat-label">연속 학습</span>
      </div>
      <p class="stat-value"><b data-count="${streak}">${streak}</b><small>일</small></p>
      <p class="stat-foot">${game.studiedToday() ? `${icon('circle-check', 'icon icon-xs tone-text-green')}오늘 학습 완료` : '오늘 아직 학습 전'} · 최고 ${game.state.streak.best}일</p>
    </section>

    <section class="card stat-card span-3">
      <div class="stat-top">
        <span class="card-icon tone-cyan">${icon('zap')}</span>
        <span class="stat-label">획득 경험치</span>
      </div>
      <p class="stat-value"><b data-count="${game.state.xp}">${game.state.xp}</b><small>XP</small></p>
      <p class="stat-foot">오늘 <b>+${today.xp} XP</b> · 배지 ${earned.length}개</p>
    </section>

    <section class="card stat-card span-3">
      <div class="stat-top">
        <span class="card-icon tone-green">${icon('cap')}</span>
        <span class="stat-label">완료한 단원</span>
      </div>
      <p class="stat-value"><b data-count="${unitsDone}">${unitsDone}</b><small>/ ${UNITS.length} 단원</small></p>
      <div class="unit-pips">
        ${UNITS.map((u) => {
          const list = lessonsOfUnit(u.id)
          const d = list.filter((l) => progress[l.id]?.done).length
          return `<span class="unit-pip tone-${u.tone}" title="${esc(u.title)} ${d}/${list.length}">${bar(d / list.length, u.tone)}</span>`
        }).join('')}
      </div>
    </section>`

  // ---------- 오늘의 목표 ----------
  const goals = `
    <section class="card span-4">
      <div class="card-head">
        <h2 class="card-title"><span class="card-icon tone-green">${icon('calendar')}</span>오늘의 학습 목표</h2>
        <span class="chip ${today.bonus ? 'tone-green' : 'tone-muted'}">${goalsDone}/${DAILY_GOALS.length}</span>
      </div>
      <ul class="goal-list">
        ${DAILY_GOALS.map((g) => {
          const value = Math.min(today[g.id], g.target)
          const done = value >= g.target
          return `
            <li class="goal-item ${done ? 'is-done' : ''}">
              <span class="goal-check tone-${g.tone}">${icon(done ? 'check' : g.icon)}</span>
              <div class="goal-main">
                <div class="goal-row"><span>${g.label}</span><b>${value}/${g.target}</b></div>
                ${bar(value / g.target, g.tone)}
              </div>
            </li>`
        }).join('')}
      </ul>
      <p class="goal-bonus ${today.bonus ? 'is-done' : ''}">
        ${icon(today.bonus ? 'party' : 'star')}
        ${today.bonus ? `목표 달성! 보너스 <b>+${XP_RULES.dailyBonus} XP</b>를 받았어요` : `모두 달성하면 보너스 <b>+${XP_RULES.dailyBonus} XP</b>`}
      </p>
    </section>`

  // ---------- 다음 학습 추천 ----------
  const recommend = next
    ? (() => {
        const unit = unitOf(next)
        return `
          <section class="card recommend tone-${unit.tone} span-4">
            <div class="card-head">
              <h2 class="card-title"><span class="card-icon tone-${unit.tone}">${icon('rocket')}</span>다음 학습 추천</h2>
            </div>
            <div class="recommend-body">
              <p class="recommend-unit">${icon(unit.icon)}${esc(unit.title)} · ${nextIndex + 1}차시</p>
              <h3 class="recommend-title">${esc(next.title)}</h3>
              <p class="recommend-goal">${esc(next.goal)}</p>
              <div class="recommend-meta">
                <span class="meta-chip">${icon('clock')}${next.minutes}분</span>
                <span class="meta-chip tone-indigo">${icon('zap')}+${next.xp} XP</span>
              </div>
            </div>
            <button class="btn btn-primary btn-block" type="button" data-open-lesson="${nextIndex}">
              <span>학습 시작하기</span>${icon('arrow-right')}
            </button>
          </section>`
      })()
    : `
      <section class="card recommend tone-purple span-4">
        <div class="card-head"><h2 class="card-title"><span class="card-icon tone-purple">${icon('crown')}</span>코스 완주!</h2></div>
        <div class="recommend-body">
          <h3 class="recommend-title">파이썬 기초를 모두 마쳤어요</h3>
          <p class="recommend-goal">어려웠던 차시를 다시 풀어 보며 실력을 다져 보세요.</p>
        </div>
        <button class="btn btn-primary btn-block" type="button" data-open-lesson="0"><span>복습하기</span>${icon('arrow-right')}</button>
      </section>`

  // ---------- 최근 학습 ----------
  const recentIds = game.state.recent.filter((id) => LESSONS.some((l) => l.id === id)).slice(0, 4)
  const recent = `
    <section class="card span-4">
      <div class="card-head">
        <h2 class="card-title"><span class="card-icon tone-cyan">${icon('clock')}</span>최근 학습한 강의</h2>
      </div>
      ${
        recentIds.length
          ? `<ul class="recent-list">${recentIds
              .map((id) => {
                const i = LESSONS.findIndex((l) => l.id === id)
                const l = LESSONS[i]
                const unit = unitOf(l)
                const rec = progress[id] ?? {}
                return `
                  <li>
                    <button class="recent-item" type="button" data-open-lesson="${i}">
                      <span class="recent-icon tone-${unit.tone}">${icon(unit.icon)}</span>
                      <span class="recent-text"><small>${i + 1}차시 · ${esc(unit.title)}</small><b>${esc(l.title)}</b></span>
                      <span class="chip ${rec.done ? 'tone-green' : 'tone-orange'}">${rec.done ? '완료' : '진행 중'}</span>
                    </button>
                  </li>`
              })
              .join('')}</ul>`
          : `<div class="empty">${icon('book')}<p>아직 학습 기록이 없어요.<br />첫 수업을 시작해 보세요!</p></div>`
      }
    </section>`

  // ---------- 로드맵 ----------
  const roadmap = `
    <section class="card span-8">
      <div class="card-head">
        <h2 class="card-title"><span class="card-icon tone-indigo">${icon('map')}</span>학습 로드맵</h2>
        <span class="chip tone-muted">${doneCount}/${LESSONS.length} 미션</span>
      </div>
      <div class="roadmap">
        ${UNITS.map((u, ui) => {
          const list = lessonsOfUnit(u.id)
          const d = list.filter((l) => progress[l.id]?.done).length
          const complete = d === list.length
          return `
            <div class="unit-card tone-${u.tone} ${complete ? 'is-complete' : ''}">
              <div class="unit-head">
                <span class="unit-badge">${icon(complete ? 'check' : u.icon)}</span>
                <div><small>UNIT ${ui + 1}</small><b>${esc(u.title)}</b></div>
                <span class="unit-count">${d}/${list.length}</span>
              </div>
              ${bar(d / list.length, u.tone)}
              <ol class="unit-lessons">
                ${list
                  .map((l) => {
                    const i = LESSONS.indexOf(l)
                    const done = progress[l.id]?.done
                    const isNext = i === nextIndex
                    return `
                      <li>
                        <button type="button" class="unit-lesson ${done ? 'is-done' : ''} ${isNext ? 'is-next' : ''}" data-open-lesson="${i}">
                          <span class="unit-lesson-dot">${done ? icon('check') : i + 1}</span>
                          <span class="unit-lesson-title">${esc(l.title)}</span>
                          ${isNext ? '<span class="chip tone-indigo chip-xs">NEXT</span>' : ''}
                        </button>
                      </li>`
                  })
                  .join('')}
              </ol>
            </div>`
        }).join('')}
      </div>
    </section>`

  // ---------- 배지 ----------
  const badges = `
    <section class="card span-4">
      <div class="card-head">
        <h2 class="card-title"><span class="card-icon tone-orange">${icon('award')}</span>획득한 배지</h2>
        <span class="chip tone-orange">${earned.length}/${BADGES.length}</span>
      </div>
      <ul class="badge-grid">
        ${BADGES.map((b) => {
          const got = game.state.badges[b.id]
          return `
            <li class="badge ${got ? `is-earned tone-${b.tone}` : 'is-locked'}" tabindex="0"
                title="${esc(b.name)} — ${esc(b.desc)}${got ? ` (${new Date(got).toLocaleDateString('ko-KR')})` : ' (잠김)'}">
              <span class="badge-medal">${icon(got ? b.icon : 'lock')}</span>
              <span class="badge-name">${esc(b.name)}</span>
            </li>`
        }).join('')}
      </ul>
    </section>`

  root.innerHTML = `<div class="dash-grid">${hero}${level}${stats}${goals}${recommend}${recent}${roadmap}${badges}</div>`
  animateDashboard(root)
}

/** 진행 링·막대 채우기 + 숫자 카운트업 */
function animateDashboard(root) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      root.querySelectorAll('.ring-value').forEach((c) => c.setAttribute('stroke-dashoffset', c.dataset.offset))
      root.querySelectorAll('.bar-fill').forEach((b) => (b.style.width = b.dataset.width))
    }),
  )
  if (reduce) return
  root.querySelectorAll('[data-count]').forEach((el) => {
    const target = Number(el.dataset.count)
    if (!target) return
    const start = performance.now()
    const duration = 900
    const step = (now) => {
      const t = Math.min((now - start) / duration, 1)
      el.textContent = Math.round(target * (1 - Math.pow(1 - t, 3))).toLocaleString('ko-KR')
      if (t < 1) requestAnimationFrame(step)
    }
    el.textContent = '0'
    requestAnimationFrame(step)
  })
}
