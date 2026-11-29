// 학생 화면: 선생님이 보낸 조언 메시지를 실시간으로 받아 표시합니다.
// - 새 메시지가 오면 화면 오른쪽 위에 카드가 뜨고, '확인'을 누를 때까지 사라지지 않습니다.
// - 상단 바의 '선생님 메시지' 버튼으로 지난 메시지를 다시 볼 수 있습니다.
import { markTeacherMessageRead, watchTeacherMessages } from './cloud.js'
import { icon } from './icons.js'
import { setupPopover } from './ui.js'

const $ = (id) => document.getElementById(id)

const MAX_CARDS = 3

function timeAgo(at) {
  const s = Math.floor((Date.now() - at) / 1000)
  if (s < 60) return '방금 전'
  if (s < 3600) return `${Math.floor(s / 60)}분 전`
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`
  return new Date(at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })
}

/** @param {string} uid 로그인한 학생 UID */
export function startTeacherMessages(uid) {
  const els = { button: $('tmsg-button'), count: $('tmsg-count'), panel: $('tmsg-panel'), list: $('tmsg-list'), stack: $('tmsg-stack') }
  if (!els.button) return

  let messages = []
  const shown = new Set() // 이미 카드로 띄운 메시지
  const pendingRead = new Set() // 읽음 처리 요청 중
  let first = true

  const unread = () => messages.filter((m) => !m.readAt && !pendingRead.has(m.id))

  function markRead(ids) {
    for (const id of ids) {
      if (pendingRead.has(id)) continue
      pendingRead.add(id)
      markTeacherMessageRead(uid, id)
        .catch((err) => {
          console.warn('메시지 읽음 처리 실패', err)
          pendingRead.delete(id)
        })
        .finally(renderCount)
    }
    renderCount()
  }

  function renderCount() {
    const n = unread().length
    els.count.hidden = n === 0
    els.count.textContent = n > 9 ? '9+' : String(n)
    els.button.setAttribute('aria-label', n ? `선생님 메시지 (읽지 않은 메시지 ${n}개)` : '선생님 메시지')
  }

  function renderList() {
    els.list.replaceChildren()
    if (!messages.length) {
      els.list.innerHTML = `<li class="notif-empty">${icon('message')}<p>아직 받은 메시지가 없어요.<br />선생님이 조언을 보내면 여기에 표시돼요.</p></li>`
      return
    }
    for (const m of messages) {
      const li = document.createElement('li')
      li.className = `notif-item tmsg-item ${m.readAt ? '' : 'is-unread'}`
      li.innerHTML = `<span class="notif-icon tone-indigo">${icon('message')}</span><div><b></b><p></p><time></time></div>`
      li.querySelector('b').textContent = m.fromName
      li.querySelector('p').textContent = m.text
      li.querySelector('time').textContent = timeAgo(m.at)
      els.list.append(li)
    }
  }

  function closeCard(card) {
    card.classList.remove('is-visible')
    setTimeout(() => card.remove(), 300)
  }

  function showCard(m) {
    const card = document.createElement('div')
    card.className = 'tmsg-card'
    card.dataset.id = m.id
    card.innerHTML = `
      <div class="tmsg-card-head">
        <span class="tmsg-card-icon">${icon('message')}</span>
        <div><b>선생님 메시지</b><small></small></div>
      </div>
      <p class="tmsg-card-text"></p>
      <button type="button" class="btn btn-sm btn-primary">${icon('check')}<span>확인했어요</span></button>`
    card.querySelector('small').textContent = `${m.fromName} · ${timeAgo(m.at)}`
    card.querySelector('.tmsg-card-text').textContent = m.text
    card.querySelector('button').addEventListener('click', () => {
      markRead([m.id])
      closeCard(card)
    })
    els.stack.prepend(card)
    // 너무 많이 쌓이면 오래된 카드부터 닫기 (읽음 처리는 하지 않음 → 목록에서 확인 가능)
    while (els.stack.children.length > MAX_CARDS) els.stack.lastElementChild.remove()
    requestAnimationFrame(() => card.classList.add('is-visible'))
  }

  watchTeacherMessages(uid, (list) => {
    messages = list
    // 새로 도착했거나(실시간) 접속 전에 와 있던 읽지 않은 메시지를 카드로 표시
    const fresh = unread()
      .filter((m) => !shown.has(m.id))
      .slice(0, first ? MAX_CARDS : undefined)
      .reverse()
    for (const m of fresh) {
      shown.add(m.id)
      showCard(m)
    }
    if (!first && fresh.length) els.button.classList.add('is-ringing')
    first = false
    // 다른 기기에서 읽음 처리된 메시지의 카드는 닫기
    for (const card of [...els.stack.children]) {
      if (messages.find((m) => m.id === card.dataset.id)?.readAt) closeCard(card)
    }
    renderCount()
    if (!els.panel.hidden) renderList()
  })

  els.button.addEventListener('animationend', () => els.button.classList.remove('is-ringing'))

  setupPopover(els.button, els.panel, {
    onOpen: () => {
      renderList()
      // 목록을 열면 모두 읽음 처리하고 떠 있는 카드도 닫기
      const ids = unread().map((m) => m.id)
      if (ids.length) markRead(ids)
      for (const card of [...els.stack.children]) closeCard(card)
    },
  })
  renderCount()
}
