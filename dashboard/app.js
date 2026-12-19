'use strict'
// Forge dashboard page. All server-provided text goes in through textContent.
// Project HTML only ever loads in a sandboxed iframe (allow-scripts, never allow-same-origin).

const TOKEN = new URLSearchParams(location.search).get('t') || ''

/** Builds an element; children may be nodes or strings (strings become text nodes). */
function h(tag, props, ...kids) {
  const e = document.createElement(tag)
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue
      if (k === 'class') e.className = v
      else if (k === 'text') e.textContent = v
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
      else e.setAttribute(k, v === true ? '' : v)
    }
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue
    e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)))
  }
  return e
}
const clear = el => { el.replaceChildren(); return el }
const $ = id => document.getElementById(id)

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'x-forge-token': TOKEN, ...(opts.body ? { 'content-type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  })
  let data = null
  try { data = await res.json() } catch { /* not JSON */ }
  if (!res.ok) throw new Error((data && data.error) || `${res.status} ${res.statusText}`)
  return data
}

const errText = e => (e instanceof Error ? e.message : String(e))
const tags = list => h('span', null, (list || []).map(t => h('span', { class: 'tag', text: t })))
const fileUrl = (projectId, rel) =>
  `/files/${encodeURIComponent(TOKEN)}/${projectId}/${rel.split('/').map(encodeURIComponent).join('/')}`

const state = { overview: null, lessons: null, projects: null, selected: null, sub: 'diagrams', diagram: null, graphDir: null, showPlain: true }

// ---------- tabs ----------
const TABS = ['overview', 'lessons', 'projects']
function showTab(name) {
  for (const t of TABS) {
    $(`tab-${t}`).hidden = t !== name
    document.querySelector(`[data-tab="${t}"]`).setAttribute('aria-selected', String(t === name))
  }
  if (name === 'lessons') loadLessons()
  if (name === 'projects') loadProjects()
}
for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab))

// ---------- stop ----------
$('stop').addEventListener('click', async () => {
  try { await api('/api/stop', { method: 'POST' }) } catch (e) { alert(errText(e)); return }
  $('stop').disabled = true
  for (const b of document.querySelectorAll('#tabs button')) b.disabled = true
  document.querySelector('main').replaceChildren(h('p', { text: 'The dashboard has stopped. Click the Forge Dashboard icon to start it again.' }))
})

// ---------- overview ----------
let syncTimer = null

async function loadOverview() {
  const root = $('overview-body')
  let o
  try {
    o = await api('/api/overview')
  } catch (e) {
    clear(root).append(h('p', { class: 'bad', text: `Could not load the overview: ${errText(e)}` }))
    return
  }
  state.overview = o
  state.lessons = null // library may have changed
  renderHeader(o)
  renderOverview(o)
  clearTimeout(syncTimer)
  if (o.sync && o.sync.state === 'pulling') syncTimer = setTimeout(loadOverview, 1500)
}

function renderHeader(o) {
  const s = o.store
  $('store').textContent = `store: ${s.backend}${s.remote ? ' - ' + s.remote : ''} (${s.path})`
  const banner = $('banner')
  const sync = o.sync || {}
  if (sync.state === 'failed') {
    banner.hidden = false
    banner.textContent = `Library pull failed, showing the local copy: ${sync.error || 'unknown error'}`
  } else {
    banner.hidden = true
  }
}

function tile(value, label) {
  return h('div', { class: 'tile' }, h('b', { text: String(value) }), h('span', { text: label }))
}

function renderOverview(o) {
  const root = clear($('overview-body'))
  const st = o.stats
  const sync = o.sync || {}
  const syncLabel = { idle: 'not synced yet', pulling: 'pulling...', done: 'synced', failed: 'pull failed' }[sync.state] || sync.state
  const refresh = h('button', { class: 'action', text: 'Refresh', onclick: async ev => {
    ev.target.disabled = true
    try { await api('/api/refresh', { method: 'POST' }) } catch (e) { alert(errText(e)) }
    loadOverview()
  } })
  root.append(h('div', { class: 'toolbar' },
    h('span', { class: 'muted', text: `Sync: ${syncLabel}${sync.at ? ' at ' + sync.at : ''}` }),
    refresh))

  if (o.skipped && o.skipped.length) {
    root.append(h('p', { class: 'warn' },
      `${o.skipped.length} lesson file${o.skipped.length === 1 ? '' : 's'} skipped: `,
      o.skipped.map(s => `${s.file} (${s.error})`).join('; ')))
  }

  root.append(h('div', { class: 'tiles' },
    tile(st.total, 'lessons'),
    tile(st.byStatus.confirmed, 'confirmed'),
    tile(st.byStatus.observed, 'observed'),
    tile(st.byStatus.retired, 'retired'),
    tile(st.nearDuplicatePairs, 'near-duplicate pairs'),
    tile(o.projectLessonTotal, 'project lessons')))

  const opt = h('button', { id: 'optimise-btn', class: 'action primary', text: 'Optimise lessons', disabled: !o.optimiseAvailable || optimiseActive, onclick: startOptimise })
  root.append(h('div', { class: 'toolbar' }, opt,
    o.optimiseAvailable ? null : h('span', { class: 'muted', text: 'Unavailable: claude is not on PATH.' })))

  root.append(h('h2', { text: 'Top tags' }),
    h('div', null, st.byTag.slice(0, 15).map(([t, n]) => h('span', { class: 'tag', text: `${t} ${n}` }))))
  if (st.byStack.length) {
    root.append(h('h2', { text: 'Stacks' }),
      h('div', null, st.byStack.map(([t, n]) => h('span', { class: 'tag', text: `${t} ${n}` }))))
  }
  if (st.nearDuplicateTags && st.nearDuplicateTags.length) {
    root.append(h('p', { class: 'muted', text: 'Similar tags: ' + st.nearDuplicateTags.map(p => p.join(' / ')).join(', ') }))
  }
  if (st.newest && st.newest.length) {
    root.append(h('h2', { text: 'Newest lessons' }),
      h('ul', { class: 'newest' }, st.newest.map(n =>
        h('li', null, h('span', { class: 'id', text: n.id }), ' ', h('span', { class: 'muted', text: n.date })))))
  }

  root.append(h('h2', { text: 'Companions' }), companionsTable(o.companions || []))
  loadLatest()
}

// Red only when something needs doing; "newer than tested" and the like are neutral.
const stateClass = s => (s === 'current' ? 'good' : s === 'BEHIND' || s === 'not installed' ? 'bad' : 'muted')

function companionsTable(rows) {
  if (!rows.length) return h('p', { class: 'muted', text: 'No companions reported.' })
  const body = h('tbody')
  for (const r of rows) {
    const needs = r.update && r.state !== 'current'
    body.append(h('tr', { 'data-companion': r.name },
      h('td', { text: r.name }),
      h('td', { text: r.tag }),
      h('td', { text: r.installed || '-' }),
      h('td', { class: 'latest', text: '...' }),
      h('td', { class: stateClass(r.state), text: r.state }),
      h('td', null, needs ? h('code', { text: r.update }) : null)))
  }
  return h('table', null,
    h('thead', null, h('tr', null, ['Companion', 'Tested', 'Installed', 'Latest', 'State', 'Update'].map(t => h('th', { text: t })))),
    body)
}

let latestPromise = null // looked up once per page load; re-renders reuse it

async function loadLatest() {
  if (!latestPromise) latestPromise = api('/api/companions/latest')
  let rows
  try { rows = await latestPromise } catch (e) {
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

// ---------- lessons ----------
const filters = { q: '', status: '', tag: '', stack: '' }

async function loadLessons() {
  const root = $('tab-lessons')
  if (!state.lessons) {
    try { state.lessons = await api('/api/lessons') } catch (e) {
      clear(root).append(h('p', { class: 'bad', text: `Could not load lessons: ${errText(e)}` }))
      return
    }
  }
  renderLessons()
}

function select(label, options, value, onchange) {
  const s = h('select', { 'aria-label': label, onchange: e => onchange(e.target.value) },
    h('option', { value: '', text: label }),
    options.map(o => h('option', { value: o, text: o })))
  s.value = value
  return s
}

function renderLessons() {
  const root = clear($('tab-lessons'))
  const all = state.lessons
  const allTags = [...new Set(all.flatMap(l => l.tags))].sort()
  const tagOnly = allTags.filter(t => !t.startsWith('stack:'))
  const stacks = allTags.filter(t => t.startsWith('stack:'))
  const list = h('div')
  const count = h('span', { class: 'muted' })
  const paint = () => {
    const q = filters.q.toLowerCase()
    const shown = all.filter(l =>
      (!filters.status || l.status === filters.status) &&
      (!filters.tag || l.tags.includes(filters.tag)) &&
      (!filters.stack || l.tags.includes(filters.stack)) &&
      (!q || l.id.toLowerCase().includes(q) || l.body.toLowerCase().includes(q) || l.tags.some(t => t.toLowerCase().includes(q))))
    count.textContent = `${shown.length} of ${all.length}`
    clear(list).append(...shown.map(lessonCard))
  }
  root.append(h('div', { class: 'toolbar' },
    h('input', { type: 'search', placeholder: 'Search lessons', 'aria-label': 'Search lessons', value: filters.q, oninput: e => { filters.q = e.target.value; paint() } }),
    select('any status', ['observed', 'confirmed', 'retired'], filters.status, v => { filters.status = v; paint() }),
    select('any tag', tagOnly, filters.tag, v => { filters.tag = v; paint() }),
    select('any stack', stacks, filters.stack, v => { filters.stack = v; paint() }),
    count), list)
  paint()
}

function lessonCard(l) {
  return h('div', { class: 'lesson' },
    h('div', null, h('span', { class: 'id', text: l.id }), ' ', h('span', { class: 'tag', text: l.status }), tags(l.tags)),
    h('div', { class: 'body', text: l.body.trim() }),
    l.evidence && l.evidence.length
      ? h('div', { class: 'muted', text: 'Evidence: ' + l.evidence.map(e => `${e.project} ${e.ref} (${e.date})`).join('; ') })
      : null,
    l.status === 'retired' && l.retired_reason ? h('div', { class: 'bad', text: `Retired: ${l.retired_reason}` }) : null)
}

// ---------- optimise ----------
let optimiseTimer = null
let optimiseActive = false // a run is starting or going; the button stays off until it ends
let optimiseRun = null // the run the panel shows; a poll for any other run stops

function setOptimiseActive(on) {
  optimiseActive = on
  const btn = $('optimise-btn')
  if (btn) btn.disabled = on || !(state.overview && state.overview.optimiseAvailable)
}

async function startOptimise() {
  if (optimiseActive) return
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
  const panel = h('div', { class: 'panel' })
  const status = h('p', { text: 'Starting...' })
  const results = h('div')
  panel.append(h('h2', { text: 'Optimise lessons' }), status, results)
  clear(box).append(panel)
  const poll = async () => {
    if (optimiseRun !== runId) return
    let run
    try { run = await api(`/api/optimise/${encodeURIComponent(runId)}`) } catch (e) {
      if (optimiseRun !== runId) return
      status.className = 'bad'
      status.textContent = errText(e)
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
    if (run.error) {
      status.className = 'bad'
      status.textContent = `Optimise failed: ${run.error}`
      return
    }
    status.textContent = run.proposals.length
      ? `${run.proposals.length} proposal${run.proposals.length === 1 ? '' : 's'}. Nothing changes until you press Apply.`
      : 'No near-duplicate groups to review.'
    clear(results).append(...run.proposals.map(proposalCard))
  }
  poll()
}

function sourceCol(l, extra) {
  return h('div', { class: extra },
    h('div', { class: 'id', text: l.id }), tags(l.tags),
    h('div', { class: 'body', text: l.body.trim() }))
}

function proposalCard(p) {
  const result = h('div')
  const card = h('div', { class: 'proposal' },
    h('div', null, h('b', { text: p.verdict }), ' ', h('span', { class: 'muted', text: p.reason })),
    h('div', { class: 'cols' }, p.sources.map(s => sourceCol(s))))
  if (p.merged) {
    card.append(h('h2', { text: 'Merged' }), h('div', { class: 'cols' }, sourceCol(p.merged, 'merged')))
  }
  if (p.error) card.append(h('p', { class: 'bad', text: p.error }))
  for (const w of p.warnings || []) card.append(h('p', { class: 'warn', text: w }))
  if (p.droppedTags && p.droppedTags.length) card.append(h('p', { class: 'muted', text: 'Dropped tags: ' + p.droppedTags.join(', ') }))
  if (p.verdict === 'merge' && p.merged) {
    const btn = h('button', { class: 'action primary', text: 'Apply', onclick: async () => {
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
        result.append(h('p', { class: 'muted', text: dropped.length ? `Dropped tags: ${dropped.join(', ')}` : 'No tags dropped.' }))
        loadOverview()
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

// ---------- projects ----------
async function loadProjects() {
  const root = $('tab-projects')
  try { state.projects = await api('/api/projects') } catch (e) {
    clear(root).append(h('p', { class: 'bad', text: `Could not load projects: ${errText(e)}` }))
    return
  }
  renderProjects()
}

const approvals = s => (s && s.approvals
  ? Object.entries(s.approvals).filter(([, v]) => v).map(([k, v]) => `${k} ${String(v).slice(0, 10)}`).join(' / ')
  : '')

function renderProjects() {
  const root = clear($('tab-projects'))
  const o = state.overview
  if (o && o.projectsError) root.append(h('p', { class: 'warn', text: `Could not read projects: ${o.projectsError}` }))
  const all = state.projects
  if (!all.length) {
    root.append(h('p', { class: 'muted', text: 'No projects found. Run forge projects roots add <folder> to choose where to look, or forge projects add in a project.' }))
    return
  }
  const plain = all.filter(p => p.status === 'no-forge').length
  if (plain) {
    root.append(h('label', { class: 'muted' },
      h('input', { type: 'checkbox', checked: state.showPlain, onchange: e => { state.showPlain = e.target.checked; renderProjects() } }),
      ` Show git repos without Forge (${plain})`))
  }
  const list = state.showPlain ? all : all.filter(p => p.status !== 'no-forge')
  const body = h('tbody')
  for (const p of list) {
    const s = p.state
    body.append(h('tr', { class: 'pick' + (state.selected === p.id ? ' selected' : ''), onclick: () => selectProject(p.id) },
      h('td', null, h('button', { class: 'linklike', text: p.name, onclick: ev => { ev.stopPropagation(); selectProject(p.id) } })),
      h('td', { text: s ? s.phase : '-' }),
      h('td', { text: s && s.sizeClass ? s.sizeClass : '-' }),
      h('td', { text: s && s.hasUI ? 'UI' : '' }),
      h('td', { text: approvals(s) }),
      h('td', { class: s && s.escalation ? 'bad' : '', text: s && s.escalation ? `${s.escalation.from} -> ${s.escalation.owner}` : '' }),
      h('td', { text: String(p.lessonCount) }),
      statusCell(p)))
  }
  root.append(h('table', null,
    h('thead', null, h('tr', null, ['Project', 'Phase', 'Size', 'UI', 'Approvals', 'Escalation', 'Lessons', 'Status'].map(t => h('th', { text: t })))),
    body))
  root.append(h('div', { id: 'detail' }))
  if (state.selected && list.some(p => p.id === state.selected)) renderDetail()
  else state.selected = null
}

const NO_FORGE = 'Forge is not used in this git repo: it has no docs/forge/state.json and no project lessons. ' +
  'Its graph and diagrams still show here if it has them.'

const NO_STATE = 'Forge is not set up in this project: it has lessons in .claude/skills but no docs/forge/state.json, ' +
  'so its phase and approvals are unknown. Its lessons, graph and diagrams still show here.'

function statusCell(p) {
  if (p.status === 'no-state') {
    return h('td', null, h('span', { class: 'warn', title: NO_STATE, text: 'Forge not set up' }))
  }
  if (p.status === 'no-forge') return h('td', null, h('span', { class: 'tag', title: NO_FORGE, text: 'no Forge' }))
  return h('td', { class: p.status === 'ok' ? '' : 'bad', text: p.error ? `${p.status}: ${p.error}` : p.status })
}

function selectProject(id) {
  state.selected = id
  state.graphDir = null
  state.sub = 'diagrams'
  state.diagram = null
  renderProjects()
}

const SUBS = [['diagrams', 'Diagrams'], ['graph', 'Graph'], ['report', 'Report'], ['lessons', 'Lessons']]

function renderDetail() {
  const p = state.projects.find(x => x.id === state.selected)
  const box = clear($('detail'))
  box.append(h('h2', { text: p.name }), h('div', { class: 'subtabs' }, SUBS.map(([key, label]) =>
    h('button', { 'aria-selected': String(state.sub === key), text: label, onclick: () => { state.sub = key; renderDetail() } }))))
  if (p.status === 'no-state') box.append(h('p', { class: 'warn', text: NO_STATE }))
  if (p.status === 'no-forge') box.append(h('p', { class: 'muted', text: NO_FORGE }))
  const pane = h('div')
  box.append(pane)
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
  if (!p.diagrams.length) { pane.append(h('p', { class: 'muted', text: 'No diagrams yet.' })); return }
  if (!state.diagram || !p.diagrams.some(d => d.file === state.diagram)) state.diagram = p.diagrams[0].file
  const holder = h('div')
  const paint = () => clear(holder).append(frame(fileUrl(p.id, state.diagram), 'diagram'))
  const chips = h('div', { class: 'chips toolbar' })
  const drawChips = () => clear(chips).append(...p.diagrams.map(d =>
    h('button', { text: d.name, 'aria-pressed': String(d.file === state.diagram), onclick: () => { state.diagram = d.file; drawChips(); paint() } })))
  drawChips()
  pane.append(chips, holder)
  paint()
}

/** The graph the picker shows: the one chosen before, else the first (top-level) one. */
function pickGraph(p, pane, kind) {
  const have = p.graphs.filter(g => g[kind])
  if (!have.length) { pane.append(h('p', { class: 'muted', text: 'Not generated yet.' })); return null }
  const g = have.find(x => x.dir === state.graphDir) || have[0]
  if (have.length > 1) {
    pane.append(select('graph folder', have.map(x => x.dir), g.dir, v => { state.graphDir = v || null; renderDetail() }))
  } else if (g.dir !== 'graphify-out') {
    pane.append(h('p', { class: 'muted', text: g.dir }))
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
      list.append(h('h2', { text: `${skill} (${items.length})` }))
      for (const r of items) {
        list.append(h('div', { class: 'lesson' },
          h('div', null,
            r.title ? h('span', { class: 'id', text: r.title }) : null,
            r.status ? h('span', { class: 'tag', text: r.status }) : null,
            r.portable && r.inLibrary === false ? h('span', { class: 'warn', text: 'not in library yet' }) : null,
            tags(r.tags)),
          h('div', { class: 'body', text: r.text })))
      }
    }
    if (!shown.length) list.append(h('p', { class: 'muted', text: 'No matches.' }))
  }
  pane.append(h('div', { class: 'toolbar' },
    h('input', { type: 'search', placeholder: 'Filter project lessons', 'aria-label': 'Filter project lessons', oninput: e => paint(e.target.value) })), list)
  paint('')
}

// ---------- start ----------
if (!TOKEN) {
  clear($('overview-body')).append(h('p', { class: 'bad', text: 'No session token in the address. Open the URL printed by forge dashboard.' }))
} else {
  loadOverview()
}
