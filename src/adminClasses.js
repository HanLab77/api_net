// 교사 대시보드 · 반 관리 (명부 해석 · 반별 통계 · 출석부)
const DAY = 86400000

export const dateKeyOf = (ms) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const startOf = (key) => new Date(`${key}T00:00:00`).getTime()
const normEmail = (e) => (e ?? '').trim().toLowerCase()

/** 최근 14일 날짜 선택지 (오늘부터) */
export function recentDays(n = 14, now = Date.now()) {
  return Array.from({ length: n }, (_, i) => {
    const ms = now - i * DAY
    const d = new Date(ms)
    const label = i === 0 ? '오늘' : i === 1 ? '어제' : `${d.getMonth() + 1}/${d.getDate()} (${'일월화수목금토'[d.getDay()]})`
    return { key: dateKeyOf(ms), label }
  })
}

/**
 * 명부 텍스트 해석 (엑셀에서 복사한 표 또는 쉼표 구분)
 * 한 줄에 한 명: 반, 번호, 이름, 이메일  — 열 순서가 달라도 이메일(@)·번호(숫자)는 알아서 찾아요.
 * @returns {{ rows: { line: number, group: string, number: number|null, name: string, email: string }[], errors: { line: number, text: string, reason: string }[] }}
 */
export function parseRoster(text) {
  const rows = []
  const errors = []
  const seen = new Set()
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1
    const cells = raw
      .split(raw.includes('\t') ? '\t' : ',')
      .map((c) => c.trim().replace(/^"|"$/g, ''))
      .filter((c) => c !== '')
    if (!cells.length) return
    // 머리글 줄은 건너뜀
    if (cells.some((c) => /^(이메일|email|e-mail|메일)$/i.test(c))) return
    const emailIndex = cells.findIndex((c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c))
    if (emailIndex === -1) {
      errors.push({ line, text: raw.trim(), reason: '이메일이 없어요' })
      return
    }
    const email = normEmail(cells[emailIndex])
    if (seen.has(email)) {
      errors.push({ line, text: raw.trim(), reason: '같은 이메일이 이미 있어요' })
      return
    }
    seen.add(email)
    const rest = cells.filter((_, j) => j !== emailIndex)
    const numberIndex = rest.findIndex((c) => /^\d{1,3}(번)?$/.test(c))
    const number = numberIndex === -1 ? null : Number(rest[numberIndex].replace('번', ''))
    const others = rest.filter((_, j) => j !== numberIndex)
    // 남은 칸: 앞은 반, 뒤는 이름 (하나뿐이면 반으로 봄)
    const group = (others.length >= 2 ? others[0] : (others[0] ?? '')).slice(0, 20)
    const name = others.length >= 2 ? others.slice(1).join(' ') : ''
    if (!group) {
      errors.push({ line, text: raw.trim(), reason: '반 이름이 없어요' })
      return
    }
    rows.push({ line, group, number, name, email })
  })
  return { rows, errors }
}

/**
 * 날짜별 출석: 그날 로그인 기록 또는 활동 신호가 있으면 출석
 * @returns {Map<string, number>} uid → 그날 처음 접속한 시각
 */
export function attendanceOn(dateKey, students, logins) {
  const from = startOf(dateKey)
  const to = from + DAY
  const first = new Map()
  for (const l of logins) {
    if (l.role === 'admin' || l.at < from || l.at >= to) continue
    if (!first.has(l.uid) || l.at < first.get(l.uid)) first.set(l.uid, l.at)
  }
  // 로그인 기록이 없어도(같은 세션 유지) 그날 활동했다면 출석
  for (const s of students) {
    if (first.has(s.uid)) continue
    const seen = [s.lastLogin, s.presence?.date === dateKey ? s.presence.beatAt : 0, s.lastActive].filter((t) => t >= from && t < to)
    if (seen.length) first.set(s.uid, Math.min(...seen))
  }
  return first
}

/**
 * 반별 묶음 · 통계
 * @param {object[]} students 반·번호가 붙은 전체 학생
 * @param {Map<string, object>} pending 명부에 있지만 아직 로그인하지 않은 학생 (email → { group, number, name, email })
 */
export function classSummaries(students, pending, logins, dateKey, { needsHelp }) {
  const present = attendanceOn(dateKey, students, logins)
  const byGroup = new Map()
  const ensure = (g) => {
    if (!byGroup.has(g)) byGroup.set(g, { name: g, students: [], pending: [] })
    return byGroup.get(g)
  }
  for (const s of students) ensure(s.group || '').students.push(s)
  for (const p of pending.values()) ensure(p.group).pending.push(p)

  const list = [...byGroup.values()].map((c) => {
    const sorted = [...c.students].sort((a, b) => (a.number ?? 9999) - (b.number ?? 9999) || a.name.localeCompare(b.name, 'ko'))
    const attended = sorted.filter((s) => present.has(s.uid))
    const total = sorted.length
    return {
      ...c,
      students: sorted,
      pending: [...c.pending].sort((a, b) => (a.number ?? 9999) - (b.number ?? 9999)),
      total,
      attended: attended.length,
      present,
      avgProgress: total ? sorted.reduce((n, s) => n + s.ratio, 0) / total : 0,
      help: sorted.filter(needsHelp).length,
      numbered: sorted.filter((s) => s.number != null).length,
    }
  })
  const named = list.filter((c) => c.name).sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }))
  const unassigned = list.find((c) => !c.name) ?? null
  return { classes: named, unassigned, present }
}
