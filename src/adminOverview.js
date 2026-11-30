// 교사 대시보드 · 수업 현황(개요) 보강
// 지금 수업 요약 · 추천 조치 · 진도 분포 · 자주 나는 오류 · 질문 주제 · 시간대별 실습량 · 오늘의 성과
import { LESSONS } from './data/lessons.js'
import { STUCK_THRESHOLD } from './settings.js'
import { ERROR_CONCEPTS, messageKind, topicsOf } from './insights.js'
import { presenceOf } from './patrol.js'
import { icon } from './icons.js'

const MIN = 60000
const startOfToday = () => new Date(new Date().setHours(0, 0, 0, 0)).getTime()
const lessonNo = (id) => LESSONS.findIndex((l) => l.id === id) + 1
const lessonTitle = (id) => LESSONS.find((l) => l.id === id)?.title ?? ''

// =========================================================
// 계산
// =========================================================

/** 지금 접속 상태 분포 */
export function pulseOf(students, now = Date.now()) {
  const counts = { active: 0, idle: 0, away: 0, offline: 0 }
  for (const s of students) {
    const st = presenceOf(s, now).state
    counts[st === 'unknown' ? 'offline' : st] += 1
  }
  const online = counts.active + counts.idle + counts.away
  return { ...counts, online, total: students.length, calls: students.filter((s) => s.teacherCall).length }
}

/** 진도 분포 · 뒤처진 학생 */
export function progressSpread(students) {
  const buckets = Array.from({ length: LESSONS.length + 1 }, () => 0)
  students.forEach((s) => (buckets[Math.min(s.doneCount, LESSONS.length)] += 1))
  const sorted = students.map((s) => s.doneCount).sort((a, b) => a - b)
  const median = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0
  // 반 중앙값보다 2개 이상 뒤처진 학생 (학생이 4명 이상일 때)
  const lagging = students.length >= 4 ? students.filter((s) => s.doneCount <= median - 2).sort((a, b) => a.doneCount - b.doneCount) : []
  const done = students.filter((s) => s.doneCount >= LESSONS.length).length
  return { buckets, median, lagging, done }
}

/** 오늘(또는 최근 sinceMs 이후) 오류 유형 */
export function errorTop(activity, since = startOfToday()) {
  const map = new Map()
  for (const a of activity) {
    if (a.at < since || a.type !== 'run' || a.ok || !a.errorType || a.errorType === 'Stopped') continue
    const e = map.get(a.errorType) ?? { type: a.errorType, count: 0, uids: new Set(), lessons: new Map() }
    e.count += 1
    e.uids.add(a.uid)
    if (a.lessonId) e.lessons.set(a.lessonId, (e.lessons.get(a.lessonId) ?? 0) + 1)
    map.set(a.errorType, e)
  }
  return [...map.values()]
    .map((e) => ({
      ...e,
      students: e.uids.size,
      concept: ERROR_CONCEPTS[e.type]?.concept ?? '',
      tip: ERROR_CONCEPTS[e.type]?.tip ?? '',
      topLesson: [...e.lessons.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    }))
    .sort((a, b) => b.students - a.students || b.count - a.count)
}

/** 학생들이 AI 튜터에게 많이 묻는 주제 (저장된 대화 전체) */
export function questionTopics(students) {
  const topics = new Map()
  let hint = 0
  let total = 0
  for (const s of students) {
    for (const rec of Object.values(s.progress ?? {})) {
      for (const m of rec.chat ?? []) {
        if (m.role !== 'user') continue
        total += 1
        const kind = messageKind(m.content)
        if (kind === 'hint') hint += 1
        if (kind !== 'question') continue
        for (const t of topicsOf(m.content)) {
          const cur = topics.get(t.id) ?? { ...t, count: 0, uids: new Set() }
          cur.count += 1
          cur.uids.add(s.uid)
          topics.set(t.id, cur)
        }
      }
    }
  }
  return {
    total,
    hint,
    topics: [...topics.values()].map((t) => ({ ...t, students: t.uids.size })).sort((a, b) => b.students - a.students || b.count - a.count),
  }
}

/** 오늘 시간대별 실습량 (실행 · 채점 · 질문) */
export function hourlyToday(activity, now = Date.now()) {
  const from = startOfToday()
  const hours = new Map()
  for (const a of activity) {
    if (a.at < from || !['run', 'grade', 'ask'].includes(a.type)) continue
    const h = new Date(a.at).getHours()
    const b = hours.get(h) ?? { hour: h, run: 0, grade: 0, ask: 0, pass: 0, uids: new Set() }
    b[a.type] += 1
    if (a.type === 'grade' && a.ok) b.pass += 1
    b.uids.add(a.uid)
    hours.set(h, b)
  }
  if (!hours.size) return []
  const nowHour = new Date(now).getHours()
  const first = Math.min(...hours.keys())
  const last = Math.max(nowHour, ...hours.keys())
  const list = []
  for (let h = Math.max(0, Math.min(first, last - 5)); h <= last; h++) {
    const b = hours.get(h) ?? { hour: h, run: 0, grade: 0, ask: 0, pass: 0, uids: new Set() }
    list.push({ ...b, students: b.uids.size, total: b.run + b.grade + b.ask })
  }
  return list
}

/** 오늘 처음 완료된 미션 */
export function achievementsToday(activity) {
  const from = startOfToday()
  return activity.filter((a) => a.at >= from && a.type === 'grade' && a.ok && a.firstClear).sort((a, b) => b.at - a.at)
}

/**
 * 추천 조치 (지금 교사가 하면 좋은 일)
 * @returns {{ tone, icon, title, desc, uids?: string[], go?: string }[]}
 */
export function recommendations({ students, activity, patrolHigh, attendance, now = Date.now() }) {
  const recs = []
  const calls = students.filter((s) => s.teacherCall)
  if (calls.length)
    recs.push({
      tone: 'orange',
      icon: 'bell-ring',
      title: `선생님 호출 ${calls.length}명이 기다리고 있어요`,
      desc: calls.map((s) => s.name).slice(0, 4).join(', '),
      go: 'live',
      action: '현황판 열기',
    })

  if (patrolHigh.length)
    recs.push({
      tone: 'rose',
      icon: 'eye',
      title: `집중하지 못하는 학생 ${patrolHigh.length}명`,
      desc: patrolHigh.map((r) => `${r.s.name}(${r.flags[0].label})`).slice(0, 3).join(', '),
      go: 'patrol',
      action: '순찰 열기',
    })

  // 최근 1시간 여러 학생에게 같은 오류 → 전체 설명 추천
  const recentErr = errorTop(activity, now - 60 * MIN).find((e) => e.students >= 3)
  if (recentErr)
    recs.push({
      tone: 'purple',
      icon: 'bug',
      title: `최근 1시간 ${recentErr.students}명이 ${recentErr.type}`,
      desc: `${recentErr.concept || '오류 메시지 해석'}${recentErr.topLesson ? ` · 주로 ${lessonNo(recentErr.topLesson)}차시` : ''} → 전체 설명을 추천해요`,
      uids: [...recentErr.uids],
      action: '학생 선택',
    })

  // 여러 학생이 막힌 차시
  const stuckByLesson = new Map()
  for (const s of students) {
    if (s.currentStuck >= STUCK_THRESHOLD && !s.progress[s.currentLesson]?.done) {
      stuckByLesson.set(s.currentLesson, [...(stuckByLesson.get(s.currentLesson) ?? []), s])
    }
  }
  const [hardLesson, hardList] = [...stuckByLesson.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? []
  if (hardList?.length >= 2)
    recs.push({
      tone: 'rose',
      icon: 'hand',
      title: `${lessonNo(hardLesson)}차시 「${lessonTitle(hardLesson)}」에서 ${hardList.length}명이 막혔어요`,
      desc: '핵심 개념을 짧게 다시 설명하거나 힌트를 함께 풀어 보세요',
      uids: hardList.map((s) => s.uid),
      action: '학생 선택',
    })

  const { lagging } = progressSpread(students)
  if (lagging.length)
    recs.push({
      tone: 'orange',
      icon: 'map',
      title: `진도가 뒤처진 학생 ${lagging.length}명`,
      desc: `${lagging.map((s) => `${s.name}(${s.doneCount}개)`).slice(0, 3).join(', ')} · 개별 지도를 추천해요`,
      uids: lagging.map((s) => s.uid),
      action: '학생 선택',
    })

  if (attendance) {
    const absent = students.filter((s) => s.group && !attendance.has(s.uid))
    if (absent.length && absent.length < students.length)
      recs.push({
        tone: 'muted',
        icon: 'user-x',
        title: `오늘 아직 접속하지 않은 학생 ${absent.length}명`,
        desc: absent.map((s) => s.name).slice(0, 4).join(', '),
        uids: absent.map((s) => s.uid),
        action: '학생 선택',
      })
  }

  const silent = students.filter((s) => presenceOf(s, now).state !== 'offline' && s.currentStuck >= STUCK_THRESHOLD && s.asks === 0)
  if (silent.length)
    recs.push({
      tone: 'cyan',
      icon: 'bot',
      title: `막혔는데 AI 튜터를 한 번도 안 쓴 학생 ${silent.length}명`,
      desc: '힌트 받기 버튼 사용법을 안내해 주세요',
      uids: silent.map((s) => s.uid),
      action: '학생 선택',
    })

  return recs.slice(0, 6)
}

// =========================================================
// 화면
// =========================================================

/** 지금 수업 카드 */
export function pulseHTML(p, focusedHigh, recs, esc) {
  const seg = (n, cls, label) => (n ? `<i class="${cls}" style="flex:${n}" title="${label} ${n}명"></i>` : '')
  const recItems = recs.length
    ? recs
        .map(
          (r, i) => `
        <li class="rec tone-${r.tone}">
          <span class="rec-icon">${icon(r.icon)}</span>
          <div class="rec-text"><b>${esc(r.title)}</b><small>${esc(r.desc)}</small></div>
          ${r.action ? `<button type="button" class="btn btn-sm" data-rec="${i}">${esc(r.action)}${icon('arrow-right')}</button>` : ''}
        </li>`,
        )
        .join('')
    : `<li class="rec rec-ok tone-green"><span class="rec-icon">${icon('circle-check')}</span><div class="rec-text"><b>지금은 특별히 조치할 일이 없어요</b><small>수업이 순조롭게 진행되고 있어요.</small></div></li>`

  return `
    <div class="pulse-main">
      <p class="pulse-eyebrow"><span class="pulse-live"></span>지금 수업</p>
      <div class="pulse-nums">
        <div><b>${p.online}</b><span>접속 중<small> / ${p.total}명</small></span></div>
        <div class="tone-green"><b>${p.active}</b><span>집중</span></div>
        <div class="tone-rose"><b>${focusedHigh}</b><span>주의</span></div>
        <div class="tone-orange"><b>${p.calls}</b><span>호출</span></div>
      </div>
      <div class="pulse-bar" aria-label="접속 상태 분포">
        ${seg(p.active, 'is-active', '화면 보는 중')}${seg(p.idle, 'is-idle', '무반응')}${seg(p.away, 'is-away', '화면 이탈')}${seg(p.offline, 'is-off', '접속 안 함')}
      </div>
      <p class="pulse-legend">
        <span><i class="is-active"></i>화면 보는 중 ${p.active}</span>
        <span><i class="is-idle"></i>무반응 ${p.idle}</span>
        <span><i class="is-away"></i>화면 이탈 ${p.away}</span>
        <span><i class="is-off"></i>접속 안 함 ${p.offline}</span>
      </p>
    </div>
    <div class="pulse-recs">
      <h3>${icon('bulb')}추천 조치</h3>
      <ul>${recItems}</ul>
    </div>`
}

/** 진도 분포 */
export function spreadHTML(sp, total, esc, avatar) {
  const max = Math.max(1, ...sp.buckets)
  return `
    <div class="spread-chart">
      ${sp.buckets
        .map(
          (n, i) => `
        <div class="spread-col ${i === sp.median ? 'is-median' : ''}" title="미션 ${i}개 완료: ${n}명">
          <span class="spread-n">${n || ''}</span>
          <div class="spread-bar"><i style="height:${(n / max) * 100}%"></i></div>
          <span class="spread-x">${i}</span>
        </div>`,
        )
        .join('')}
    </div>
    <p class="spread-axis">완료한 미션 수 · 가운데 값 <b>${sp.median}개</b>${sp.done ? ` · 코스 완주 <b>${sp.done}명</b>` : ''}</p>
    ${
      sp.lagging.length
        ? `<div class="spread-lag">
            <span class="dx-label">뒤처진 학생 (가운데 값보다 2개 이상 적음)</span>
            <ul>${sp.lagging
              .slice(0, 8)
              .map((s) => `<li><button type="button" class="lag-chip" data-open="${s.uid}">${avatar(s)}<span>${esc(s.name)}</span><b>${s.doneCount}개</b></button></li>`)
              .join('')}</ul>
          </div>`
        : total >= 4
          ? `<p class="spread-ok">${icon('circle-check', 'icon icon-xs')}크게 뒤처진 학생은 없어요</p>`
          : ''
    }`
}

/** 자주 나는 오류 · 질문 주제 */
export function troubleHTML(errors, qt, esc) {
  const maxE = Math.max(1, ...errors.map((e) => e.students))
  return `
    <div class="trouble-block">
      <h3>${icon('bug')}오늘 자주 나는 오류</h3>
      ${
        errors.length
          ? `<ol class="trouble-list">${errors
              .slice(0, 5)
              .map(
                (e) => `
              <li>
                <div class="trouble-top"><b>${esc(e.type)}</b><span>${e.students}명 · ${e.count}회${e.topLesson ? ` · ${lessonNo(e.topLesson)}차시` : ''}</span></div>
                <div class="bar tone-rose"><div class="bar-fill" style="width:${(e.students / maxE) * 100}%"></div></div>
                ${e.concept ? `<small>${esc(e.concept)}</small>` : ''}
              </li>`,
              )
              .join('')}</ol>`
          : `<p class="muted">오늘 난 오류가 없어요.</p>`
      }
    </div>
    <div class="trouble-block">
      <h3>${icon('bot')}학생들이 AI 튜터에게 많이 묻는 것</h3>
      ${
        qt.total
          ? `<p class="trouble-sub">질문 ${qt.total}개 · 힌트 요청 ${qt.hint}개</p>
             <div class="topic-cloud">${
               qt.topics.length
                 ? qt.topics
                     .slice(0, 8)
                     .map((t) => `<span class="topic ${t.warn ? 'is-warn' : ''}" style="--w:${Math.min(1, t.students / Math.max(1, qt.topics[0].students))}">${esc(t.label)}<b>${t.students}명</b></span>`)
                     .join('')
                 : '<span class="muted">직접 쓴 질문이 아직 없어요 (힌트 버튼 위주)</span>'
             }</div>`
          : `<p class="muted">아직 AI 튜터에게 질문한 학생이 없어요.</p>`
      }
    </div>`
}

/** 시간대별 실습량 */
export function hourlyHTML(hours) {
  if (!hours.length) return `<div class="empty">${icon('activity')}<p>오늘 실습 기록이 아직 없어요.</p></div>`
  const max = Math.max(1, ...hours.map((h) => h.total))
  const nowHour = new Date().getHours()
  return `
    <div class="hourly">
      ${hours
        .map(
          (h) => `
        <div class="hour ${h.hour === nowHour ? 'is-now' : ''}" title="${h.hour}시 · 실행 ${h.run} · 채점 ${h.grade}(통과 ${h.pass}) · 질문 ${h.ask} · 학생 ${h.students}명">
          <span class="hour-n">${h.students ? `${h.students}명` : ''}</span>
          <div class="hour-bar">
            <i class="is-run" style="height:${(h.run / max) * 100}%"></i>
            <i class="is-grade" style="height:${(h.grade / max) * 100}%"></i>
            <i class="is-ask" style="height:${(h.ask / max) * 100}%"></i>
          </div>
          <span class="hour-x">${h.hour === nowHour ? '지금' : `${h.hour}시`}</span>
        </div>`,
        )
        .join('')}
    </div>
    <p class="chart-legend hourly-legend"><i class="lg-run"></i>실행 <i class="lg-grade"></i>채점 <i class="lg-ask"></i>AI 질문 · 막대 위 숫자는 참여 학생 수</p>`
}

/** 오늘의 성과 */
export function achievementsHTML(list, esc, timeAgo) {
  if (!list.length) return `<div class="empty">${icon('trophy')}<p>오늘 완료된 미션이 아직 없어요.</p></div>`
  const perLesson = new Map()
  list.forEach((a) => perLesson.set(a.lessonId, (perLesson.get(a.lessonId) ?? 0) + 1))
  return `
    <p class="achv-sum">${icon('party', 'icon icon-xs')}오늘 미션 완료 <b>${list.length}건</b> · ${[...perLesson.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id, n]) => `${lessonNo(id)}차시 ${n}명`)
      .join(' · ')}</p>
    <ul class="achv-list">
      ${list
        .slice(0, 8)
        .map(
          (a) => `
        <li>
          <span class="achv-badge">${icon('check')}</span>
          <button type="button" class="link" data-open="${esc(a.uid)}">${esc(a.name)}</button>
          <span class="achv-lesson">${lessonNo(a.lessonId)}차시 ${esc(lessonTitle(a.lessonId))}</span>
          <time>${timeAgo(a.at)}</time>
        </li>`,
        )
        .join('')}
    </ul>`
}
