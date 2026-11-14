// 공용 UI: 토스트 알림 · 축하 효과 · 팝오버
import confetti from 'canvas-confetti'
import { icon } from './icons.js'

const COLORS = ['#6366F1', '#8B5CF6', '#06B6D4', '#22C55E', '#F59E0B', '#F43F5E']
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** 화면 아래에서 터지는 꽃가루 */
export function burst({ big = false, fire = confetti } = {}) {
  if (reducedMotion()) return
  fire({ particleCount: big ? 140 : 80, spread: big ? 100 : 70, startVelocity: big ? 45 : 35, origin: { y: 0.75 }, colors: COLORS, ticks: 220 })
  if (big) {
    setTimeout(() => {
      fire({ particleCount: 60, angle: 60, spread: 60, origin: { x: 0, y: 0.8 }, colors: COLORS })
      fire({ particleCount: 60, angle: 120, spread: 60, origin: { x: 1, y: 0.8 }, colors: COLORS })
    }, 180)
  }
}

/**
 * @param {{ icon?: string, tone?: string, title: string, body?: string, duration?: number }} options
 */
export function toast({ icon: name = 'sparkle', tone = 'indigo', title, body = '', duration = 3400 }) {
  const stack = document.getElementById('toast-stack')
  const item = document.createElement('div')
  item.className = `toast tone-${tone}`
  item.innerHTML = `<span class="toast-icon">${icon(name)}</span><div class="toast-text"><b></b><span></span></div>`
  item.querySelector('b').textContent = title
  item.querySelector('.toast-text span').textContent = body
  if (!body) item.querySelector('.toast-text span').remove()
  stack.append(item)
  while (stack.children.length > 4) stack.firstElementChild.remove()
  requestAnimationFrame(() => item.classList.add('is-visible'))
  setTimeout(() => {
    item.classList.remove('is-visible')
    setTimeout(() => item.remove(), 300)
  }, duration)
}

/** 화면 중앙의 축하 창 (레벨 업, 코스 완주 등) */
export function celebrate({ icon: name, tone = 'purple', eyebrow, title, body, actionLabel = '계속하기' }) {
  const dialog = document.getElementById('celebrate-dialog')
  const root = document.getElementById('celebrate-body')
  root.innerHTML = `
    <canvas class="celebrate-canvas" aria-hidden="true"></canvas>
    <div class="celebrate-medal tone-${tone}">${icon(name)}</div>
    <p class="celebrate-eyebrow"></p>
    <h2 class="celebrate-title" id="celebrate-title"></h2>
    <p class="celebrate-body"></p>
    <button class="btn btn-primary btn-lg" type="button" data-close>${actionLabel}</button>`
  root.querySelector('.celebrate-eyebrow').textContent = eyebrow
  root.querySelector('.celebrate-title').textContent = title
  root.querySelector('.celebrate-body').textContent = body
  root.querySelector('[data-close]').addEventListener('click', () => dialog.close())
  if (!dialog.open) dialog.showModal()
  const fire = confetti.create(root.querySelector('.celebrate-canvas'), { resize: true })
  burst({ big: true, fire })
}

/**
 * 버튼으로 여닫는 팝오버. 바깥을 누르거나 Esc를 누르면 닫힙니다.
 * @returns {{ close: () => void }}
 */
export function setupPopover(button, panel, { onOpen = () => {} } = {}) {
  const close = () => {
    panel.hidden = true
    button.setAttribute('aria-expanded', 'false')
  }
  button.addEventListener('click', (event) => {
    event.stopPropagation()
    const open = panel.hidden
    document.querySelectorAll('.popover').forEach((p) => p !== panel && (p.hidden = true))
    document.querySelectorAll('[aria-expanded="true"]').forEach((b) => b !== button && b.setAttribute('aria-expanded', 'false'))
    panel.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    if (open) onOpen()
  })
  document.addEventListener('click', (event) => {
    if (!panel.hidden && !panel.contains(event.target)) close()
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      close()
      button.focus()
    }
  })
  return { close }
}
