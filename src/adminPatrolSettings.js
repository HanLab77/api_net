// 교사 대시보드 · 집중 순찰 설정
// 순찰 강도 · 주의 기준 점수 · '괜찮아요' 숨김 시간 · 조건(켜기/끄기 · 기준값 · 가중치 · 추가/삭제)
// 설정은 교사별로 Firestore adminSettings/{uid}에 저장하고, 이 기기에도 캐시합니다.
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from './firebaseConfig.js'
import { icon } from './icons.js'
import { toast } from './ui.js'
import { load, save } from './storage.js'
import {
  DEFAULT_PATROL_CONFIG,
  PATROL_SENSITIVITY,
  PATROL_TYPES,
  PATROL_WEIGHTS,
  effectiveParams,
  newPatrolRule,
  normalizePatrolConfig,
  ruleDescription,
} from './patrol.js'

const CACHE_KEY = 'adminPatrolConfig'
const SNOOZE_CHOICES = [5, 10, 20, 30]
const GROUPS = ['집중', '미션', '도움']

/**
 * @param {object} deps
 * @param {(text: string) => string} deps.esc
 * @param {() => { uid: string } | null} deps.getAdmin
 * @param {(config: object) => { online: number, high: number, mid: number }} deps.preview 이 설정으로 지금 순찰하면
 * @param {(config: object) => void} deps.onChange 설정이 바뀌었을 때 (순찰 다시 그리기)
 */
export function createPatrolSettings({ esc, getAdmin, preview, onChange }) {
  const $ = (id) => document.getElementById(id)
  let config = normalizePatrolConfig(load(CACHE_KEY, null))
  let draft = null
  const dialog = $('patrol-settings-dialog')
  const body = $('patrol-settings-body')

  const same = (a, b) => JSON.stringify(normalizePatrolConfig(a)) === JSON.stringify(normalizePatrolConfig(b))

  async function persist(next, { quiet = false } = {}) {
    config = normalizePatrolConfig(next)
    save(CACHE_KEY, config)
    onChange(config)
    const admin = getAdmin()
    if (!admin) return
    try {
      await setDoc(doc(db, 'adminSettings', admin.uid), { patrol: config, updatedAt: serverTimestamp() }, { merge: true })
      if (!quiet) toast({ icon: 'circle-check', tone: 'green', title: '순찰 설정을 저장했어요', body: '다른 기기에서 로그인해도 같은 설정으로 순찰해요.' })
    } catch (err) {
      console.warn('순찰 설정을 서버에 저장하지 못했어요 (이 기기에만 저장됨)', err)
      if (!quiet)
        toast({
          icon: 'alert',
          tone: 'orange',
          title: '이 기기에만 저장했어요',
          body: err?.code === 'permission-denied' ? 'firestore.rules에 추가된 adminSettings 규칙을 게시하면 다른 기기에서도 같은 설정을 써요.' : err.message,
          duration: 8000,
        })
    }
  }

  /** 로그인 후 서버에 저장된 설정 불러오기 */
  async function loadRemote() {
    const admin = getAdmin()
    if (!admin) return
    try {
      const snap = await getDoc(doc(db, 'adminSettings', admin.uid))
      const remote = snap.exists() ? snap.data().patrol : null
      if (remote && !same(remote, config)) {
        config = normalizePatrolConfig(remote)
        save(CACHE_KEY, config)
        onChange(config)
      }
    } catch (err) {
      console.warn('순찰 설정을 불러오지 못했어요 (이 기기의 설정 사용)', err)
    }
  }

  // ---------- 설정 창 ----------

  function open() {
    draft = structuredClone(config)
    render()
    dialog.showModal()
  }

  function seg(name, options, value) {
    return `<div class="seg" role="radiogroup">${options
      .map((o) => `<button type="button" class="seg-btn" role="radio" data-ps-set="${name}" data-value="${esc(o.value)}" aria-checked="${String(o.value) === String(value)}" aria-selected="${String(o.value) === String(value)}">${esc(o.label)}</button>`)
      .join('')}</div>`
  }

  function ruleHTML(rule) {
    const type = PATROL_TYPES[rule.type]
    const eff = effectiveParams(rule, draft.sensitivity)
    const scaled = type.params.some((p) => p.scale && eff[p.key] !== rule.params[p.key])
    return `
      <li class="ps-rule${rule.enabled ? '' : ' is-off'}" data-ps-rule="${rule.id}">
        <div class="ps-rule-head">
          <label class="ps-switch" title="${rule.enabled ? '끄기' : '켜기'}">
            <input type="checkbox" data-ps-toggle="${rule.id}" ${rule.enabled ? 'checked' : ''} aria-label="${esc(type.label)} 사용" />
            <i aria-hidden="true"></i>
          </label>
          <span class="ps-rule-icon">${icon(type.icon)}</span>
          <div class="ps-rule-title">
            <b>${esc(type.label)}</b>
            <small>${esc(ruleDescription(rule, draft.sensitivity))}</small>
          </div>
          <button type="button" class="icon-btn ps-remove" data-ps-remove="${rule.id}" title="조건 삭제" aria-label="${esc(type.label)} 조건 삭제">${icon('trash')}</button>
        </div>
        <div class="ps-rule-body">
          <div class="ps-params">
            ${type.params
              .map(
                (p) => `<label class="ps-param">
                  <span>${esc(p.label)}</span>
                  <span class="ps-num">
                    <input type="number" min="${p.min}" max="${p.max}" step="1" value="${rule.params[p.key]}" data-ps-param="${rule.id}" data-key="${p.key}" />
                    <em>${esc(p.unit)}</em>
                  </span>
                </label>`,
              )
              .join('')}
            ${scaled ? `<span class="ps-scaled" title="순찰 강도가 반영된 실제 기준">${icon('zap')}실제 ${type.params.filter((p) => p.scale).map((p) => `${eff[p.key]}${p.unit}`).join(' · ')}</span>` : ''}
          </div>
          <div class="ps-weight">
            <span>가중치</span>
            <div class="seg" role="radiogroup" aria-label="${esc(type.label)} 가중치">${PATROL_WEIGHTS.map(
              (w) => `<button type="button" class="seg-btn" role="radio" data-ps-weight="${rule.id}" data-value="${w.value}" aria-checked="${w.value === rule.weight}" aria-selected="${w.value === rule.weight}">${w.label}</button>`,
            ).join('')}</div>
          </div>
        </div>
      </li>`
  }

  function renderPreview() {
    const p = preview(normalizePatrolConfig(draft))
    $('patrol-settings-preview').innerHTML = `${icon('eye')}<p>이 설정이면 지금 접속 중인 <b>${p.online}명</b> 중 <b class="tone-rose-text">주의 ${p.high}명</b> · <b class="tone-orange-text">관찰 ${p.mid}명</b>이에요.</p>`
  }

  function render() {
    renderPreview()
    const used = new Set(draft.rules.map((r) => r.type))
    const addable = Object.entries(PATROL_TYPES).filter(([id]) => !used.has(id))
    const dirty = !same(draft, config)
    const active = draft.rules.filter((r) => r.enabled).length

    body.innerHTML = `
      <section class="ps-section">
        <h3>순찰 강도</h3>
        ${seg('sensitivity', Object.entries(PATROL_SENSITIVITY).map(([value, s]) => ({ value, label: s.label })), draft.sensitivity)}
        <p class="ps-help">${esc(PATROL_SENSITIVITY[draft.sensitivity].desc)}</p>
      </section>

      <section class="ps-section ps-grid2">
        <div>
          <h3>'주의' 기준 점수 <b class="ps-value" id="ps-high-value">${draft.highScore}점</b></h3>
          <input class="ps-range" type="range" min="20" max="120" step="5" value="${draft.highScore}" data-ps-high aria-label="주의 기준 점수" />
          <p class="ps-help">조건 점수의 합이 이 값 이상이면 '주의', 낮으면 '관찰'로 표시해요. 낮출수록 '주의'가 많아져요.</p>
        </div>
        <div>
          <h3>'괜찮아요' 숨김 시간</h3>
          ${seg('snoozeMin', SNOOZE_CHOICES.map((m) => ({ value: m, label: `${m}분` })), draft.snoozeMin)}
          <p class="ps-help">'괜찮아요'를 누른 학생을 순찰 목록에서 숨기는 시간이에요.</p>
        </div>
      </section>

      <section class="ps-section">
        <h3>순찰 조건 <small>${active}개 사용 중 · 가중치를 높이면 그 조건만으로도 '주의'가 되기 쉬워요</small></h3>
        ${GROUPS.map((g) => {
          const rules = draft.rules.filter((r) => PATROL_TYPES[r.type].group === g)
          return rules.length ? `<h4 class="ps-group">${g}</h4><ul class="ps-rules">${rules.map(ruleHTML).join('')}</ul>` : ''
        }).join('')}
        ${draft.rules.length ? '' : '<p class="ps-empty">순찰 조건이 없어요. 아래에서 조건을 추가해 주세요.</p>'}
      </section>

      <section class="ps-section">
        <h3>조건 추가 <small>${addable.length ? '눌러서 순찰 조건에 넣어요' : '모든 조건을 사용 중이에요'}</small></h3>
        <div class="ps-addable">
          ${addable
            .map(
              ([id, t]) => `<button type="button" class="ps-add" data-ps-add="${id}">
                <span class="ps-rule-icon">${icon(t.icon)}</span>
                <span><b>${esc(t.label)}${t.extra ? ' <em>추가 조건</em>' : ''}</b><small>${esc(ruleDescription(newPatrolRule(id), draft.sensitivity))}</small></span>
                ${icon('check', 'icon ps-add-plus')}
              </button>`,
            )
            .join('')}
        </div>
      </section>`

    $('patrol-settings-save').disabled = !dirty
    $('patrol-settings-state').textContent = dirty ? '저장하지 않은 변경 있음' : '저장된 설정'
    $('patrol-settings-state').dataset.state = dirty ? 'dirty' : 'saved'
  }

  const ruleOf = (id) => draft.rules.find((r) => r.id === id)

  body.addEventListener('click', (e) => {
    const t = e.target
    const set = t.closest('[data-ps-set]')
    if (set) {
      const key = set.dataset.psSet
      draft[key] = key === 'snoozeMin' ? Number(set.dataset.value) : set.dataset.value
      return render()
    }
    const weight = t.closest('[data-ps-weight]')
    if (weight) {
      ruleOf(weight.dataset.psWeight).weight = Number(weight.dataset.value)
      return render()
    }
    const remove = t.closest('[data-ps-remove]')
    if (remove) {
      draft.rules = draft.rules.filter((r) => r.id !== remove.dataset.psRemove)
      return render()
    }
    const add = t.closest('[data-ps-add]')
    if (add) {
      draft.rules.push(newPatrolRule(add.dataset.psAdd))
      render()
      body.querySelector(`[data-ps-rule="${add.dataset.psAdd}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  })

  body.addEventListener('change', (e) => {
    const t = e.target
    if (t.matches('[data-ps-toggle]')) {
      ruleOf(t.dataset.psToggle).enabled = t.checked
      return render()
    }
    if (t.matches('[data-ps-param]')) {
      const rule = ruleOf(t.dataset.psParam)
      const p = PATROL_TYPES[rule.type].params.find((x) => x.key === t.dataset.key)
      const v = Math.round(Number(t.value))
      rule.params[p.key] = Number.isFinite(v) ? Math.min(p.max, Math.max(p.min, v)) : p.def
      return render()
    }
    if (t.matches('[data-ps-high]')) return render()
  })

  body.addEventListener('input', (e) => {
    if (e.target.matches('[data-ps-high]')) {
      draft.highScore = Number(e.target.value)
      $('ps-high-value').textContent = `${draft.highScore}점`
      renderPreview()
      $('patrol-settings-save').disabled = same(draft, config)
    }
  })

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog || e.target.closest('[data-ps-close]')) {
      if (!same(draft, config) && !confirm('저장하지 않은 변경이 있어요. 닫을까요?')) return
      dialog.close()
    }
  })
  dialog.addEventListener('cancel', (e) => {
    if (!same(draft, config) && !confirm('저장하지 않은 변경이 있어요. 닫을까요?')) e.preventDefault()
  })
  $('patrol-settings-reset').addEventListener('click', () => {
    draft = structuredClone(DEFAULT_PATROL_CONFIG)
    render()
  })
  $('patrol-settings-save').addEventListener('click', async () => {
    await persist(draft)
    dialog.close()
  })

  return {
    get: () => config,
    open,
    loadRemote,
    /** 순찰 화면의 강도 버튼 (바로 저장) */
    setSensitivity(value) {
      if (!PATROL_SENSITIVITY[value] || value === config.sensitivity) return
      persist({ ...config, sensitivity: value }, { quiet: true })
      toast({ icon: 'eye', tone: 'indigo', title: `순찰 강도: ${PATROL_SENSITIVITY[value].label}`, body: PATROL_SENSITIVITY[value].desc })
    },
  }
}
