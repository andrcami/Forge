'use strict'
// Forge dashboard page. Design rules: DESIGN.md at the repo root.
// All server-provided text goes in through textContent.
// Project HTML only ever loads in a sandboxed iframe (allow-scripts, never allow-same-origin).

const TOKEN = new URLSearchParams(location.search).get('t') || ''

/** Builds an element; children may be nodes or strings (strings become text nodes). */
function h(tag, props, ...kids) {
  const e = document.createElement(tag)
  setProps(e, props)
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue
    e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)))
  }
  return e
}
/** Same as h(), for SVG elements. */
function s(tag, props, ...kids) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag)
  setProps(e, props)
  for (const kid of kids.flat(Infinity)) if (kid) e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)))
  return e
}
function setProps(e, props) {
  if (!props) return
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') e.setAttribute('class', v)
    else if (k === 'text') e.textContent = v
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
    else e.setAttribute(k, v === true ? '' : v)
  }
}
const clear = el => { el.replaceChildren(); return el }
const $ = id => document.getElementById(id)
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'x-forge-token': TOKEN, ...(opts.body ? { 'content-type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: opts.timeoutMs ? AbortSignal.timeout(opts.timeoutMs) : undefined,
  })
  let data = null
  try { data = await res.json() } catch { /* not JSON */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || `${res.status} ${res.statusText}`)
    err.status = res.status
    err.data = data // some errors carry what could still be read, such as the explainer's steps
    throw err
  }
  return data
}

const errText = e => (e instanceof Error ? e.message : String(e))
const tags = list => h('span', null, (list || []).map(t => h('span', { class: 'tag', text: t })))
const fileUrl = (projectId, rel) =>
  `/files/${encodeURIComponent(TOKEN)}/${projectId}/${rel.split('/').map(encodeURIComponent).join('/')}`
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const state = {
  overview: null, lessons: null, projects: null, projectsError: null,
  selected: null, sub: 'diagrams', diagram: null, graphDir: null,
  expanded: new Set(), // board columns showing all their cards
  laneOpen: false, // the "Not on Forge" lane stays open across re-renders
}

const store = {
  get(k) { try { return localStorage.getItem(k) } catch { return null } },
  set(k, v) { try { localStorage.setItem(k, v) } catch { /* private mode */ } },
}

function showBanner(text) {
  const b = $('banner')
  b.hidden = !text
  b.textContent = text || ''
}

// ---------- tabs ----------
const TABS = ['floor', 'lessons', 'companions', 'settings', 'help']
let currentTab = 'floor'
/** Set by the Settings library card: repaints its facts with the overview's latest sync. */
let repaintSettingsLibrary = null

function showTab(name, focus = false) {
  currentTab = name
  for (const t of TABS) {
    $(`tab-${t}`).hidden = t !== name
    const b = $(`tab-btn-${t}`)
    b.setAttribute('aria-selected', String(t === name))
    b.tabIndex = t === name ? 0 : -1
    if (t === name && focus) b.focus()
  }
  if (name === 'lessons') loadLessons().then(renderLessons)
  if (name === 'companions') renderCompanions()
  if (name === 'settings') renderSettings()
  if (name === 'help') renderHelp()
}
for (const b of document.querySelectorAll('#tabs button')) {
  b.addEventListener('click', () => showTab(b.dataset.tab))
  b.addEventListener('keydown', e => {
    const i = TABS.indexOf(b.dataset.tab)
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key]
    if (next === undefined) return
    e.preventDefault()
    showTab(TABS[(next + TABS.length) % TABS.length], true)
  })
}

// ---------- header: refresh, stop ----------
// the header wraps to two rows on a narrow window: sticky parts and jump targets stop below its real height
const pageHeader = document.querySelector('body > header')
new ResizeObserver(() => document.documentElement.style.setProperty('--header-h', `${pageHeader.offsetHeight}px`)).observe(pageHeader)

$('refresh').addEventListener('click', async ev => {
  const btn = ev.currentTarget // null once the handler awaits
  btn.disabled = true
  try { await api('/api/refresh', { method: 'POST' }) } catch (e) { showBanner(`Refresh failed: ${errText(e)}`) }
  btn.disabled = false
  state.lessons = null
  loadAll()
})

$('stop').addEventListener('click', async (ev) => {
  const btn = ev.currentTarget
  if (btn.disabled) return
  btn.disabled = true // a second click while the first request runs must do nothing
  try { await api('/api/stop', { method: 'POST' }) } catch (e) { btn.disabled = false; showBanner(`Could not stop the dashboard: ${errText(e)}`); return }
  for (const b of document.querySelectorAll('header button')) b.disabled = true
  document.querySelector('main').replaceChildren(h('div', { class: 'card' },
    h('h2', { text: 'The dashboard has stopped.' }),
    h('p', { class: 'muted', text: 'Click the Forge Dashboard icon, or run forge dashboard, to start it again.' })))
})

// ---------- data ----------
let syncTimer = null

async function loadOverview() {
  let o
  try {
    o = await api('/api/overview')
  } catch (e) {
    showBanner(`Could not load the overview: ${errText(e)}`)
    return
  }
  state.overview = o
  renderHeader(o)
  clearTimeout(syncTimer)
  if (o.sync && o.sync.state === 'pulling') syncTimer = setTimeout(() => { state.lessons = null; loadAll() }, 1500)
}

async function loadProjects() {
  try {
    state.projects = await api('/api/projects')
    state.projectsError = null
  } catch (e) {
    state.projects = state.projects || []
    state.projectsError = errText(e)
  }
}

async function loadLessons() {
  if (state.lessons) return
  try { state.lessons = await api('/api/lessons') } catch (e) { state.lessons = { error: errText(e) } }
}

/** Overview first (fast, local), then the rest; each part paints when it arrives. */
async function loadAll() {
  await loadOverview()
  renderAll()
  await Promise.all([loadProjects(), loadLessons()])
  renderAll()
}

function renderAll() {
  renderFloor()
  if (currentTab === 'lessons') renderLessons()
  if (currentTab === 'companions') renderCompanions()
  if (currentTab === 'help') renderHelpTodo() // only the live part: a full redraw would lose the reader's place
  if (currentTab === 'settings' && repaintSettingsLibrary) repaintSettingsLibrary()
}

function renderHeader(o) {
  const st = o.store
  $('store').textContent = `Lesson library: ${st.backend}${st.remote ? ' - ' + st.remote : ''} (${st.path})`
  const sync = o.sync || {}
  const label = { idle: 'not synced yet', pulling: 'pulling...', done: 'synced', failed: 'pull failed' }[sync.state] || sync.state
  const at = sync.at ? ' ' + new Date(sync.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
  const el = $('sync')
  el.textContent = `Library ${label}${at}`
  el.className = sync.state === 'failed' ? 'bad' : sync.state === 'pulling' ? 'muted live' : 'muted'
  showBanner(sync.state === 'failed' ? `Library pull failed. Showing the local copy. Press Refresh to try again. (${sync.error || 'unknown error'})` : '')
  const n = o.stats.nearDuplicatePairs
  $('dupe-count').textContent = n ? String(n) : ''
  updateOptimiseButton()
}

// ---------- floor ----------
const PHASES = ['scope', 'architecture', 'design', 'build']
const EMPTY_COL = {
  scope: 'No project in scope. Run /forge:scope in a project to start one.',
  architecture: 'No project in architecture. It runs after you approve the scope.',
  design: 'No project in design. Design runs after you approve the architecture, when the project has UI.',
  build: 'No project in build. Build runs after the architecture, and the design when there is UI.',
}
const COL_CAP = 6

function renderFloor() {
  renderChecklist()
  renderBoard()
  renderFloorRow()
  if (state.selected) renderDetail()
}

function hint(text) { return h('p', { class: 'hint', text }) }

function checklistSteps() {
  const o = state.overview
  const ps = state.projects || []
  const total = o ? o.stats.total : 0
  return [
    { title: 'Tell Forge where projects live', how: ['Run ', h('code', { text: 'forge projects roots add <folder>' })], done: ps.length > 0 },
    { title: 'Start a project', how: ['Run ', h('code', { text: '/forge:scope' }), ' in Claude Code'], done: ps.some(p => p.state) },
    { title: 'Harvest lessons', how: ['Before each PR run ', h('code', { text: '/forge:harvest' })], done: total > 0 },
    { title: 'Tidy the library', how: ['Press Optimise when duplicates appear'], done: total > 0 && o.stats.nearDuplicatePairs === 0 },
  ]
}

function ring(done, total) {
  const C = 2 * Math.PI * 32
  return s('svg', { width: 80, height: 80, viewBox: '0 0 80 80', role: 'img', 'aria-label': `${done} of ${total} steps done` },
    s('circle', { class: 'ring-track', cx: 40, cy: 40, r: 32, fill: 'none', 'stroke-width': 8 }),
    s('circle', { class: 'ring-fill', cx: 40, cy: 40, r: 32, fill: 'none', 'stroke-width': 8, 'stroke-linecap': 'round',
      'stroke-dasharray': `${(C * done) / total} ${C}`, transform: 'rotate(-90 40 40)', opacity: done ? 1 : 0 }),
    s('text', { class: 'ring-text', x: 40, y: 46, 'text-anchor': 'middle', text: `${done}/${total}` }))
}

function renderChecklist() {
  const box = clear($('checklist'))
  if (!state.overview || !state.projects) return // wait for both: no flash of a wrong checklist
  const steps = checklistSteps()
  const doneMask = steps.map(x => (x.done ? '1' : '0')).join('')
  const before = store.get('forge.checklist.done') || doneMask
  store.set('forge.checklist.done', doneMask)
  const done = steps.filter(x => x.done).length
  const noProjects = state.projects.length === 0
  if (done === steps.length) return
  if (!noProjects && store.get('forge.checklist.hidden') === '1') return
  box.append(h('div', { class: 'card start' },
    ring(done, steps.length),
    h('div', null,
      h('h2', { text: 'Getting started with Forge' }),
      h('ol', null, steps.map((x, i) => h('li', { class: (x.done ? 'done' : '') + (x.done && before[i] === '0' ? ' fresh' : '') },
        h('b', null, h('span', { class: 'mark', 'aria-hidden': 'true', text: x.done ? '✓' : `${i + 1}` }), x.title,
          h('span', { class: 'visually-hidden', text: x.done ? ' (done)' : '' })),
        x.how)))),
    noProjects ? null : h('button', { class: 'btn', type: 'button', text: 'Hide', onclick: () => { store.set('forge.checklist.hidden', '1'); renderChecklist() } })))
}

function laneLabel(p) {
  return { 'no-state': 'Forge not set up', 'no-forge': 'no Forge', missing: 'folder missing', unreadable: 'state unreadable' }[p.status] || p.status
}

/** A branch name with a drawn branch icon (the ⎇ character is missing from many fonts). */
function branchTag(label, cls = 'br') {
  const icon = s('svg', { class: 'br-icon', width: 12, height: 12, viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'none',
    stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
  s('line', { x1: 6, y1: 3, x2: 6, y2: 15 }),
  s('circle', { cx: 18, cy: 6, r: 3 }),
  s('circle', { cx: 6, cy: 18, r: 3 }),
  s('path', { d: 'M18 9a9 9 0 0 1-9 9' }))
  return h('span', { class: cls, title: `Branch: ${label}` }, icon, h('span', { text: label }))
}

/** "main", "feature/x" or "detached 6be509d": what a checkout has out. */
function branchLabel(repo) {
  return repo.branch || (repo.detached ? `detached ${repo.detached}` : 'unknown HEAD')
}

/**
 * Folders that are checkouts of one git repository (the main folder and its
 * worktrees) are one project: the host card stands for the repo, and the other
 * checkouts are listed under it as branches. The host is the main checkout,
 * unless it has no Forge state and another checkout does.
 */
function groupCheckouts(ps) {
  const byRepo = new Map()
  for (const p of ps) if (p.repo) byRepo.set(p.repo.id, [...(byRepo.get(p.repo.id) || []), p])
  const branches = new Map()
  const hidden = new Set()
  for (const g of byRepo.values()) {
    if (g.length < 2) continue
    const main = g.find(p => p.repo.main)
    const host = main && (main.state || !g.some(p => p.state)) ? main : (g.find(p => p.state) || g[0])
    const others = g.filter(p => p !== host)
    branches.set(host.id, others)
    for (const o of others) hidden.add(o.id)
  }
  return { hosts: ps.filter(p => !hidden.has(p.id)), branches }
}

/** A host card, with its repo's other checkouts listed under it. */
function projectEntry(p, branches) {
  const others = branches.get(p.id)
  if (!others) return projectCard(p)
  return h('div', { class: 'pgroup' },
    projectCard(p, branchLabel(p.repo)),
    h('div', { class: 'wts', role: 'group', 'aria-label': `Other checkouts of ${p.name}` },
      h('span', { class: 'wts-h', text: `${plural(others.length, 'other checkout')} of this repo` }),
      others.map(o => {
        const phase = o.state ? o.state.phase : laneLabel(o)
        return h('button', {
          type: 'button',
          class: 'wt' + (o.state && o.state.escalation ? ' esc' : ''),
          'aria-pressed': String(state.selected === o.id),
          title: o.path,
          onclick: () => selectProject(o.id),
        },
        branchTag(branchLabel(o.repo)),
        h('span', { class: 'wt-meta', text: [o.name, phase, o.lastActivity ? activeText(o.lastActivity) : null].filter(Boolean).join(' · ') }))
      })))
}

function projectCard(p, branch) {
  const st = p.state
  const esc = st && st.escalation
  const meta = []
  if (st && st.sizeClass) meta.push(st.sizeClass)
  if (st && st.hasUI) meta.push('UI')
  meta.push(plural(p.lessonCount, 'lesson'))
  if (!st) meta.unshift(laneLabel(p))
  if (branch) meta.unshift(branchTag(branch, 'br-meta'))
  return h('button', {
    type: 'button',
    class: 'pcard' + (esc ? ' esc' : '') + (!st && p.status !== 'no-state' ? ' dim' : ''),
    'aria-pressed': String(state.selected === p.id),
    onclick: () => selectProject(p.id),
  },
  h('b', { text: p.name }),
  h('span', { class: 'meta' }, meta.map(m => (m instanceof Node ? m : h('span', { text: m })))),
  p.lastActivity ? h('span', { class: 'active', title: `Last git activity or Forge state change: ${new Date(p.lastActivity).toLocaleString()}`,
    text: `Last active ${activeText(p.lastActivity)}` }) : null,
  approvalLine(st),
  esc ? h('span', { class: 'esc-t', text: `Sent back from ${esc.from} to ${esc.owner}` }) : null,
  esc && esc.conflict ? h('span', { class: 'esc-why', title: esc.conflict, text: esc.conflict }) : null)
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
/** "2 hours ago", "yesterday", "3 weeks ago". */
function ago(iso) {
  const s = (Date.parse(iso) - Date.now()) / 1000
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (Math.abs(s) >= size) return rtf.format(Math.round(s / size), unit)
  }
  return 'just now'
}

/** Under a day: "3 hours ago". Older: "18 Dec, 08:10", with the year when it is not this year. */
function activeText(iso) {
  const d = new Date(iso)
  if (Date.now() - d.getTime() < 864e5) return ago(iso)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  const day = d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
  return `${day}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
}

/** Approved phases, oldest first, as "scope 17 Dec · design 18 Dec"; the full date is in the tooltip. */
function approvalLine(st) {
  const done = st && st.approvals
    ? Object.entries(st.approvals).filter(([, v]) => v).map(([k, v]) => [k, String(v)]).sort((a, b) => a[1].localeCompare(b[1]))
    : []
  if (!done.length) return null
  const short = v => {
    const d = new Date(v.length === 10 ? v + 'T00:00:00' : v)
    return isNaN(d) ? v.slice(0, 10) : d.toLocaleDateString([], { day: 'numeric', month: 'short' })
  }
  return h('span', { class: 'appr', title: 'Approved: ' + done.map(([k, v]) => `${k} ${v.slice(0, 10)}`).join(', ') },
    done.map(([k, v]) => h('span', null, h('span', { class: 'ok', 'aria-hidden': 'true', text: '✓' }), ` ${k} ${short(v)}`)))
}

function renderBoard() {
  const box = clear($('board'))
  if (!state.projects) {
    box.append(h('div', { class: 'card' }, h('h2', { text: 'Project pipeline' }), h('p', { class: 'muted', text: 'Looking for projects...' })))
    return
  }
  if (state.projectsError) box.append(h('p', { class: 'warn', text: `Could not read projects: ${state.projectsError}` }))
  const ps = state.projects
  if (!ps.length) return // the checklist takes the board's place
  const { hosts, branches } = groupCheckouts(sortProjects(ps))
  const sorted = hosts
  const entry = p => projectEntry(p, branches)
  const staged = sorted.filter(p => p.state)
  const phases = [...PHASES]
  for (const p of staged) if (!phases.includes(p.state.phase)) phases.push(p.state.phase)
  const card = h('div', { class: 'card' },
    h('div', { class: 'board-head' }, h('h2', { text: 'Project pipeline' }), sortControl()),
    hint('Each project moves left to right. You approve every phase before the next one starts. A red border means a later phase sent work back.'))
  const pipe = h('div', { class: 'pipe', style: `--cols:${Math.min(phases.length, 6)}` })
  phases.forEach((ph, i) => {
    const here = staged.filter(p => p.state.phase === ph)
    const open = state.expanded.has(ph)
    const shown = open ? here : here.slice(0, COL_CAP)
    pipe.append(h('div', { class: 'col' },
      h('h3', null, h('span', { text: `${i + 1} · ${ph}` }), h('span', { text: String(here.length) })),
      here.length ? shown.map(entry) : h('div', { class: 'empty', text: EMPTY_COL[ph] || `No project in ${ph}.` }),
      here.length > COL_CAP ? h('button', { class: 'linklike small', type: 'button', text: open ? 'Show fewer' : `+${here.length - COL_CAP} more`,
        onclick: () => { open ? state.expanded.delete(ph) : state.expanded.add(ph); renderBoard() } }) : null))
  })
  card.append(pipe)
  const lane = sorted.filter(p => !p.state)
  if (lane.length) {
    const d = h('details', { class: 'lane', ontoggle: e => { state.laneOpen = e.target.open } },
      h('summary', { text: `Not on Forge (${lane.length}): git repos with no docs/forge/state.json. Their lessons, graphs and diagrams still open here.` }),
      h('div', { class: 'grid' }, lane.map(entry)))
    const inLane = id => lane.some(p => p.id === id || (branches.get(p.id) || []).some(o => o.id === id))
    if (state.laneOpen || inLane(state.selected)) d.open = true
    card.append(d)
  }
  box.append(card)
}

const SORTS = [['name', 'Name'], ['active', 'Last active']]
const sortKey = () => (store.get('forge.board.sort') === 'active' ? 'active' : 'name')

/** Name keeps the server's order (by name). Last active puts the newest first and projects with no activity last. */
function sortProjects(ps) {
  if (sortKey() !== 'active') return ps
  const t = p => (p.lastActivity ? Date.parse(p.lastActivity) : -Infinity)
  return [...ps].sort((a, b) => t(b) - t(a) || a.name.localeCompare(b.name))
}

function sortControl() {
  const key = sortKey()
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Sort project cards' },
    h('span', { class: 'muted small', text: 'Sort' }),
    SORTS.map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(k === key), text: label,
      onclick: () => { if (k !== key) { store.set('forge.board.sort', k); renderBoard() } } })))
}

/** Lessons first seen in each of the last `weeks` weeks, oldest first. */
function weeklyNew(lessons, weeks = 12) {
  const counts = new Array(weeks).fill(0)
  const now = Date.now()
  for (const l of lessons) {
    const first = (l.evidence || []).map(e => e.date).filter(Boolean).sort()[0]
    if (!first) continue
    const ago = Math.floor((now - Date.parse(first)) / (7 * 864e5))
    if (ago >= 0 && ago < weeks) counts[weeks - 1 - ago]++
  }
  return counts
}

function sparkline(values) {
  const W = 240, H = 64, max = Math.max(1, ...values)
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - 4 - (v / max) * (H - 8)])
  const line = pts.map(p => p.map(n => n.toFixed(1)).join(',')).join(' ')
  return s('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img',
    'aria-label': `New lessons per week, last ${values.length} weeks: ${values.join(', ')}` },
  s('polygon', { class: 'spark-area', points: `0,${H} ${line} ${W},${H}` }),
  s('polyline', { class: 'spark-line', points: line }))
}

function donut(parts) {
  const total = parts.reduce((a, p) => a + p.n, 0)
  const svg = s('svg', { class: 'donut', width: 120, height: 120, viewBox: '0 0 42 42', role: 'img',
    'aria-label': parts.map(p => `${p.label} ${p.n}`).join(', ') })
  if (!total) { svg.append(s('circle', { class: 'seg-0', cx: 21, cy: 21, r: 15.9155, fill: 'none', 'stroke-width': 6 })); return svg }
  let at = 0
  for (const p of parts) {
    const pct = (p.n / total) * 100
    if (pct) svg.append(s('circle', { class: p.cls, cx: 21, cy: 21, r: 15.9155, fill: 'none', 'stroke-width': 6,
      'stroke-dasharray': `${pct} ${100 - pct}`, 'stroke-dashoffset': String(25 - at) }))
    at += pct
  }
  return svg
}

const stateClass = st => (st === 'current' ? 'good' : st === 'behind' || st === 'missing' || st === 'BEHIND' || st === 'not installed' ? 'bad' : 'mut')
const optionalClass = st => (st === 'installed' ? 'good' : st === 'behind' ? 'bad' : 'mut')
const needsUpdate = r => r.update && r.state !== 'current' && r.state !== 'newer'
/** Known to need work: a companion that is installed without a readable version is not. */
const isBehind = r => needsUpdate(r) && r.state !== 'unknown'
/** The pill's word: "unknown" says nothing about a companion that is there. */
const stateWord = r => (r.state === 'unknown' ? 'installed' : r.state)

function renderFloorRow() {
  const box = clear($('floor-row'))
  const o = state.overview
  if (!o) return
  const st = o.stats

  const lib = h('div', { class: 'card' }, h('h2', { text: 'Lesson library' }),
    hint('Rules Forge learned in your projects. Optimise finds lessons that say the same thing.'))
  const lessons = Array.isArray(state.lessons) ? state.lessons : null
  const weeks = lessons ? weeklyNew(lessons) : null
  const recent = weeks ? weeks.slice(-4).reduce((a, b) => a + b, 0) : null
  lib.append(h('div', { class: 'lib' },
    h('div', null, h('div', { class: 'big', text: String(st.total) }),
      h('div', { class: 'muted small', text: recent === null ? 'lessons' : `lessons · ${recent} new in 4 weeks` })),
    weeks ? sparkline(weeks) : h('span', { class: 'muted small', text: 'Loading history...' })))
  const n = st.nearDuplicatePairs
  lib.append(h('div', { class: 'toolbar', style: 'margin:12px 0 0' },
    h('span', { class: 'small', text: n ? `${plural(n, 'near-duplicate pair')} to review.` : 'No near-duplicates.' }),
    h('span', { class: 'muted small', text: 'Claude proposes; you Apply.' })))
  if (o.skipped && o.skipped.length) {
    lib.append(h('p', { class: 'warn small' }, `${plural(o.skipped.length, 'lesson file')} skipped: `,
      o.skipped.map(x => `${x.file} (${x.error})`).join('; ')))
  }

  const parts = [
    { label: 'confirmed', n: st.byStatus.confirmed, cls: 'seg-1', key: 'k1' },
    { label: 'observed', n: st.byStatus.observed, cls: 'seg-2', key: 'k2' },
    { label: 'retired', n: st.byStatus.retired, cls: 'seg-3', key: 'k3' },
  ]
  const status = h('div', { class: 'card' }, h('h2', { text: 'How sure are we?' }),
    hint('Observed: seen in one project. Confirmed: seen again in a second project.'),
    donut(parts),
    h('div', { class: 'legend' }, parts.map(p => h('span', null, h('i', { class: p.key }), `${p.label} ${p.n}`))),
    h('p', { class: 'muted small', style: 'text-align:center;margin:8px 0 0', text: `${o.projectLessonTotal} more kept inside projects` }))

  const comps = o.companions || []
  const behind = comps.filter(isBehind).length
  const unread = comps.filter(r => r.state === 'unknown').length
  const cc = h('div', { class: 'card' }, h('h2', { text: 'Companion skills' }),
    hint(behind ? `${plural(behind, 'skill')} to install or update.`
      : unread ? `Plugins Forge works with. None is known to be behind. ${plural(unread, 'version')} can't be confirmed.`
      : 'Plugins Forge works with. All up to date.'))
  if (!comps.length) cc.append(h('p', { class: 'muted small', text: 'No companions reported.' }))
  for (const r of comps.slice(0, 6)) {
    cc.append(h('div', { class: 'comp' }, h('span', { text: r.name }), h('span', { class: `pill ${stateClass(r.state)}`, text: stateWord(r) })))
  }
  for (const r of o.optional || []) {
    cc.append(h('div', { class: 'comp', 'data-optional': r.name }, h('span', { text: r.name }),
      h('span', { class: `pill ${optionalClass(r.state)}`, text: r.state === 'not installed' ? 'optional' : r.state })))
  }
  cc.append(h('button', { class: 'linklike small', type: 'button', text: comps.length > 6 ? `All ${comps.length} and update commands` : 'Versions and update commands',
    onclick: () => showTab('companions') }))

  box.append(lib, status, cc)
}

// ---------- project detail ----------
function selectProject(id) {
  const same = state.selected === id
  state.selected = same ? null : id
  state.graphDir = null
  state.sub = 'diagrams'
  state.diagram = null
  renderBoard()
  renderDetail()
  if (!same) $('detail').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' })
}

const NO_FORGE = 'Forge is not used in this git repo: it has no docs/forge/state.json and no project lessons. ' +
  'Its graph and diagrams still show here if it has them.'
const NO_STATE = 'Forge is not set up in this project: it has lessons in .claude/skills but no docs/forge/state.json, ' +
  'so its phase and approvals are unknown. Its lessons, graph and diagrams still show here.'
const SUBS = [['diagrams', 'Diagrams'], ['graph', 'Graph'], ['report', 'Report'], ['lessons', 'Lessons']]

const approvals = st => (st && st.approvals
  ? Object.entries(st.approvals).filter(([, v]) => v).map(([k, v]) => `${k} ${String(v).slice(0, 10)}`).join(' · ')
  : '')

function renderDetail() {
  const box = clear($('detail'))
  const p = state.projects && state.projects.find(x => x.id === state.selected)
  if (!p) { state.selected = null; return }
  const st = p.state
  const card = h('div', { class: 'card' })
  card.append(h('div', { class: 'detail-head' },
    h('h2', { text: p.name }),
    st ? h('span', { class: 'muted small', text: `phase ${st.phase}${st.sizeClass ? ' · ' + st.sizeClass : ''}${st.hasUI ? ' · UI' : ''}` }) : null,
    st && approvals(st) ? h('span', { class: 'muted small', text: `approved: ${approvals(st)}` }) : null,
    h('button', { class: 'btn', type: 'button', text: 'Close', style: 'margin-left:auto', onclick: () => selectProject(p.id) })))
  if (st && st.escalation) {
    const e = st.escalation
    card.append(h('div', { class: 'lesson', style: 'border-color:var(--color-danger)' },
      h('b', { class: 'bad', text: `Sent back from ${e.from} to ${e.owner}` }),
      e.conflict ? h('div', { class: 'body', text: `Problem: ${e.conflict}` }) : null,
      e.proposal ? h('div', { class: 'body', text: `Proposed: ${e.proposal}` }) : null,
      h('div', { class: 'muted small', text: `Run the ${e.owner} phase in this project to resolve it.` })))
  }
  if (p.status === 'no-state') card.append(hint(NO_STATE))
  if (p.status === 'no-forge') card.append(hint(NO_FORGE))
  card.append(h('div', { class: 'subtabs' }, SUBS.map(([key, label]) =>
    h('button', { type: 'button', 'aria-selected': String(state.sub === key), text: label, onclick: () => { state.sub = key; renderDetail() } }))))
  const pane = h('div')
  card.append(pane)
  box.append(card)
  if ((p.status === 'missing' || p.status === 'unreadable') && !p.diagrams.length && !p.graphs.length) {
    pane.append(h('p', { class: 'muted', text: p.error || p.status }))
    return
  }
  if (state.sub === 'diagrams') diagramsPane(p, pane)
  else if (state.sub === 'graph') graphPane(p, pane)
  else if (state.sub === 'report') reportPane(p, pane)
  else lessonsPane(p, pane)
}

function frame(src, title) {
  return h('iframe', { sandbox: 'allow-scripts', src, title, referrerpolicy: 'no-referrer' })
}

function diagramsPane(p, pane) {
  if (!p.diagrams.length) { pane.append(h('p', { class: 'muted', text: 'No diagrams yet. archify writes them to docs/forge/ during architecture.' })); return }
  if (!state.diagram || !p.diagrams.some(d => d.file === state.diagram)) state.diagram = p.diagrams[0].file
  const holder = h('div')
  const paint = () => clear(holder).append(frame(fileUrl(p.id, state.diagram), 'diagram'))
  const chips = h('div', { class: 'chips toolbar' })
  const drawChips = () => clear(chips).append(...p.diagrams.map(d =>
    h('button', { type: 'button', text: d.name, 'aria-pressed': String(d.file === state.diagram), onclick: () => { state.diagram = d.file; drawChips(); paint() } })))
  drawChips()
  pane.append(chips, holder)
  paint()
}

function select(label, options, value, onchange) {
  const el = h('select', { 'aria-label': label, onchange: e => onchange(e.target.value) },
    h('option', { value: '', text: label }),
    options.map(o => h('option', { value: o, text: o })))
  el.value = value
  return el
}

/** The graph the picker shows: the one chosen before, else the first (top-level) one. */
function pickGraph(p, pane, kind) {
  const have = p.graphs.filter(g => g[kind])
  if (!have.length) { pane.append(h('p', { class: 'muted', text: 'Not generated yet. Run /graphify in the project to make one.' })); return null }
  const g = have.find(x => x.dir === state.graphDir) || have[0]
  if (have.length > 1) {
    pane.append(h('div', { class: 'toolbar' }, select('graph folder', have.map(x => x.dir), g.dir, v => { state.graphDir = v || null; renderDetail() })))
  } else if (g.dir !== 'graphify-out') {
    pane.append(h('p', { class: 'muted small', text: g.dir }))
  }
  return g
}

function graphPane(p, pane) {
  const g = pickGraph(p, pane, 'html')
  if (g) pane.append(frame(fileUrl(p.id, g.html), 'graph'))
}

async function reportPane(p, pane) {
  const g = pickGraph(p, pane, 'report')
  if (!g) return
  const pre = h('pre', { text: 'Loading...' })
  pane.append(pre)
  try {
    const res = await fetch(fileUrl(p.id, g.report))
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
    pre.textContent = await res.text()
  } catch (e) {
    pre.textContent = `Could not load the report: ${errText(e)}`
  }
}

async function lessonsPane(p, pane) {
  let rows
  try { rows = await api(`/api/projects/${encodeURIComponent(p.id)}/lessons`) } catch (e) {
    pane.append(h('p', { class: 'bad', text: errText(e) }))
    return
  }
  if (!rows.length) { pane.append(h('p', { class: 'muted', text: 'No lessons recorded in this project.' })); return }
  const list = h('div')
  const paint = q => {
    const needle = q.toLowerCase()
    const shown = rows.filter(r => !needle || r.text.toLowerCase().includes(needle) || r.skill.toLowerCase().includes(needle) || r.tags.some(t => t.toLowerCase().includes(needle)))
    clear(list)
    const bySkill = new Map()
    for (const r of shown) bySkill.set(r.skill, [...(bySkill.get(r.skill) || []), r])
    for (const [skill, items] of bySkill) {
      list.append(h('h3', { style: 'margin-top:14px', text: `${skill} (${items.length})` }))
      for (const r of items) {
        list.append(h('div', { class: 'lesson' },
          h('div', null,
            r.title ? h('span', { class: 'id', text: r.title + ' ' }) : null,
            r.status ? h('span', { class: 'tag', text: r.status }) : null,
            r.portable && r.inLibrary === false ? h('span', { class: 'pill bad', text: 'not in library yet' }) : null,
            ' ', tags(r.tags)),
          h('div', { class: 'body', text: r.text })))
      }
    }
    if (!shown.length) list.append(h('p', { class: 'muted', text: 'No matches.' }))
  }
  pane.append(hint('Lessons kept in this project\'s .claude/skills. "Not in library yet" means /forge:harvest has not promoted it.'),
    h('div', { class: 'toolbar' },
      h('input', { type: 'search', placeholder: 'Filter project lessons', 'aria-label': 'Filter project lessons', oninput: e => paint(e.target.value) })), list)
  paint('')
}

// ---------- lessons tab ----------
const filters = { q: '', status: '', tag: '', stack: '' }

function renderLessons() {
  const root = clear($('tab-lessons'))
  const all = state.lessons
  if (!all) { root.append(h('p', { class: 'muted', text: 'Loading lessons...' })); return }
  if (all.error) { root.append(h('p', { class: 'bad', text: `Could not load lessons: ${all.error}` })); return }
  const allTags = [...new Set(all.flatMap(l => l.tags))].sort()
  const tagOnly = allTags.filter(t => !t.startsWith('stack:'))
  const stacks = allTags.filter(t => t.startsWith('stack:'))
  const list = h('div')
  const count = h('span', { class: 'muted small' })
  const paint = () => {
    const q = filters.q.toLowerCase()
    const shown = all.filter(l =>
      (!filters.status || l.status === filters.status) &&
      (!filters.tag || l.tags.includes(filters.tag)) &&
      (!filters.stack || l.tags.includes(filters.stack)) &&
      (!q || l.id.toLowerCase().includes(q) || l.body.toLowerCase().includes(q) || l.tags.some(t => t.toLowerCase().includes(q))))
    count.textContent = `${shown.length} of ${all.length}`
    clear(list).append(...shown.map(lessonCard))
    if (!shown.length) list.append(h('p', { class: 'muted', text: 'No lessons match. Clear a filter to see more.' }))
  }
  const top = state.overview ? state.overview.stats.byTag.slice(0, 12) : []
  const card = h('div', { class: 'card' },
    h('h2', { text: 'Lesson library' }),
    hint('Search by text, or narrow by status, tag or stack. Click a top tag to filter by it.'),
    top.length ? h('div', { class: 'toolbar' }, top.map(([t, n]) => h('button', {
      class: 'tag', type: 'button', style: 'cursor:pointer;background:none', 'aria-pressed': String(filters.tag === t || filters.stack === t),
      text: `${t} ${n}`, onclick: () => {
        if (t.startsWith('stack:')) filters.stack = filters.stack === t ? '' : t
        else filters.tag = filters.tag === t ? '' : t
        renderLessons()
      },
    }))) : null,
    h('div', { class: 'toolbar' },
      h('input', { type: 'search', placeholder: 'Search lessons', 'aria-label': 'Search lessons', value: filters.q, oninput: e => { filters.q = e.target.value; paint() } }),
      select('any status', ['observed', 'confirmed', 'retired'], filters.status, v => { filters.status = v; paint() }),
      select('any tag', tagOnly, filters.tag, v => { filters.tag = v; renderLessons() }),
      select('any stack', stacks, filters.stack, v => { filters.stack = v; renderLessons() }),
      count),
    list)
  root.append(card)
  paint()
}

function lessonCard(l) {
  return h('div', { class: 'lesson' },
    h('div', null, h('span', { class: 'id', text: l.id + ' ' }), h('span', { class: 'tag', text: l.status }), tags(l.tags)),
    h('div', { class: 'body', text: l.body.trim() }),
    l.evidence && l.evidence.length
      ? h('div', { class: 'muted small', text: 'Evidence: ' + l.evidence.map(e => `${e.project} ${e.ref} (${e.date})`).join('; ') })
      : null,
    l.status === 'retired' && l.retired_reason ? h('div', { class: 'bad small', text: `Retired: ${l.retired_reason}` }) : null)
}

// ---------- companions tab ----------
function renderCompanions() {
  const root = clear($('tab-companions'))
  const o = state.overview
  if (!o) return
  const rows = o.companions || []
  const card = h('div', { class: 'card', id: 'companions-card' }, h('h2', { text: 'Companion skills' }),
    hint('Plugins Forge works with. "Tested" is the version Forge was checked against. Upgrade brings a companion to that version. A companion from the official marketplace gets the version the marketplace has now. For the other plugins, Upgrade keeps the plugin\'s data folder, but Claude Code deletes the options set for it. Start a new Claude Code session after an upgrade.'))
  if (!rows.length) { card.append(h('p', { class: 'muted', text: 'No companions reported.' })); root.append(card); return }
  const body = h('tbody')
  const busy = runGoing()
  for (const r of rows) {
    const run = upgrades[r.name] || {}
    const action = r.offered
      ? h('button', { class: 'btn', type: 'button', disabled: busy, text: run.running ? (r.action === 'Install' ? 'Installing...' : 'Upgrading...') : r.action,
        onclick: () => upgradeCompanion(r.name) })
      : needsUpdate(r) ? h('code', { text: r.update }) : null
    body.append(h('tr', { 'data-companion': r.name },
      h('td', { text: r.name }),
      h('td', { text: r.tag }),
      // one child: under 700px the cell is a grid of its label and its content
      h('td', null, h('div', null, r.shown || r.installed || (r.state === 'unknown' ? "version can't be confirmed" : '-'),
        r.updatedAt ? h('div', { class: 'muted small', title: new Date(r.updatedAt).toLocaleString(), text: `updated ${ago(r.updatedAt)}` }) : null)),
      h('td', { class: 'latest', text: '...' }),
      h('td', null, h('span', { class: `pill ${stateClass(r.state)}`, text: stateWord(r) })),
      h('td', null, action)))
    if (run.running) body.append(progressRow(r.name, run, 6))
    else if (run.message || run.error) {
      body.append(h('tr', { 'data-result': r.name }, h('td', { colspan: '6' },
        run.error
          ? h('p', { class: 'bad small', tabindex: '-1', text: r.update ? `${run.action} failed. Run the command yourself: ${r.update}` : `${run.action} failed.` })
          : h('p', { class: `${run.level === 'done' ? 'good ' : ''}small`, tabindex: '-1', text: run.message }),
        run.error || run.output ? outputBox(r.name, run.error || run.output) : null)))
    }
  }
  card.append(tableWrap(h('table', null,
    h('thead', null, h('tr', null, ['Companion', 'Tested', 'Installed', 'Latest', 'State', 'Action'].map(t => h('th', { scope: 'col', text: t })))),
    body)))
  root.append(card)
  root.append(optionalCard(o))
  // a new live box starts at its top: put it back where it was
  for (const runs of [upgrades, installs]) for (const [name, run] of Object.entries(runs)) if (run.running) paintProgress(name, run)
  loadLatest()
}

// The output scrolls when it is long, so the keyboard must reach it.
const outputBox = (name, text) => h('pre', { tabindex: '0', role: 'group', 'aria-label': `Output for ${name}`, text })

// The upgrade result survives re-renders, so a refresh does not hide what happened.
const upgrades = {} // name → { action, running, live, startedAt, level, message, output, error }

// Upgrade and Install share one lock on the server, so one run disables every button here.
const runGoing = () => [...Object.values(upgrades), ...Object.values(installs)].some(run => run.running)
const RUN_GOING = 'Another install or upgrade is running. Try again when it ends.'
// The server's 409 for a busy lock; its other 409 ('not-offered') carries its own words.
const lockHeld = e => e.status === 409 && !(e.data && e.data.code === 'not-offered')

// ---------- a run in progress ----------
const doing = action => (action === 'Install' ? 'Installing' : 'Upgrading')
const elapsed = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const progressTitle = (name, run) => `${doing(run.action)} ${name}... ${elapsed(Date.now() - run.startedAt)}`

/** The live row under a run's own row: elapsed time, and the output so far. paintProgress keeps it current. */
function progressRow(name, run, cols) {
  const box = outputBox(name, run.live || 'Starting...')
  // null = follow the newest output; else where the reader scrolled up to. Kept on the run, so a re-render keeps it.
  box.addEventListener('scroll', () => {
    run.scroll = box.scrollHeight - box.scrollTop - box.clientHeight < 24 ? null : box.scrollTop
  })
  return h('tr', { 'data-progress': name }, h('td', { colspan: String(cols) },
    h('p', { class: 'small', text: progressTitle(name, run) }), box))
}

/** Updates the live row in place: a full re-render would lose the scroll position and the focus. */
function paintProgress(name, run) {
  const row = document.querySelector(`tr[data-progress="${CSS.escape(name)}"]`)
  if (!row) return // another tab is open
  row.querySelector('p').textContent = progressTitle(name, run)
  const box = row.querySelector('pre')
  const text = run.live || 'Starting...'
  if (box.textContent !== text) box.textContent = text
  box.scrollTop = run.scroll ?? box.scrollHeight
}

const POLL_MS = 1000
/** The run the server holds, or null. A server that does not answer counts as a failure, so the poll goes on. */
const readProgress = async () => (await api('/api/install-progress', { timeoutMs: 5000 })).run
const wait = ms => new Promise(r => setTimeout(r, ms))

/** Copies the server's view of a run into the page's. */
function takeProgress(name, run, p) {
  run.live = p.output
  run.startedAt = Date.now() - p.elapsedMs
  paintProgress(name, run)
}

/** Shows the output of a run this page started, until its own request answers. */
async function followRun(kind, name, run) {
  while (run.running) {
    try {
      const p = await readProgress()
      if (!run.running) return
      // the server can still hold the run before this one
      if (p && !p.finished && p.kind === kind && p.name === name) takeProgress(name, run, p)
      else paintProgress(name, run)
    } catch { if (run.running) paintProgress(name, run) } // the run's own request reports a lost server
    await wait(POLL_MS)
  }
}

/** After a page load: shows a run that an earlier page started, and its result. */
async function resumeRun() {
  let p
  try { p = await readProgress() } catch { return }
  if (!p || p.finished || runGoing()) return
  const { id, kind, name, action } = p
  const runs = kind === 'companion' ? upgrades : installs
  const run = runs[name] = { action, running: true }
  takeProgress(name, run, p)
  if (currentTab === 'companions') renderCompanions()
  for (let failed = 0; ;) {
    await wait(POLL_MS)
    try { p = await readProgress(); failed = 0 } catch {
      if (++failed < 5) { paintProgress(name, run); continue }
      p = null
    }
    if (!p || p.id !== id) { runs[name] = { action, level: 'warn', message: 'The page lost sight of this run. Press Refresh to see where it ended.' }; break }
    if (p.finished) { runs[name] = { action, level: p.level, message: p.message, output: p.output, error: p.error }; break }
    takeProgress(name, run, p)
  }
  await showResult(kind, name, runs[name])
}

/** A run ended: reads the rows again, announces the result and draws it. */
async function showResult(kind, name, run) {
  await loadOverview()
  $('companion-status').textContent = `${name}: ${run.error ? `${run.action} failed.` : run.message}`
  if (currentTab === 'companions') {
    renderCompanions()
    focusAfterRun(kind, name)
  } else if (currentTab === 'floor') renderFloor()
}

async function upgradeCompanion(name) {
  if (runGoing()) return
  // the word on the button that was pressed: the row can say another one after the run
  const row = ((state.overview && state.overview.companions) || []).find(r => r.name === name)
  const action = (row && row.action) || 'Upgrade'
  const run = upgrades[name] = { action, running: true, startedAt: Date.now() }
  // the region is outside the card, so it stays in the page across re-renders
  $('companion-status').textContent = ''
  renderCompanions()
  followRun('companion', name, run)
  try {
    const r = await api('/api/companions/upgrade', { method: 'POST', body: { name } })
    upgrades[name] = { action, level: r.level, message: r.message, output: r.output || '' }
  } catch (e) {
    upgrades[name] = lockHeld(e) ? { action, level: 'warn', message: RUN_GOING }
      : e.status === 409 ? { action, level: 'warn', message: errText(e) }
      : { action, error: errText(e) }
  }
  run.running = false
  await showResult('companion', name, upgrades[name])
}

// The re-render replaced the pressed button: focus its successor, or else the result. Focus the user moved elsewhere stays.
function focusAfterRun(kind, name) {
  if (document.activeElement && document.activeElement !== document.body) return
  const n = CSS.escape(name)
  const target = document.querySelector(`#tab-companions tr[data-${kind}="${n}"] button:not(:disabled)`)
    || document.querySelector(`tr[data-result="${n}"] p`)
  if (target) target.focus()
}

// Optional plugins: help in a Forge session, not needed by Forge, not part of the evals.
// The install result survives re-renders, so a refresh does not hide what happened.
const installs = {} // name → the same as in upgrades

function optionalCard(o) {
  const rows = o.optional || []
  const card = h('div', { class: 'card', id: 'optional-plugins' }, h('h2', { text: 'Optional plugins' }),
    hint('Not needed by Forge, and not used in its evals. They help in long sessions. Each one changes every Claude Code session on this machine, not only Forge projects. Install and Upgrade bring the release Forge pins. Upgrade keeps the plugin\'s data folder, but Claude Code deletes the options set for it.'))
  if (!rows.length) { card.append(h('p', { class: 'muted', text: 'No optional plugins listed.' })); return card }
  const body = h('tbody')
  for (const r of rows) {
    const run = installs[r.name] || {}
    const behind = r.state === 'behind'
    const word = behind ? 'Upgrade' : 'Install'
    const action = r.state === 'installed' ? null
      : o.installAvailable
        ? h('button', { class: 'btn', type: 'button', disabled: runGoing(), text: run.running ? (run.action === 'Upgrade' ? 'Upgrading...' : 'Installing...') : word,
          onclick: () => installOptional(r.name, word) })
        : h('code', { text: r.command })
    body.append(h('tr', { 'data-optional': r.name },
      h('td', null, h('a', { href: `https://github.com/${r.repo}`, target: '_blank', rel: 'noopener noreferrer', text: r.name })),
      h('td', null, h('div', { text: r.why }), r.note ? h('div', { class: 'muted small', text: r.note }) : null),
      h('td', null, h('span', { class: `pill ${optionalClass(r.state)}`, text: r.state === 'not installed' ? 'optional' : `${r.state}${r.installed ? ' ' + r.installed : ''}` }),
        behind ? h('div', { class: 'muted small', text: `pinned ${r.pinned}` }) : null),
      h('td', null, action)))
    if (run.running) body.append(progressRow(r.name, run, 4))
    else if (run.message || run.error) {
      body.append(h('tr', { 'data-result': r.name }, h('td', { colspan: '4' },
        run.error
          ? h('p', { class: 'bad small', tabindex: '-1', text: `${run.action} failed. Run the command yourself: ${r.command}` })
          : h('p', { class: `${run.level === 'done' ? 'good ' : ''}small`, tabindex: '-1', text: run.message }),
        run.error || run.output ? outputBox(r.name, run.error || run.output) : null)))
    }
  }
  card.append(tableWrap(h('table', null,
    h('thead', null, h('tr', null, ['Plugin', 'What it does', 'State', 'Action'].map(t => h('th', { scope: 'col', text: t })))),
    body)))
  if (!o.installAvailable && rows.some(r => r.state !== 'installed')) {
    card.append(h('p', { class: 'muted small', text: 'The claude CLI was not found, so the dashboard cannot install. Copy the command into a terminal.' }))
  }
  return card
}

async function installOptional(name, action) {
  if (runGoing()) return
  const run = installs[name] = { action, running: true, startedAt: Date.now() }
  $('companion-status').textContent = ''
  renderCompanions()
  followRun('optional', name, run)
  try {
    const r = await api(action === 'Upgrade' ? '/api/optional/upgrade' : '/api/optional/install', { method: 'POST', body: { name } })
    installs[name] = { action, level: r.level || 'done', message: r.message || 'Installed. Start a new Claude Code session to load it.', output: r.output || '' }
  } catch (e) {
    installs[name] = lockHeld(e) ? { action, level: 'warn', message: RUN_GOING }
      : e.status === 409 ? { action, level: 'warn', message: errText(e) }
      : { action, error: errText(e) }
  }
  run.running = false
  await showResult('optional', name, installs[name])
}

/**
 * Wraps a table for every width: it scrolls sideways when wide, and under 700px
 * the stylesheet stacks each row, so each cell gets its column name as data-label.
 * The ARIA roles keep the table semantics that display: block removes in some browsers.
 */
function tableWrap(table) {
  const heads = [...table.tHead.rows[0].cells].map(c => c.textContent)
  table.setAttribute('role', 'table')
  for (const row of table.querySelectorAll('tr')) {
    row.setAttribute('role', 'row')
    let col = 0
    for (const cell of row.cells) {
      if (cell.tagName === 'TD') { cell.setAttribute('role', 'cell'); if (heads[col]) cell.dataset.label = heads[col] }
      else cell.setAttribute('role', cell.scope === 'rowgroup' ? 'rowheader' : 'columnheader')
      col += cell.colSpan
    }
  }
  for (const g of table.querySelectorAll('thead, tbody')) g.setAttribute('role', 'rowgroup')
  return h('div', { class: 'table-wrap' }, table)
}

// ---------- how Forge works ----------
let explainerPromise = null // fetched once per page load, like loadLatest; a failure allows a retry
let explainerOpen = null // id of the step whose panel is open; null means the first step

const KINDS = [
  ['forge', 'Forge skill', 'Ships with Forge.'],
  ['companion', 'Companion', 'A plugin Forge is tested with, at a pinned tag.'],
  ['external', 'Other skill', 'Used when it is installed. Forge works without it.'],
  ['generated', 'Written for you', 'A concern skill that /forge:build writes into your project.'],
]
const SKILL_GROUPS = ['setup', 'scope', 'architecture', 'design', 'build', 'review', 'harvest', 'library', 'adopt', 'project-stages']
const UPPER = { cwe: 'CWE', ste: 'STE', ui: 'UI', qa: 'QA' }
const termLabel = id => {
  const words = String(id).split('-').map(w => UPPER[w] || w)
  return words.join(' ').replace(/^[a-z]/, c => c.toUpperCase())
}
/** A `when` object as words: "only with UI", "only for a tool or product"; prefix '' gives "with UI". */
function whenText(when, prefix = 'only ') {
  if (!when) return ''
  const parts = []
  if (when.hasUI === true) parts.push('with UI')
  if (when.hasUI === false) parts.push('without UI')
  if (when.sizeClass && when.sizeClass.length) parts.push('for a ' + when.sizeClass.join(' or '))
  return parts.length ? prefix + parts.join(', ') : ''
}

/** A line icon from the sprite in index.html; always placed beside a text label, so hidden from assistive tech. */
function icon(name, cls = '') {
  return s('svg', { class: `icon${cls ? ' ' + cls : ''}`, 'aria-hidden': 'true', focusable: 'false' }, s('use', { href: `#i-${name}` }))
}
const STEP_ICONS = new Set(['scope', 'architecture', 'design', 'build', 'implement', 'review', 'harvest', 'pr', 'adopt'])
const stepIcon = (id, cls) => icon(STEP_ICONS.has(id) ? id : 'stage', cls)

function runChip(r, companions) {
  const comp = r.kind === 'companion' ? companions.find(c => c.name === r.name) : null
  const kind = KINDS.find(k => k[0] === r.kind)
  const name = r.kind === 'forge' ? `forge:${r.name}` : r.name
  return h('span', { class: `chip k-${r.kind}`, title: kind ? kind[1] : r.kind },
    KINDS.some(k => k[0] === r.kind) ? icon(r.kind, 'sm') : null,
    h('span', { class: 'visually-hidden', text: `${kind ? kind[1] : r.kind}: ` }),
    name, comp ? h('span', { class: 'chip-tag', text: comp.tag }) : null)
}

function runsList(runs, companions) {
  return h('ul', { class: 'runs' }, runs.map(r => h('li', null, runChip(r, companions), r.why ? h('span', { class: 'muted', text: r.why }) : null)))
}

/** The runs of one step, grouped by kind; each group names its kind, so no separate colour legend is needed. */
function runsByKind(runs, companions) {
  const order = KINDS.map(k => k[0]).concat([...new Set(runs.map(r => r.kind))].filter(k => !KINDS.some(x => x[0] === k)))
  return h('div', { class: 'runs-groups' }, order.map(k => {
    const rs = runs.filter(r => r.kind === k)
    if (!rs.length) return null
    const kind = KINDS.find(x => x[0] === k)
    return h('div', { class: 'runs-group' },
      h('h4', null, kind ? icon(k, 'sm') : null, kind ? kind[1] : termLabel(k), kind ? h('span', { class: 'muted', text: ` · ${kind[2]}` }) : null),
      runsList(rs, companions))
  }))
}

const conceptLinks = ids => h('p', { class: 'concept-links' },
  ids.map(id => h('a', { href: `#concept-${id}`, class: 'tag', text: termLabel(id) })))
const codeList = paths => h('ul', { class: 'paths' }, paths.map(p => h('li', null, h('code', { text: p }))))

/** Which sheet sections are open; kept while the reader moves between steps. */
const sheetFolds = { do: true, runs: true, io: false, refs: false, concepts: false }

/** The steps as a rail (once per project, then the per-branch loop) with the selected step's sheet beside it. */
function flowCard(x) {
  const stages = x.stages
  const steps = (x.curated && x.curated.steps) || {}
  const after = (x.curated && x.curated.after) || {}

  const railButton = (id, title, sub, opts = {}) => {
    const has = !!(steps[id] || after[id])
    const label = h('span', { class: 'lbl' }, h('b', { text: title }),
      h('small', null, h('code', { text: sub }),
        opts.gate ? h('span', { class: 'flag' }, icon('approve', 'sm'), 'approve') : null,
        opts.cond ? h('span', { class: 'flag' }, icon('optional', 'sm'), opts.cond) : opts.skippable ? h('span', { class: 'flag' }, icon('optional', 'sm'), 'can be skipped') : null))
    const dot = h('span', { class: 'dot', 'aria-hidden': 'true' }, h('span', null, stepIcon(id)))
    if (!has) return h('div', { class: `rail-step plain${opts.skippable ? ' skippable' : ''}` }, dot, label)
    return h('button', {
      type: 'button', class: `step rail-step${opts.skippable ? ' skippable' : ''}`, 'data-step': id,
      'aria-current': 'false', 'aria-controls': 'explainer-panel',
      onclick: () => openStep(id, true),
    }, dot, label)
  }

  const once = h('ol', { class: 'rail', 'aria-label': 'Steps once per project, in order' })
  stages.forEach(st => {
    // the flag names when this step itself is skipped; an edge condition ("build needs design only with UI") stays in the sheet's Depends on
    const whens = st.skip.map(k => whenText(k.when, '')).filter(Boolean)
    const cond = whens.length ? 'skipped ' + whens.join(' or ') : ''
    if (st.id === 'build') once.append(h('li', { class: 'rail-entry' }, h('a', { href: '#skill-adopt', class: 'entry-box' }, icon('adopt', 'sm'), h('code', { text: '/forge:adopt' }), h('span', { class: 'small muted', text: 'Existing code joins here' }))))
    const li = h('li', null, railButton(st.id, termLabel(st.id), st.command, { gate: st.approval, skippable: st.skip.length > 0, cond }))
    if (st.skip.length) li.append(h('span', { class: 'visually-hidden', text: 'Skipped: ' + st.skip.map(k => `${k.reason} (${whenText(k.when, '')})`).join('; ') }))
    once.append(li)
  })

  const loopItems = [
    ['implement', 'Implement', 'one plan task'],
    ['review', 'Review', '/forge:review'],
    ['harvest', 'Harvest', '/forge:harvest'],
    ['pr', 'Pull request', 'open the PR'],
  ]
  const loop = h('section', { class: 'loop-box', 'aria-labelledby': 'loop-h' },
    h('div', { class: 'loop-title' }, icon('loop'),
      h('div', null, h('b', { id: 'loop-h', text: 'For each branch of the plan' }), h('small', { text: `These ${loopItems.length} steps repeat for every branch.` })),
      h('span', { class: 'times', text: '× each branch' })),
    h('ol', { class: 'rail', 'aria-label': 'Steps that repeat for each branch, in order' },
      loopItems.map(([id, title, sub]) => h('li', null, railButton(id, title, sub)))),
    h('span', { class: 'loop-back', 'aria-hidden': 'true' }, h('span', { text: 'next branch' })))

  const rail = h('nav', { class: 'rail-col', 'aria-label': 'Project steps', onkeydown: railKeys },
    h('p', { class: 'rail-sec', text: 'Once per project' }),
    once,
    h('p', { class: 'handoff small muted' }, icon('next', 'sm'), 'Build writes the plan. Each plan task becomes a branch.'),
    loop,
    h('p', { class: 'rail-key small muted' }, icon('approve', 'sm'), ' approve: the step ends when you approve its document. ', icon('optional', 'sm'), ' dashed: can be skipped, or needed only sometimes.'))

  return h('div', { class: 'card' },
    h('h2', { text: 'How Forge works' }),
    hint('A project runs these steps in order. Each step reads the documents the earlier steps wrote. Select a step to see what runs in it.'),
    h('div', { class: 'explainer-grid' },
      rail,
      h('div', { id: 'explainer-panel', class: 'step-panel', role: 'region', 'aria-live': 'polite' })))
}

/** Up and Down move between the rail's steps; Home and End jump to the first and last. */
function railKeys(e) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const btns = [...e.currentTarget.querySelectorAll('button.step:not(:disabled)')]
  const i = btns.indexOf(document.activeElement)
  if (i < 0) return
  e.preventDefault()
  const j = e.key === 'Home' ? 0 : e.key === 'End' ? btns.length - 1 : Math.min(btns.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))
  btns[j].focus()
}

/** Opens one step's sheet and marks its rail button. */
function openStep(id, focusPanel = false) {
  const x = state.explainer
  if (!x) return
  explainerOpen = id
  for (const b of document.querySelectorAll('#tab-help button.step')) b.setAttribute('aria-current', String(b.dataset.step === id))
  const panel = $('explainer-panel')
  if (!panel) return
  const stage = x.stages.find(st => st.id === id)
  const text = (x.curated.steps && x.curated.steps[id]) || (x.curated.after && x.curated.after[id])
  // a Depends-on button lives in the sheet: clearing it would drop keyboard focus to <body>
  const hadFocus = panel.contains(document.activeElement)
  clear(panel)
  if (!text) return
  const title = stage ? termLabel(stage.id) : termLabel(id)
  const cmd = stage ? stage.command : `/forge:${id}`
  panel.setAttribute('aria-label', `${title} step`)

  const fold = (key, iconName, head, count, ...body) => {
    const d = h('details', { class: 'fold', open: sheetFolds[key] },
      h('summary', null, icon('chev', 'sm chev'), icon(iconName, 'sm'), h('span', { class: 'fold-h', text: head }), h('span', { class: 'count', text: count })),
      h('div', { class: 'fold-body' }, body))
    d.addEventListener('toggle', () => { sheetFolds[key] = d.open })
    return d
  }
  const outputs = stage ? stage.outputs : []
  const reads = stage ? stage.requires : []
  const ioCount = outputs.length + reads.length + (stage ? stage.skip.length + stage.gates.length : 0)
  const io = ioCount ? fold('io', 'doc', 'Reads and writes', plural(ioCount, 'item'),
    outputs.length ? [h('h4', { text: 'Produces' }), codeList(outputs)] : null,
    reads.length ? [h('h4', { text: 'Depends on' }), h('ul', { class: 'todo' }, reads.map(r =>
      h('li', null, h('button', { type: 'button', class: 'linklike', text: termLabel(r.stage), onclick: () => openStep(r.stage, true) }), r.when ? ` (${whenText(r.when)})` : '')))] : null,
    stage && stage.skip.length ? [h('h4', { text: 'Skipped when' }), h('ul', { class: 'todo' }, stage.skip.map(k => h('li', null, h('b', { text: whenText(k.when, '') || 'always' }), `: ${k.reason}`)))] : null,
    stage && stage.gates.length ? [h('h4', { text: 'Checks before it runs' }), h('ul', { class: 'todo' }, stage.gates.map(g => h('li', { text: g.prompt + (g.when ? ` (${whenText(g.when)})` : '') })))] : null) : null

  const glance = h('p', { class: 'glance' },
    h('span', null, icon('you', 'sm'), plural(text.expects.length, 'thing') + ' you do'),
    h('span', null, icon('runs', 'sm'), plural(text.runs.length, 'skill') + ' run'),
    outputs.length ? h('span', null, icon('doc', 'sm'), 'Makes ', h('code', { text: outputs[0] }), outputs.length > 1 ? ` +${outputs.length - 1}` : '') : null)

  const heading = h('h2', { text: title, tabindex: '-1' })
  panel.append(h('div', { class: 'card panel sheet' },
    h('div', { class: 'detail-head' }, stepIcon(id, 'lg'), heading, h('code', { text: cmd }),
      stage && stage.approval ? h('span', { class: 'pill gate' }, icon('approve', 'sm'), 'You approve') : null),
    h('p', { class: 'purpose', text: text.purpose }),
    glance,
    fold('do', 'you', 'What you do', plural(text.expects.length, 'step'), h('ol', { class: 'todo' }, text.expects.map(e => h('li', { text: e })))),
    fold('runs', 'runs', 'What runs', plural(text.runs.length, 'skill'), runsByKind(text.runs, x.companions)),
    io,
    text.references.length ? fold('refs', 'book', 'References and frameworks', String(text.references.length), codeList(text.references)) : null,
    text.concepts.length ? fold('concepts', 'concept', 'Concepts', String(text.concepts.length), conceptLinks(text.concepts)) : null))
  if (hadFocus) {
    const stepBtn = document.querySelector(`#tab-help button.step[data-step="${CSS.escape(id)}"]`)
    ;(stepBtn && !stepBtn.disabled ? stepBtn : heading).focus({ preventScroll: true })
  }
  // side by side, the sheet is already in view; stacked (narrow), bring it into view
  if (focusPanel && matchMedia('(max-width: 699px)').matches) panel.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
}

function concernsCard(x) {
  const c = x.curated.concerns || {}
  return h('div', { class: 'card', id: 'help-concerns' },
    h('h2', { text: 'Concern skills' }),
    hint('/forge:build writes these skills into your project. Each one holds the rules for one concern, and reviews each branch that touches it.'),
    h('div', { class: 'concerns' }, Object.entries(c).map(([id, t]) => h('article', { class: 'concern', id: `concern-${id}` },
      h('h3', null, h('span', { class: 'chip k-generated', text: id })),
      h('p', { text: t.purpose }),
      h('h4', { text: 'What it runs' }), runsList(t.runs, x.companions),
      t.references.length ? [h('h4', { text: 'References' }), codeList(t.references)] : null,
      t.concepts.length ? conceptLinks(t.concepts) : null))))
}

/** A circle of numbered nodes, one per loop step, with arrows between them. */
function loopSvg(loop) {
  const n = loop.length, cx = 130, cy = 130, r = 92, nr = 22
  const pt = (i, rad = r) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n
    return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)]
  }
  const svg = s('svg', { class: 'loop', viewBox: '0 0 260 260', role: 'img', 'aria-label': `A loop of ${n} steps: ${loop.map(l => l.id).join(', ')}, then back to ${loop[0] ? loop[0].id : ''}.` },
    s('defs', null, s('marker', { id: 'loop-head', viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
      s('path', { class: 'loop-head', d: 'M0 0 L10 5 L0 10 Z' }))),
    s('circle', { class: 'loop-ring', cx, cy, r }))
  const gap = (nr + 6) / r // radians to leave free around each node
  for (let i = 0; i < n; i++) {
    const a0 = -Math.PI / 2 + (2 * Math.PI * i) / n + gap
    const a1 = -Math.PI / 2 + (2 * Math.PI * (i + 1)) / n - gap
    const [x0, y0] = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)]
    const [x1, y1] = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)]
    svg.append(s('path', { class: 'loop-arc', d: `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`, 'marker-end': 'url(#loop-head)' }))
  }
  loop.forEach((l, i) => {
    const [x, y] = pt(i)
    svg.append(s('g', { class: 'loop-node' },
      s('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: nr }),
      s('text', { x: x.toFixed(1), y: (y - 3).toFixed(1), 'text-anchor': 'middle', class: 'loop-n', text: String(i + 1) }),
      s('text', { x: x.toFixed(1), y: (y + 10).toFixed(1), 'text-anchor': 'middle', class: 'loop-id', text: l.id })))
  })
  svg.append(s('text', { x: cx, y: cy - 4, 'text-anchor': 'middle', class: 'loop-center', text: 'Lesson' }),
    s('text', { x: cx, y: cy + 14, 'text-anchor': 'middle', class: 'loop-center', text: 'library' }))
  return svg
}

/** Backend, folder, repo link (only from the server's url), who set it, last sync. Shared by the explainer and Settings. */
function libraryFacts(lib) {
  const sync = lib.sync || {}
  const syncText = { idle: 'not synced yet', pulling: 'pulling now', done: 'synced', failed: 'last pull failed' }[sync.state] || sync.state || 'unknown'
  const rows = [
    ['Backend', lib.backend === 'git' ? 'Git repo' : lib.backend === 'local' ? 'This machine only' : lib.backend],
    ['Folder', h('code', { text: lib.path || '-' })],
    lib.url ? ['Repo', h('a', { href: lib.url, target: '_blank', rel: 'noopener', text: lib.url.replace(/^https?:\/\//, '') })] : null,
    lib.source ? ['Set by', lib.source === 'machine' ? 'this machine (~/.claude/forge/config.json)' : lib.source === 'default' ? 'Forge default' : lib.source] : null,
    ['Last sync', h('span', { class: sync.state === 'failed' ? 'bad' : null, text: `${syncText}${sync.at ? ', ' + ago(sync.at) : ''}` })],
    sync.error ? ['Error', h('span', { class: 'bad', text: sync.error })] : null,
  ].filter(Boolean)
  return h('dl', { class: 'facts' }, rows.map(([k, v]) => [h('dt', { text: k }), h('dd', null, v)]))
}

function libraryCard(x) {
  const loop = (x.curated.library && x.curated.library.loop) || []
  const lib = x.library || {}
  return h('div', { class: 'card', id: 'explainer-library' },
    h('h2', { text: 'The lessons library' }),
    hint('Every step reads lessons from the library and adds new ones. A rule that one project learned helps the next one.'),
    h('div', { class: 'library' },
      loopSvg(loop),
      h('ol', { class: 'loop-steps' }, loop.map(l => h('li', null, h('b', { text: termLabel(l.id) }), ' ', l.text))),
      h('div', { class: 'lib-card' },
        h('h3', { text: 'Your library' }),
        libraryFacts(lib),
        h('button', { type: 'button', class: 'btn', text: 'Change in Settings', onclick: () => showTab('settings', true) }))))
}

function skillsCard(x) {
  const skills = x.skills || []
  const groups = SKILL_GROUPS.concat([...new Set(skills.map(k => k.step))].filter(g => !SKILL_GROUPS.includes(g)))
  const hasPanel = step => (x.curated.steps && x.curated.steps[step]) || (x.curated.after && x.curated.after[step])
  const stepCell = step => {
    if (hasPanel(step)) return h('button', { type: 'button', class: 'linklike', text: termLabel(step), onclick: () => { openStep(step, true) } })
    if (step === 'library') return h('a', { href: '#explainer-library', text: 'Library' })
    return termLabel(step)
  }
  const table = h('table', null, h('thead', null, h('tr', null, ['Skill', 'What it does', 'Step'].map(t => h('th', { scope: 'col', text: t })))))
  for (const g of groups) {
    const rows = skills.filter(k => k.step === g)
    if (!rows.length) continue
    table.append(h('tbody', null,
      h('tr', { class: 'group' }, h('th', { scope: 'rowgroup', colspan: 3, text: termLabel(g) })),
      rows.map(k => h('tr', { id: `skill-${k.name}` },
        h('td', null, h('code', { text: `/forge:${k.name}` })),
        h('td', { text: k.description }),
        h('td', null, stepCell(k.step))))))
  }
  const comps = x.companions || []
  const compTable = h('table', null,
    h('thead', null, h('tr', null, ['Companion', 'Kind', 'Tested tag', 'Repo'].map(t => h('th', { scope: 'col', text: t })))),
    h('tbody', null, comps.map(c => h('tr', null,
      h('td', null, h('span', { class: 'chip k-companion', text: c.name })),
      h('td', { text: c.kind }),
      h('td', null, h('code', { text: c.tag })),
      h('td', null, h('a', { href: `https://github.com/${c.repo}`, target: '_blank', rel: 'noopener', text: c.repo }))))))
  return h('div', { class: 'card', id: 'help-skills' },
    h('h2', { text: 'All Forge skills' }),
    tableWrap(table),
    h('h2', { class: 'sub-h', text: 'Companion skills' }),
    hint('Forge is tested with these plugins at the tag shown. The Companions tab shows what you have installed.'),
    tableWrap(compTable))
}

/** Fills the parts of the Help tab that come from /api/explainer; the other parts do not wait for it. */
async function renderExplainer() {
  const top = clear($('help-steps')), more = clear($('help-more'))
  if (!explainerPromise) explainerPromise = api('/api/explainer')
  let x
  if (!state.explainer) top.append(h('div', { class: 'card' }, h('p', { class: 'muted live', text: 'Loading...' })))
  try { x = await explainerPromise } catch (e) {
    explainerPromise = null
    if (currentTab !== 'help') return
    clear(top)
    // the server still sends the steps from the blueprint when only the text failed
    const stages = e.data && Array.isArray(e.data.stages) ? e.data.stages : null
    const hasSteps = !!(stages && stages.length)
    if (hasSteps) top.append(flowCard({ stages, curated: null }))
    top.append(h('div', { class: 'card' },
      hasSteps ? null : h('h2', { text: 'How Forge works' }),
      h('p', { class: 'warn', role: 'alert', text: `Could not load the explainer: ${errText(e)}` }),
      h('button', { type: 'button', class: 'btn', text: 'Retry', onclick: () => renderExplainer() })))
    renderHelpJump()
    return
  }
  if (currentTab !== 'help') return
  state.explainer = x
  clear(top)
  clear(more)
  if (x.stages && x.stages.length) top.append(flowCard(x))
  if (!x.curated) {
    top.append(h('div', { class: 'card' }, h('p', { class: 'warn', role: 'alert', text: 'The explainer text is missing. Only the steps are shown.' })))
    renderHelpJump()
    return
  }
  more.append(concernsCard(x), libraryCard(x), skillsCard(x))
  renderWords(x.curated.concepts)
  renderHelpJump()
  const first = x.stages && x.stages[0] ? x.stages[0].id : null
  const open = explainerOpen && top.querySelector(`button.step[data-step="${CSS.escape(explainerOpen)}"]`) ? explainerOpen : first
  if (open) openStep(open)
}

// ---------- settings ----------
/** Mirrors defaultLibraryPath in src/library.ts: one folder per repo, or the shared local one. */
function defaultLibraryFolder(backend, repo) {
  const name = backend === 'git' ? repo.trim().replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).pop() : ''
  return `~/.claude/forge/${name ? `lessons-${name}` : 'lessons'}`
}

/** The machine library: from the explainer (it carries the source), else from the overview. */
async function currentLibrary() {
  if (!explainerPromise) explainerPromise = api('/api/explainer')
  try {
    const x = await explainerPromise
    state.explainer = x
    // the overview's sync is fresher than the explainer's, which is fetched once per page load
    if (x.library) return { ...x.library, sync: (state.overview && state.overview.sync) || x.library.sync }
  } catch { explainerPromise = null }
  const o = state.overview
  return o && o.store ? { ...o.store, source: null, sync: o.sync } : null
}

/** The server may answer C:\a\b for a folder the config spelled C:/a/b. */
const samePath = (a, b) => a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const clock = iso => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Library card: what the machine uses, Sync now, and Change library (machine config only, never .forge.json). */
function settingsLibraryCard() {
  let lib = null
  const facts = h('div', null, h('p', { class: 'muted live', text: 'Loading...' }))
  const status = h('p', { class: 'muted', role: 'status' })
  const syncBtn = h('button', { type: 'button', class: 'btn', text: 'Sync now' })
  const changeBtn = h('button', { type: 'button', class: 'btn', text: 'Change library…', 'aria-expanded': 'false', 'aria-controls': 'library-form' })

  const radio = (value, label) => h('label', null,
    h('input', { type: 'radio', name: 'lib-backend', value, checked: value === 'git' }), label)
  const repoIn = h('input', { type: 'text', id: 'lib-repo', placeholder: 'owner/name or https://github.com/owner/name', spellcheck: 'false', autocomplete: 'off' })
  const folderIn = h('input', { type: 'text', id: 'lib-folder', spellcheck: 'false', autocomplete: 'off' })
  const repoRow = h('div', { class: 'field' }, h('label', { for: 'lib-repo', text: 'Repo' }), repoIn)
  const fields = h('fieldset', null,
    h('legend', { text: 'Where the lessons live' }),
    h('div', { class: 'radios' }, radio('git', 'Git repo'), radio('local', 'This machine only')),
    repoRow,
    h('div', { class: 'field' }, h('label', { for: 'lib-folder', text: 'Folder' }), folderIn))
  const continueBtn = h('button', { type: 'submit', class: 'btn primary', text: 'Continue' })
  const confirmText = h('p')
  const confirmBtn = h('button', { type: 'button', class: 'btn primary', text: 'Confirm' })
  const cancelBtn = h('button', { type: 'button', class: 'btn', text: 'Cancel' })
  const confirmBox = h('div', { class: 'lib-confirm', hidden: true }, confirmText, h('div', { class: 'toolbar' }, confirmBtn, cancelBtn))
  const form = h('form', { id: 'library-form', class: 'lib-form', hidden: true },
    fields, h('div', { class: 'toolbar' }, continueBtn), confirmBox)

  const card = h('div', { class: 'card', id: 'settings-library' }, h('h2', { text: 'Library' }),
    hint('A project with its own .forge.json keeps its own library.'),
    facts, h('div', { class: 'toolbar' }, syncBtn, changeBtn), form, status)

  const paint = () => {
    clear(facts).append(lib ? libraryFacts(lib) : h('p', { class: 'warn', text: 'Could not read the library. Press Refresh to try again.' }))
  }
  const say = (text, cls = 'muted') => { status.className = cls; status.textContent = text }
  const busy = on => {
    for (const b of card.querySelectorAll('button')) b.disabled = on
    fields.disabled = on || !confirmBox.hidden
  }
  const backend = () => form.querySelector('input[name="lib-backend"]:checked').value
  let folderEdited = false // prefill the folder only until the person types their own
  const prefill = () => {
    repoRow.hidden = backend() !== 'git'
    if (!folderEdited) folderIn.value = defaultLibraryFolder(backend(), repoIn.value)
  }
  const showConfirm = on => {
    confirmBox.hidden = !on
    continueBtn.hidden = on
    fields.disabled = on
  }

  syncBtn.addEventListener('click', async () => {
    busy(true)
    say('Syncing…', 'muted live')
    try {
      const r = await api('/api/library/sync', { method: 'POST' })
      if (lib) { lib.sync = { state: r.state, at: r.at, error: r.error }; paint() }
      if (r.state === 'failed') say(`Sync failed: ${r.error || 'unknown error'}`, 'warn')
      else say(`Synced at ${clock(r.at || Date.now())}.${r.pushed ? ' Your new lessons were pushed.' : ''}`)
      loadOverview() // the header store line shows the same status
    } catch (e) {
      say(errText(e), 'warn')
    } finally {
      busy(false)
    }
  })

  changeBtn.addEventListener('click', () => {
    const open = form.hidden
    form.hidden = !open
    changeBtn.setAttribute('aria-expanded', String(open))
    if (open) { showConfirm(false); prefill(); (backend() === 'git' ? repoIn : folderIn).focus() }
  })
  for (const r of form.querySelectorAll('input[name="lib-backend"]')) r.addEventListener('change', prefill)
  repoIn.addEventListener('input', prefill)
  folderIn.addEventListener('input', () => { folderEdited = folderIn.value.trim() !== '' })

  form.addEventListener('submit', e => {
    e.preventDefault()
    const repo = repoIn.value.trim(), folder = folderIn.value.trim()
    if (backend() === 'git' && !repo) { say('Give the repo as owner/name or its address.', 'warn'); repoIn.focus(); return }
    if (!folder) { say('Give a folder for the library.', 'warn'); folderIn.focus(); return }
    say('')
    confirmText.textContent = backend() === 'git'
      ? `Clone ${repo} into ${folder} and use it for all projects without a .forge.json. The old config is kept as config.json.bak.`
      : `Use ${folder} as the library for all projects without a .forge.json. The old config is kept as config.json.bak.`
    showConfirm(true)
    confirmBtn.focus()
  })
  cancelBtn.addEventListener('click', () => { showConfirm(false); continueBtn.focus() })

  confirmBtn.addEventListener('click', async () => {
    const git = backend() === 'git'
    const body = git ? { backend: 'git', repo: repoIn.value.trim(), path: folderIn.value.trim() } : { backend: 'local', path: folderIn.value.trim() }
    const oldPath = lib && lib.path
    busy(true)
    say(git ? 'Cloning…' : 'Switching…', 'muted live')
    try {
      const r = await api('/api/library/switch', { method: 'POST', body })
      // everything cached came from the old library
      explainerPromise = null
      state.explainer = null
      state.lessons = null
      form.hidden = true
      changeBtn.setAttribute('aria-expanded', 'false')
      showConfirm(false)
      repoIn.value = ''
      folderEdited = false
      lib = { ...r.library, sync: null }
      paint()
      say(`Now using ${r.library.path}.${oldPath && !samePath(oldPath, r.library.path) ? ` The old library stays at ${oldPath}.` : ''}`)
      await loadAll() // overview (header), projects, lessons; repaints the floor and the current tab
      if (currentTab === 'help') renderExplainer()
      lib = (await currentLibrary()) || lib
      paint()
    } catch (e) {
      showConfirm(false)
      say(errText(e), 'warn')
    } finally {
      busy(false)
    }
  })

  // the overview reloads while a pull runs (after a switch, too): keep Last sync current
  repaintSettingsLibrary = () => {
    if (!lib || !state.overview || !state.overview.sync) return
    lib = { ...lib, sync: state.overview.sync }
    paint()
  }
  currentLibrary().then(l => { lib = l; paint() })
  return card
}

/** Project folders: saved to ~/.claude/forge/config.json, the same list `forge projects roots` edits. */
async function renderSettings() {
  const root = clear($('tab-settings'))
  const card = h('div', { class: 'card' }, h('h2', { text: 'Project folders' }),
    hint('Forge looks up to 3 folder levels inside each of these for projects. Same list as forge projects roots.'))
  const list = h('ul', { class: 'roots' })
  const status = h('p', { class: 'muted', role: 'status' })
  const input = h('input', { type: 'text', placeholder: 'C:/dev-Projects or ~/code', 'aria-label': 'Folder to add', spellcheck: 'false' })
  const addBtn = h('button', { class: 'btn primary', type: 'submit', text: 'Add folder' })
  const form = h('form', { class: 'toolbar' }, input, addBtn)
  card.append(list, form, status)
  root.append(settingsLibraryCard(), card)

  const paint = roots => {
    clear(list)
    if (!roots.length) list.append(h('li', { class: 'muted', text: 'No folders yet. Only projects that ran /forge:scope are shown.' }))
    for (const dir of roots) {
      const rm = h('button', { class: 'btn', type: 'button', text: 'Remove', 'aria-label': `Remove ${dir}`, onclick: () => change('remove', dir) })
      list.append(h('li', null, h('code', { text: dir }), rm))
    }
  }
  const change = async (action, dir) => {
    for (const b of card.querySelectorAll('button')) b.disabled = true
    status.className = 'muted'
    status.textContent = action === 'add' ? 'Adding and looking for projects...' : 'Removing...'
    try {
      const r = await api('/api/settings/roots', { method: 'POST', body: { action, dir } })
      paint(r.projectRoots)
      if (action === 'add') input.value = ''
      status.textContent = action === 'add' ? `Added ${dir}.` : `Removed ${dir}.`
      await loadProjects()
      renderFloor()
    } catch (e) {
      status.className = 'warn'
      status.textContent = errText(e)
    } finally {
      for (const b of card.querySelectorAll('button')) b.disabled = false
    }
  }
  form.addEventListener('submit', e => {
    e.preventDefault()
    if (input.value.trim()) change('add', input.value.trim())
  })

  try { paint((await api('/api/settings')).projectRoots) } catch (e) { status.className = 'warn'; status.textContent = errText(e) }
}

let latestPromise = null // looked up once per page load; re-renders reuse it

async function loadLatest() {
  if (!latestPromise) latestPromise = api('/api/companions/latest')
  let rows
  try { rows = await latestPromise } catch {
    latestPromise = null // allow a retry on the next render
    for (const c of document.querySelectorAll('td.latest')) c.textContent = 'unavailable'
    return
  }
  for (const r of rows) {
    const cell = document.querySelector(`tr[data-companion="${CSS.escape(r.name)}"] td.latest`)
    if (!cell) continue
    cell.textContent = r.latest ? `${r.latest}${r.latestTested === false ? ' (newer than tested)' : ''}` : (r.latestError || 'unknown')
  }
}

// ---------- help tab ----------
function todoItems() {
  const o = state.overview
  const items = []
  if (!o) return items
  const sync = o.sync || {}
  if (sync.state === 'failed') items.push(['Library pull failed. ', 'The page shows the local copy. Press Refresh to try again.'])
  if (o.skipped && o.skipped.length) items.push([`${plural(o.skipped.length, 'lesson file')} could not be read. `, 'Fix them in the library clone: ' + o.skipped.map(x => x.file).join(', ')])
  const n = o.stats.nearDuplicatePairs
  if (n) items.push([`Review ${plural(n, 'near-duplicate pair')}. `, 'Press Optimise. Read each proposal and press Apply only on the ones you agree with.'])
  for (const r of (o.companions || []).filter(isBehind)) {
    const word = r.state === 'missing' ? 'Install' : 'Upgrade'
    items.push(r.offered ? [`${word} ${r.name}. `, `Press ${r.action} on the Companions tab.`] : [`${word} ${r.name}. `, 'Run ', h('code', { text: r.update })])
  }
  for (const r of (o.optional || []).filter(r => r.state === 'behind')) {
    items.push([`Upgrade ${r.name}. `, ...(o.installAvailable ? ['Press Upgrade on the Companions tab.'] : ['Run ', h('code', { text: r.command }), ' This keeps the data folder of the plugin, but deletes the options set for it.'])])
  }
  for (const p of state.projects || []) {
    const e = p.state && p.state.escalation
    if (e) items.push([`${p.name} was sent back from ${e.from} to ${e.owner}. `, `Run the ${e.owner} phase in that project. Open its card on the Floor to read why.`])
  }
  if (state.projects && !state.projects.length) items.push(['Tell Forge where your projects are. ', 'Run ', h('code', { text: 'forge projects roots add <folder>' })])
  return items
}

/** Words the dashboard itself uses. The rest come from the concepts in references/explainer.json: do not repeat one here. */
const GLOSSARY = [
  ['Lesson', 'One short rule learned while building, with evidence of where it came from.'],
  ['Library', 'Lessons shared by all your projects. Kept in git, so every machine sees the same ones.'],
  ['Project lesson', 'A lesson kept inside one project\'s .claude/skills. /forge:harvest promotes it to the library.'],
  ['Optimise', 'Claude reads each near-duplicate group and proposes one merged lesson. Nothing changes until you press Apply.'],
  ['Phase', 'scope → architecture → design → build. Each needs your approval before the next starts. See How Forge works on this page.'],
  ['Companion skill', 'A plugin Forge works with. "behind" means older than the version Forge was tested with, "newer" means later than it, and "missing" means not installed.'],
]

/** The sections of the Help tab, in page order; one that did not load gets no link. */
const HELP_SECTIONS = [
  ['help-todo', 'Do this next'],
  ['help-steps', 'How Forge works'],
  ['help-how', 'How to'],
  ['help-concerns', 'Concern skills'],
  ['explainer-library', 'Lessons library'],
  ['help-skills', 'All skills'],
  ['help-words', 'Words'],
]

function renderHelpJump() {
  clear($('help-jump')).append(...HELP_SECTIONS.filter(([id]) => $(id) && $(id).firstChild)
    .map(([id, text]) => h('a', { href: `#${id}`, class: 'tag', text })))
}

/** The live part of the Help tab: the only part drawn again when dashboard data arrives. */
function renderHelpTodo() {
  const items = todoItems()
  clear($('help-todo')).append(h('div', { class: 'card' }, h('h2', { text: 'Do this next' }), hint('Built from what the dashboard sees right now.'),
    items.length
      ? h('ol', { class: 'todo' }, items.map(([title, ...rest]) => h('li', null, h('b', { text: title }), rest)))
      : h('p', { class: 'muted', text: 'Nothing needs doing right now.' })))
}

function howToCard() {
  const topic = (title, ...body) => h('details', { class: 'fold' },
    h('summary', null, icon('chev', 'sm chev'), h('span', { class: 'fold-h', text: title })),
    h('div', { class: 'fold-body' }, body))
  return h('div', { class: 'card' }, h('h2', { text: 'How to' }),
    hint('Common tasks, step by step. Open the one you need.'),
    topic('Tidy the library', h('ol', { class: 'todo' },
      h('li', { text: 'Press Optimise in the header. The number on it is how many near-duplicate pairs there are.' }),
      h('li', { text: 'Wait while Claude reads each group. It only suggests; it changes nothing.' }),
      h('li', { text: 'Read each proposal: the source lessons side by side, and the merged lesson.' }),
      h('li', { text: 'Press Apply on the ones you agree with. The library is updated and pushed.' }))),
    topic('Use another library',
      h('p', { text: 'Go to Settings → Lesson library.' }),
      h('button', { type: 'button', class: 'btn', text: 'Change library', onclick: () => showTab('settings', true) })),
    topic('Find a missing project',
      h('p', null, 'Add the folder that holds it under Settings → Project folders (or run ',
        h('code', { text: 'forge projects roots add <folder>' }), '), or run ',
        h('code', { text: 'forge projects add' }), ' inside the project. Then press Refresh.')),
    topic('Start, stop, reopen',
      h('p', null, 'Stop in the header ends the dashboard server. The Forge Dashboard icon, or ', h('code', { text: 'forge dashboard' }),
        ', starts it again. Only one dashboard runs at a time.')))
}

/** One list, A to Z: the page's own words, plus the explainer's concepts once they load. */
function renderWords(concepts = {}) {
  const words = GLOSSARY.map(([label, text]) => ({ label, text }))
    .concat(Object.entries(concepts).map(([id, text]) => ({ id: `concept-${id}`, label: termLabel(id), text })))
    .sort((a, b) => a.label.localeCompare(b.label))
  clear($('help-words')).append(h('div', { class: 'card' }, h('h2', { text: 'Words' }),
    hint('What the words in Forge and on this dashboard mean, A to Z.'),
    h('dl', { class: 'gloss concepts' }, words.map(w => [h('dt', { id: w.id, text: w.label }), h('dd', { text: w.text })]))))
}

function renderHelp() {
  renderHelpTodo()
  if (!$('help-how').firstChild) $('help-how').append(howToCard()) // static: drawn once, so its folds stay as the reader left them
  if (!$('help-words').firstChild) renderWords()
  renderHelpJump()
  renderExplainer()
}

// ---------- optimise ----------
let optimiseTimer = null
let optimiseActive = false // a run is starting or going; the button stays off until it ends
let optimiseRun = null // the run the panel shows; a poll for any other run stops

function updateOptimiseButton() {
  const btn = $('optimise-btn')
  const o = state.overview
  const available = !!(o && o.optimiseAvailable)
  btn.disabled = optimiseActive || !available
  btn.title = !o ? '' : !available ? 'Unavailable: claude is not on PATH.' : optimiseActive ? 'A run is going.' : 'Ask Claude to propose merges for near-duplicate lessons. Nothing changes until you press Apply.'
}

function setOptimiseActive(on) {
  optimiseActive = on
  updateOptimiseButton()
}

$('optimise-btn').addEventListener('click', startOptimise)

async function startOptimise() {
  if (optimiseActive) return
  showTab('floor')
  setOptimiseActive(true)
  const box = $('optimise')
  let runId
  try {
    runId = (await api('/api/optimise', { method: 'POST' })).runId
  } catch (e) {
    // Keep whatever the panel showed; just say why this start failed.
    box.prepend(h('p', { class: 'bad', text: `Could not start Optimise: ${errText(e)}` }))
    setOptimiseActive(false)
    return
  }
  clearTimeout(optimiseTimer)
  optimiseRun = runId
  const status = h('p', { class: 'live', text: 'Starting...' })
  const results = h('div')
  const close = h('button', { class: 'btn', type: 'button', text: 'Close', style: 'margin-left:auto', hidden: true, onclick: () => clear(box) })
  const panel = h('div', { class: 'card panel' },
    h('div', { class: 'detail-head' }, h('h2', { text: 'Optimise lessons' }), close),
    hint('Claude proposes merges. Nothing changes until you press Apply on a proposal.'),
    status, results)
  clear(box).append(panel)
  const poll = async () => {
    if (optimiseRun !== runId) return
    let run
    try { run = await api(`/api/optimise/${encodeURIComponent(runId)}`) } catch (e) {
      if (optimiseRun !== runId) return
      status.className = 'bad'
      status.textContent = errText(e)
      close.hidden = false
      setOptimiseActive(false)
      return
    }
    if (optimiseRun !== runId) return
    if (!run.finished) {
      status.textContent = `Looking at groups: ${run.done}/${run.total}`
      optimiseTimer = setTimeout(poll, 1000)
      return
    }
    setOptimiseActive(false)
    close.hidden = false
    status.className = ''
    if (run.error) {
      status.className = 'bad'
      status.textContent = `Optimise failed: ${run.error}`
      return
    }
    status.textContent = run.proposals.length
      ? `${plural(run.proposals.length, 'proposal')}. Nothing changes until you press Apply.`
      : 'No near-duplicate groups to review.'
    clear(results).append(...run.proposals.map(proposalCard))
    // pairs Claude kept apart no longer count: refresh the badge and the checklist
    loadOverview().then(renderFloor)
  }
  poll()
}

function sourceCol(l, extra) {
  return h('div', { class: 'src' + (extra ? ' ' + extra : '') },
    h('div', { class: 'id', text: l.id }), tags(l.tags),
    h('div', { class: 'body', text: l.body.trim() }))
}

function proposalCard(p) {
  const result = h('div')
  const kept = p.verdict !== 'merge'
  const card = h('div', { class: 'proposal' },
    h('div', { style: 'margin-bottom:8px' },
      h('span', { class: `pill ${kept ? 'mut' : 'good'}`, text: kept ? `kept apart: ${p.verdict}` : 'merge' }), ' ',
      h('span', { class: 'muted', text: p.reason })),
    h('div', { class: 'cols' }, p.sources.map(x => sourceCol(x))))
  if (p.merged) {
    card.append(h('h3', { style: 'margin-top:12px', text: 'Merged lesson' }), h('div', { class: 'cols' }, sourceCol(p.merged, 'merged')))
  }
  if (p.error) card.append(h('p', { class: 'bad', text: p.error }))
  for (const w of p.warnings || []) card.append(h('p', { class: 'warn small', text: w }))
  if (p.droppedTags && p.droppedTags.length) card.append(h('p', { class: 'muted small', text: 'Dropped tags: ' + p.droppedTags.join(', ') }))
  if (p.verdict === 'merge' && p.merged) {
    const btn = h('button', { class: 'btn primary', type: 'button', text: 'Apply', onclick: async () => {
      btn.disabled = true
      try {
        const r = await api('/api/apply', { method: 'POST', body: { proposalId: p.id } })
        const removed = r.removed || []
        const dropped = r.droppedTags || []
        const what = `${r.lesson.id}${removed.length ? ` (removed ${removed.join(', ')})` : ''}`
        clear(result)
        if (r.pushError) {
          result.append(h('p', { class: 'warn', text: `Merged locally, push failed: ${r.pushError}. Push the lesson library clone by hand. Kept ${what}.` }))
        } else {
          const where = r.pushed === true ? 'merged and pushed' : 'merged (no remote, nothing to push)'
          result.append(h('p', { class: 'good', text: `Applied: ${what}, ${where}.` }))
        }
        result.append(h('p', { class: 'muted small', text: dropped.length ? `Dropped tags: ${dropped.join(', ')}` : 'No tags dropped.' }))
        state.lessons = null
        loadAll()
      } catch (e) {
        btn.disabled = false
        clear(result).append(h('p', { class: 'bad', text: errText(e) }))
      }
    } })
    card.append(h('div', { class: 'row-actions' }, btn))
  }
  card.append(result)
  return card
}

// ---------- start ----------
if (!TOKEN) {
  showBanner('No session token in the address. Open the URL printed by forge dashboard, or click the Forge Dashboard icon.')
} else {
  loadAll()
  resumeRun()
}
