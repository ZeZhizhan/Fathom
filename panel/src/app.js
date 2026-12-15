/* ═══════════════════════════════════════════════════════════════════
   AI · 记忆宇宙 —— 前端应用层
   ───────────────────────────────────────────────────────────────────
   职责：数据获取、视图切换、星图交互编排、各页面渲染
   不改后端：只用现有 HTTP 接口
   ═══════════════════════════════════════════════════════════════════ */

/* ───────────── 常量 ───────────── */

const KIND_META = {
  episode:      { label: '事件',   hue: 216 },
  fact:         { label: '事实',   hue: 194 },
  reflection:   { label: '反思',   hue: 40 },
  skill:        { label: '技能',   hue: 262 },
  lesson:       { label: '教训',   hue: 30 },
  procedural:   { label: '程序',   hue: 174 },
  emotion_event:{ label: '情绪',   hue: 336 },
  media:        { label: '媒体',   hue: 220 },
  preference:   { label: '偏好',   hue: 280 },
  relationship: { label: '关系',   hue: 288 },
  promise:      { label: '约定',   hue: 158 },
  plan:         { label: '计划',   hue: 200 },
  profile:      { label: '画像',   hue: 46 },
  conflict:     { label: '冲突',   hue: 352 },
  insight:      { label: '洞察',   hue: 50 },
  milestone:    { label: '里程碑', hue: 0 },
  entity:       { label: '实体',   hue: 150 },
}

const SLEEP_LABEL = { awake: '清醒', preparing: '将睡', sleeping: '沉睡', recovering: '将醒' }
const SLEEP_DESC = {
  awake: '正常活动，会回复消息',
  preparing: '睡前宽限期，来消息会取消',
  sleeping: '睡着中，不回复任何人',
  recovering: '正在醒，缓冲后恢复',
}

/* 星团主题色板：与 universe.js 的 themeOf 对应 */
const CLUSTER_THEME = {
  core:      { hue: 48,  sat: 78, lum: 68, label: '核心' },
  emotion:   { hue: 336, sat: 62, lum: 66, label: '情绪' },
  curious:   { hue: 200, sat: 66, lum: 64, label: '好奇' },
  happy:     { hue: 44,  sat: 72, lum: 66, label: '开心' },
  tired:     { hue: 232, sat: 52, lum: 62, label: '疲惫' },
  calm:      { hue: 174, sat: 48, lum: 60, label: '安心' },
  relation:  { hue: 288, sat: 58, lum: 68, label: '关系' },
  daily0:    { hue: 208, sat: 46, lum: 64, label: '清晨' },
  daily1:    { hue: 198, sat: 44, lum: 62, label: '上午' },
  daily2:    { hue: 214, sat: 48, lum: 63, label: '午后' },
  daily3:    { hue: 228, sat: 42, lum: 60, label: '傍晚' },
  daily4:    { hue: 240, sat: 46, lum: 62, label: '深夜' },
  daily5:    { hue: 188, sat: 40, lum: 58, label: '闲聊' },
  work:      { hue: 192, sat: 40, lum: 58, label: '工作' },
  sleep:     { hue: 258, sat: 54, lum: 64, label: '睡眠' },
  future:    { hue: 158, sat: 52, lum: 62, label: '计划' },
  knowledge: { hue: 172, sat: 46, lum: 58, label: '认知' },
  reflect:   { hue: 268, sat: 50, lum: 66, label: '自省' },
  entity:    { hue: 150, sat: 40, lum: 54, label: '实体' },
}

/* ───────────── 工具 ───────────── */

const $ = (id) => document.getElementById(id)
const el = (tag, cls, html) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html != null) e.innerHTML = html
  return e
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360
  s /= 100; l /= 100
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let r = 0, g = 0, b = 0
  if (h < 60) { r = c; g = x } else if (h < 120) { r = x; g = c }
  else if (h < 180) { g = c; b = x } else if (h < 240) { g = x; b = c }
  else if (h < 300) { r = x; b = c } else { r = c; b = x }
  const f = (v) => Math.max(0, Math.min(255, Math.round((v + m) * 255))).toString(16).padStart(2, '0')
  return f(r) + f(g) + f(b)
}

function kindColor(kind) {
  const m = KIND_META[kind]
  return m ? '#' + hslToHex(m.hue, 62, 64) : '#7A8098'
}
function kindLabel(kind) {
  return KIND_META[kind] ? KIND_META[kind].label : (kind || '记忆')
}

function relTime(ts) {
  if (!ts) return '—'
  const d = Date.now() - ts
  const m = Math.floor(d / 60000)
  if (m < 1) return '刚刚'
  if (m < 60) return m + ' 分钟前'
  const h = Math.floor(m / 60)
  if (h < 24) return h + ' 小时前'
  const day = Math.floor(h / 24)
  if (day < 30) return day + ' 天前'
  return new Date(ts).toLocaleDateString('zh-CN')
}

function fmtDate(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0') + ' ' +
    String(d.getHours()).padStart(2, '0') + ':' +
    String(d.getMinutes()).padStart(2, '0')
}

function fmtClock(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  return String(d.getHours()).padStart(2, '0') + ':' +
    String(d.getMinutes()).padStart(2, '0')
}

/* ───────────── HTTP ───────────── */

async function api(path, opt) {
  const o = Object.assign({ headers: { 'x-dsh-mind': '1' } }, opt || {})
  let res
  try {
    res = await fetch(path, o)
  } catch (e) {
    throw new Error('无法连接服务')
  }
  if (!res.ok) {
    let msg = 'HTTP ' + res.status
    try {
      const j = await res.json()
      if (j && j.error) msg = j.error
    } catch (e) {}
    throw new Error(msg)
  }
  const ct = res.headers.get('content-type') || ''
  if (!ct.includes('json')) return null
  return res.json()
}

function post(path, body) {
  return api(path, {
    method: 'POST',
    headers: { 'x-dsh-mind': '1', 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  })
}

/* ───────────── 全局状态 ───────────── */

let U = null                       // 星图引擎实例
let RAW = { nodes: [], edges: [] } // 原始图数据
let ALL_MEM = []                   // 面板层用的记忆列表
let currentView = 'sky'
let memRequest = 0, queryRequest = 0
let modalId = null
let selectedCluster = null


/* ───────────── Toast ───────────── */

let toastTimer = null
function toast(msg, kind) {
  const t = $('toast')
  if (!t) return
  if (kind === 'error') kind = 'err'
  t.textContent = msg
  t.className = 'toast show' + (kind ? ' ' + kind : '')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { t.className = 'toast' + (kind ? ' ' + kind : '') }, 2600)
}

function loadingHtml(text) {
  return '<div class="loading-state"><span class="spinner"></span><span>' + esc(text || '加载中') + '</span></div>'
}
function errorHtml(msg, retryLabel) {
  return '<div class="error-state"><div class="msg">读取失败</div>' +
    '<div class="detail">' + esc(msg || '') + '</div>' +
    (retryLabel ? '<button class="btn btn-ghost btn-sm" style="margin-top:8px">重试</button>' : '') +
    '</div>'
}
function emptyHtml(title, desc, actionHtml) {
  return '<div class="empty-state">' +
    '<div class="title">' + esc(title) + '</div>' +
    (desc ? '<div class="desc">' + esc(desc) + '</div>' : '') +
    (actionHtml ? '<div class="actions">' + actionHtml + '</div>' : '') +
    '</div>'
}

/* ═══════════════════════════════════════════════════════════════════
   导航与视图切换
   ═══════════════════════════════════════════════════════════════════ */

const VIEWS = [
  ['sky', '记忆星图', 'space', 'M20 7a9 9 0 1 1-4-3 M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M17 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0'],
  ['mem', '记忆库', 'space', 'M3 6l9-4 9 4-9 4z M3 11l9 4 9-4 M3 16l9 4 9-4'],
  ['diary', '日记', 'space', 'M5 5a2 2 0 0 1 2-2h12v18H7a2 2 0 0 1-2-2z M5 19a2 2 0 0 1 2-2h12 M9 7h6 M9 11h4'],
  ['proc', '经验卡', 'space', 'M3 8h14v12H3z M7 4h14v12 M7 12h6 M7 16h3'],
  ['mood', '情绪状态', 'person', 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M8 14q4 5 8 0 M9 9v1 M15 9v1'],
  ['sleep', '睡眠管理', 'person', 'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z M17 3v6 M14 6h6'],
  ['taste', '品味偏好', 'person', 'M12 20C9 17 3 14 3 8a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 6-6 9-9 12Z'],
  ['role', '角色卡', 'person', 'M3 4h18v16H3z M6 16q3-6 6 0 M7 9a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M15 9h3 M15 13h3'],
  ['voice', '语音', 'system', 'M3 10v4 M7 6v12 M12 3v18 M17 7v10 M21 10v4'],
  ['token', '用量与费用', 'system', 'M4 19v-6 M10 19V5 M16 19V9 M22 19V3'],
  ['settings', '插件设置', 'system', 'M3 7h3m5 0h10 M3 17h10m5 0h3 M6 7a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0 M13 17a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0'],
  ['sys', '系统状态', 'system', 'M3 4h18v13H3z M8 21h8 M12 17v4 M6 11h3l2-4 3 7 2-3h2'],
].map(([id,label,group,path]) => ({ id,label,group,path }))
const NAV_GROUPS = [{key:'space',label:'记忆空间'}, {key:'person',label:'角色与状态'}, {key:'system',label:'服务与管理'}]
const shortcuts = ['sky','mem','mood','sleep']
const icons = {
  ...Object.fromEntries(VIEWS.map(v => [v.id, v.path])),
  close:'M5 5l14 14M19 5L5 19', arrow:'M4 12h16M14 6l6 6-6 6',
  expand:'M4 9V4h5M15 4h5v5M4 15v5h5M15 20h5v-5', shrink:'M9 4v5H4M15 4v5h5M4 15h5v5M20 15h-5v5',
  search:'M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0M15 15l6 6',
  minus:'M5 12h14',plus:'M5 12h14M12 5v14',center:'M5 12a7 7 0 1 0 14 0a7 7 0 1 0-14 0M12 2v5M12 17v5M2 12h5M17 12h5',
  tag:'M3 4v8l9 9 9-9-9-9H4z M7 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
  orbit:'M4 13a8 8 0 0 1 14-6l2 3m0-5v5h-5M20 13a8 8 0 0 1-14 5l-2-3m0 5v-5h5',
  drag:'M5 9a7 7 0 1 1 14 0v6a7 7 0 1 1-14 0z M12 6v4',
  update:'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5', external:'M14 4h6v6M20 4 10 14M9 5H4v15h15v-5',
  shield:'M12 3 4 6v6q1 6 8 9 7-3 8-9V6zM8 12l3 3 5-6',
  menu:'M3 6h18M3 12h18M3 18h18', rail:'M3 4h18v16H3z M9 4v16 M16 9l-3 3 3 3',
  pulse:'M2 12h5l3-8 4 16 3-8h5', up:'M6 15l6-6 6 6',
  refresh:'M20 10A8 8 0 1 0 19 16 M20 4v6h-6',
  spark:'M11 3q0 9 9 9-9 0-9 9 0-9-9-9 9 0 9-9Z M19 2v5 M16.5 4.5h5',
}
function icon(key) {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${icons[key]}"/></svg>`
}
function toggleMenu(open) {
  document.body.classList.toggle('menu-open', open)
  $('menuToggle').setAttribute('aria-expanded', String(open))
  $('rail').inert = !open
  document.querySelector('.workspace').inert = open
  if (open) $('rail').querySelector('.active')?.focus()
}

function buildNav() {
  const nav = $('nav')
  if (!nav) return
  document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon) })
  let html = ''
  for (const g of NAV_GROUPS) {
    const items = VIEWS.filter((v) => v.group === g.key)
    if (!items.length) continue
    html += '<div class="nav-group">' + g.label + '</div>'
    for (const v of items) {
      html += '<button class="nav-btn' + (v.id === currentView ? ' active' : '') +
        '" aria-current="' + (v.id === currentView ? 'page' : 'false') + '" data-view="' + v.id + '" title="' + v.label + '">' +
        icon(v.id) +
        '<span class="nav-label">' + v.label + '</span></button>'
    }
  }
  nav.innerHTML = html
  $('shortcuts').innerHTML = shortcuts.map(id => {
    const view = VIEWS.find(v => v.id === id)
    return `<button data-page="${id}">${icon(id)}${view.label}</button>`
  }).join('')
  document.querySelectorAll('[data-view],[data-page]').forEach(btn => {
    btn.onclick = () => switchView(btn.dataset.page || btn.dataset.view)
  })
}
function initRail() {
  $('menuToggle').onclick = () => toggleMenu(true)
  $('railToggle').onclick = $('railShade').onclick = () => { toggleMenu(false); $('menuToggle').focus() }
}
function syncTopTitle(id) {
  document.body.classList.toggle('stargazing',id === 'sky')
  document.querySelectorAll('#shortcuts button').forEach(b => b.setAttribute('aria-current', b.dataset.page === id ? 'page' : 'false'))
  const more = !shortcuts.includes(id)
  document.querySelector('.release-link').classList.toggle('active',id==='update')
  $('menuToggle').classList.toggle('current', more)
  $('menuTitle').textContent = id === 'update' ? '版本升级' : more ? VIEWS.find(v => v.id === id).label : '全部功能'
}

function switchView(id) {
  toggleMenu(false)
  if (id === currentView || (id !== 'update' && !VIEWS.some(v => v.id === id))) return
  const prev = currentView

  document.querySelectorAll('.nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === id)
    b.setAttribute('aria-current', b.dataset.view === id ? 'page' : 'false')
  })
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.id === 'view-' + id)
  })

  currentView = id
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id)
  if (prev === 'sleep') clearInterval(sleepTimerId)
  try { syncTopTitle(id) } catch (e) {}

  if (prev === 'sky') { U?.setVisible(false); setExplore(false); setImmersive(false); handleHover(null) }
  if (id === 'sky') {
    U?.setVisible(true)
    hideDrawer()
  } else {
    try { loadView(id) } catch (e) { console.warn(e) }
  }
}

function loadView(id) {
  if (id === 'mood') loadMood()
  else if (id === 'diary') loadDiary()
  else if (id === 'proc') loadProc()
  else if (id === 'taste') loadTaste()
  else if (id === 'mem') loadMemView()
  else if (id === 'voice' && !VOICE_DIRTY.size) loadVoiceView()
  else if (id === 'sleep') { loadSleepView(); loadSleepSteps() }
  else if (id === 'role') loadRoleView()
  else if (id === 'token') loadTokenView()
  else if (id === 'settings' && !SET_DIRTY.size) loadSettings()
  else if (id === 'sys') loadSysView()
  else if (id === 'update') loadUpdate()
}

/* ═══════════════════════════════════════════════════════════════════
   顶部统计
   ═══════════════════════════════════════════════════════════════════ */

/** 把角色名填进品牌位与标题（名字由服务端自动探测，不写死） */
function applyRoleName(role) {
  if (!role || !role.name) return
  const name = String(role.name)
  const el = $('brandName')
  if (el) el.textContent = name
  // 左上角那个方块字取名字的第一个字符（中文取首字，英文取首字母大写），不再写死
  const mark = $('brandMark')
  if (mark) {
    const first = Array.from(name.trim())[0] || '·'
    mark.textContent = /[a-zA-Z]/.test(first) ? first.toUpperCase() : first
  }
  document.title = name + ' · Fathom 深寻'
  // 记住来源，方便排查"为什么是这个名"
  if (el) el.dataset.source = role.source || ''
}

/**
 * /state 没给 role 时的兜底（老版本后端不返回它）。
 * 桥接 /bridge-status 本来就报"当前生效角色"，拿它顶上，
 * 免得品牌位一直停在「·」。
 */
let roleFallbackTried = false
async function resolveRoleFallback() {
  if (roleFallbackTried) return
  roleFallbackTried = true
  try {
    const b = await api('/dsh-mind-api/bridge-status')
    const role = b && (b.role || (b.current && b.current.role))
    if (role && String(role).trim()) applyRoleName({ name: String(role).trim(), source: 'bridge' })
  } catch (e) { /* 桥接不可用就保持原样 */ }
}

async function loadStats() {
  try {
    const r = await api('/dsh-mind-api/state')
    if (!r) return
    if (r.role) applyRoleName(r.role)
    else resolveRoleFallback()
    $('statMem').textContent = r.stats ? r.stats.total : '—'
    $('statFat').textContent = r.fatigue != null ? Math.round(r.fatigue * 10) / 10 : '—'
    $('stateDot').classList.add('connected')
    const v = r.embed || {}
    const coverage = v.activeMemories ? Math.round((v.coverage || 0) * 100) : 0
    $('indexHealth').innerHTML = `<div class="index-line"><strong>${v.enabled ? (v.keyPresent ? '混合检索' : '未配置密钥') : '关键词检索'}</strong><span>${v.enabled ? esc(v.model) : '向量未启用'}</span></div>
      <div class="index-bar"><i style="width:${coverage}%"></i></div><div class="index-line">向量覆盖 ${coverage}%<span>${v.pending ?? '—'} 条待补</span></div>`
    const st = r.sleep ? r.sleep.state : null
    const lv = $('statSleep')
    lv.textContent = SLEEP_LABEL[st] || st || '—'
    lv.style.color = st === 'sleeping' ? 'var(--accent-purple)'
      : (st === 'preparing' ? 'var(--warn)' : 'var(--text-primary)')
    return r
  } catch (e) {
    $('stateDot').classList.remove('connected')
    $('statSleep').textContent = '未连接'
    $('statMem').textContent = $('statFat').textContent = '—'
    return null
  }
}

/* ═══════════════════════════════════════════════════════════════════
   星图：主题分簇
   ═══════════════════════════════════════════════════════════════════ */

/** 语义分簇：按情绪 > 重要度 > 类型 > 时间 */
function clusterOf(n) {
  const text = String(n.label || '')
  const kind = n.kind || 'episode'
  const imp = n.importance != null ? n.importance : 0.4
  const emo = (n.emotionTags && n.emotionTags.length) || (n.mood_tags && n.mood_tags.length)

  if (emo || kind === 'emotion_event') {
    const tag = (n.emotionTags && n.emotionTags[0]) || (n.mood_tags && n.mood_tags[0]) || ''
    const t = String(tag)
    if (/happy|joy|excited|开心|高兴/.test(t)) return 'happy'
    if (/calm|安心|平静/.test(t)) return 'calm'
    if (/tired|疲惫|累/.test(t)) return 'tired'
    if (/curious|好奇/.test(t)) return 'curious'
    return 'emotion'
  }

  if (kind === 'relationship' || kind === 'preference' ||
      /用户|他妈妈|妈妈|朋友|关系/.test(text)) return 'relation'
  if (kind === 'plan' || kind === 'promise' ||
      /计划|明天|以后|约定|答应|下次/.test(text)) return 'future'
  if (kind === 'skill' || kind === 'procedural' || kind === 'fact' ||
      /插件|代码|调试|工作|部署/.test(text)) return 'work'
  if (kind === 'reflection' || kind === 'insight' || kind === 'lesson') return 'reflect'
  if (/睡|醒|梦|熬夜|作息/.test(text)) return 'sleep'
  if (imp >= 0.72) return 'core'

  // 按**一天中的时段**分簇，让「日常」有可读的层次
  //   0 清晨 05-09 / 1 上午 09-12 / 2 午后 12-17
  //   3 傍晚 17-20 / 4 深夜 20-02 / 5 闲聊（短句）
  if (!n.ts) return 'daily5'
  const h = new Date(n.ts).getHours()
  if (String(n.label || '').length <= 8) return 'daily5'   // 短句归「闲聊」
  if (h >= 5 && h < 9) return 'daily0'
  if (h >= 9 && h < 12) return 'daily1'
  if (h >= 12 && h < 17) return 'daily2'
  if (h >= 17 && h < 20) return 'daily3'
  return 'daily4'
}

/** 把后端数据转成引擎需要的形状 */
function toEngineData() {
  const nodes = (RAW.nodes || []).map((n) => {
    const isEntity = n.group === 'entity'
    const region = isEntity ? 'entity' : clusterOf(n)
    return {
      id: n.id,
      label: n.label || n.id,
      kind: n.kind,
      isEntity: isEntity,
      region: region,
      importance: n.importance != null ? n.importance : (n.size != null ? n.size : 0.4),
      ts: n.ts,
      source: n.source,
      noise: n.noise === 1 || n.noise === true,
      status: n.status,
      accessCount: n.accessCount,
      emotionTags: n.emotionTags || [],
      mood_tags: n.mood_tags || [],
      raw: n,
    }
  })
  const edges = (RAW.edges || []).map((e) => ({
    src: e.src, dst: e.dst,
    kind: e.kind, weight: e.weight,
  }))
  return { nodes, edges }
}

/* ═══════════════════════════════════════════════════════════════════
   星图：初始化与数据
   ═══════════════════════════════════════════════════════════════════ */

let skyRequest = 0
const skyEvents = {
  theme: CLUSTER_THEME,
  onPick(n) {
    const raw = n.raw || n
    if (raw.group === 'entity') {
      const linked = new Set(RAW.edges.filter(e => e.dst === raw.id || e.src === raw.id).map(e => e.dst === raw.id ? e.src : e.dst))
      const items = ALL_MEM.filter(row => linked.has(row.id))
      openClusterDrawer({key:'entity', label:raw.label, count:items.length, members:items})
    } else openDrawer(n)
  },
  onHover: handleHover, onFrame: updateLabels, onLost: showUnavailable,
  onPickEmpty() { hideDrawer(); setExplore(false) },
  onReady() {
    if (ALL_MEM.length) $('skyLoading').classList.add('done')
    renderClusterFilter()
  },
}
function renderGraph() {
  if (!U) { $('atlasCount').textContent = `${ALL_MEM.length} 条记忆`; return }
  clearLabels()
  const d = toEngineData()
  hideDrawer()
  U.setData(d.nodes, d.edges)
  $('atlasCount').textContent = `${ALL_MEM.length} 条记忆　·　${U.getClusters().length} 个主题　·　${d.edges.length} 条关联`
  $('skyLoading').classList.toggle('done', !!ALL_MEM.length)
  if (!ALL_MEM.length) $('skyLoading').innerHTML = emptyHtml('还没有记忆', '写入第一条记忆后，星图会在这里显示。')
  $('tgLabels').dispatchEvent(new Event('change'))
  if (currentView !== 'sky') U.setVisible(false)
}
function setExplore(open) {
  if (open) hideDrawer()
  $('skyPanelHead').setAttribute('aria-expanded', String(open))
  $('skyPanel').classList.toggle('expanded',open)
  $('skyPanel').inert = !open
  if (open) $('panelClose').focus()
  updateLabels()
}
function setImmersive(on) {
  if (on) { setExplore(false); hideDrawer() }
  document.body.classList.toggle('immersive', on)
  $('dkFocus').setAttribute('aria-pressed',String(on))
  $('dkFocus').title = on ? '退出沉浸模式' : '沉浸模式'
  $('dkFocus').setAttribute('aria-label',$('dkFocus').title)
  $('dkFocus').innerHTML = icon(on ? 'shrink' : 'expand')
}
function showUnavailable() {
  const box = $('skyLoading')
  box.classList.remove('done')
  box.innerHTML = emptyHtml('无法显示三维星图', '请检查浏览器的 WebGL 与硬件加速设置，或直接使用记忆库。',
    '<button class="btn btn-ghost" id="retry3D">重新加载</button> <button class="btn btn-primary" id="useLibrary">打开记忆库</button>')
  $('useLibrary').onclick = () => switchView('mem')
  $('retry3D').onclick = () => location.reload()
}
async function initSky() {
  $('openLibrary').onclick = $('allMemories').onclick = () => switchView('mem')
  $('dkFocus').onclick = () => setImmersive(!document.body.classList.contains('immersive'))
  try {
    const gs = await api('/dsh-mind-api/graph-settings')
    for (const [id,key] of [['tgRotate','autoRotate'],['tgLabels','labels'],['tgHalo','halo']]) {
      if (typeof gs?.values?.[key] === 'boolean') $(id).checked = gs.values[key]
    }
  } catch {}
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) $('tgRotate').checked = false
  try {
    const { createUniverse } = await import('/dsh-mind-api/universe.js')
    U = createUniverse($('skyStage'),skyEvents)
  } catch (err) { console.warn('三维星图不可用',err); showUnavailable() }
  await loadGraph()
}
async function loadGraph() {
  const request = ++skyRequest
  try {
    const graph = await api('/dsh-mind-api/graph?limit=400')
    if (request !== skyRequest) return
    RAW = graph
    ALL_MEM = (RAW.nodes || []).filter(n => n.group !== 'entity').sort((a,b) => b.importance - a.importance)
    renderGraph(); renderRecent()
  } catch (e) {
    if (request !== skyRequest) return
    $('skyLoading').classList.remove('done')
    $('skyLoading').innerHTML = errorHtml(e.message, '重试')
    $('skyLoading').querySelector('button').onclick = loadGraph
  }
}

/* ═══════════════════════════════════════════════════════════════════
   星图：标签层（HTML overlay，逐帧定位 + 避让）
   ═══════════════════════════════════════════════════════════════════ */

const labelPool = new Map()   // key -> DOM element
function clearLabels() {
  $('skyLabels').replaceChildren()
  labelPool.clear()
}
// 每次相机更新后投影，用同一个渲染循环完成标签定位。先给大主题分配空间。
function updateLabels() {
  if (!U || currentView !== 'sky') return
  const stage = $('skyStage'), width = stage.clientWidth, height = stage.clientHeight
  const small = width < 650
  const right = width - (width > 650 && (stage.classList.contains('has-drawer') || $('skyPanel').classList.contains('expanded')) ? 365 : 10)
  const used = new Set(), occupied = []
  const quiet = document.body.classList.contains('immersive')
  $('skyLabels').hidden = !$('tgLabels').checked || (small && stage.classList.contains('has-drawer'))
  if ($('skyLabels').hidden) return
  function place(key, p, text, color, memory) {
    if (!p || p.x < 0 || p.x > right || p.y < 0 || p.y > height) return
    const half = memory ? 80 : 38
    const y = [p.y - (small ? 25 : 38), p.y + (small ? 25 : 38)].find(y => {
      if (y < (quiet ? 20 : small ? 155 : 91) || y > height-92 || p.x-half<4 || p.x+half>right) return false
      if (!quiet && !small && ((p.x<300 && y<225) || (p.x>width-435 && y<176))) return false
      return !occupied.some(item=>Math.abs(item.x-p.x)<item.half+half && Math.abs(item.y-y)<34)
    })
    if (y === undefined) return
    let label = labelPool.get(key)
    if (!label) {
      label = el('button', 'sky-label ' + (memory?'memory':'cluster'))
      label.style.setProperty('--star',color)
      label.textContent = text
      label.onclick = () => {
        if (memory) {
          const n = ALL_MEM.find(row=>row.id===key)
          if (n) { U.focusOn(n); openDrawer(n) }
        } else {
          const cl = U.getClusters().find(c=>c.key===key)
          if (cl) { U.focusCluster(key); openClusterDrawer(cl); renderClusterFilter() }
        }
      }
      labelPool.set(key,label); $('skyLabels').appendChild(label)
    }
    label.hidden=false
    label.style.transform=`translate3d(${p.x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-50%)`
    occupied.push({x:p.x,y,half});used.add(key)
  }
  for (const cl of U.getClusters().sort((a,b)=>b.count-a.count)) {
    if (used.size >= (small ? 6 : 11)) break
    place(cl.key,U.projectCluster(cl.key),`${cl.label}  ${cl.count}`,cl.color,false)
  }
  if (U.getZoom()>1.55 && !stage.classList.contains('has-drawer')) {
    for (const n of ALL_MEM) {
      if (used.size >= (small?9:17)) break
      if (!n.noise) place(n.id,U.project(n.id),String(n.label||'').slice(0,14),kindColor(n.kind),true)
    }
  }
  labelPool.forEach((label,key)=>{if(!used.has(key)) label.hidden=true})
}

function handleHover(n, x, y) {
  const tip = $('skyTooltip')
  if (!tip) return
  if (!n) { tip.classList.remove('show'); return }

  const raw = n.raw || n
  tip.querySelector('.tt-title').textContent = String(raw.label || '').slice(0, 60)
  const imp = raw.importance != null ? raw.importance : null
  tip.querySelector('.tt-meta').innerHTML =
    '<span class="chip" style="background:transparent;padding:0;color:' + kindColor(raw.kind) + '">' +
      kindLabel(raw.kind) + '</span>' +
    (raw.ts ? '<span>' + relTime(raw.ts) + '</span>' : '') +
    (imp != null ? '<span>重要 ' + imp.toFixed(2) + '</span>' : '')

  const stage = $('skyStage')
  const rect = stage.getBoundingClientRect()
  let lx = x - rect.left + 14
  let ly = y - rect.top + 14
  const tw = 200, th = 64
  if (lx + tw > rect.width) lx = x - rect.left - tw - 12
  if (ly + th > rect.height) ly = y - rect.top - th - 12
  tip.style.left = Math.max(8, lx) + 'px'
  tip.style.top = Math.max(8, ly) + 'px'
  tip.classList.add('show')
}

/* ═══════════════════════════════════════════════════════════════════
   星图：抽屉（记忆详情 / 星团详情）
   ═══════════════════════════════════════════════════════════════════ */

function openDrawer(n) {
  const drawer = $('skyDrawer')
  const title = $('drawerTitle')
  const body = $('drawerBody')
  const footer = $('drawerFooter')
  if (!drawer) return

  const raw = n.raw || n
  drawer.inert = false
  drawer.classList.add('open')
  setExplore(false)
  const stage = $('skyStage')
  stage.classList.add('has-drawer')
  U?.resize()
  handleHover(null)
  drawer.dataset.memoryId = raw.id
  title.textContent = raw.label || '记忆'
  footer.style.display = 'flex'
  footer.innerHTML =
    '<button class="btn btn-ghost btn-sm" id="dEdit" style="flex:1">编辑</button>' +
    '<button class="btn btn-danger btn-sm" id="dDelete">删除</button>'

  const imp = raw.importance != null ? raw.importance : null
  const emo = (raw.emotionTags || raw.mood_tags || []).filter(Boolean)
  const rels = (RAW.edges || []).filter((e) => e.src === raw.id || e.dst === raw.id)

  body.innerHTML =
    '<div class="kv-grid">' +
      '<div class="kv-key">类型</div><div class="kv-val"><span class="chip">' +
        '<span class="chip-dot" style="background:' + kindColor(raw.kind) + '"></span>' +
        kindLabel(raw.kind) + '</span></div>' +
      '<div class="kv-key">时间</div><div class="kv-val">' +
        (raw.ts ? fmtDate(raw.ts) + ' · ' + relTime(raw.ts) : '<span class="kv-val muted">未记录</span>') + '</div>' +
      '<div class="kv-key">重要度</div><div class="kv-val">' +
        (imp != null ? imp.toFixed(2) : '<span style="color:var(--text-disabled)">暂无</span>') + '</div>' +
      '<div class="kv-key">来源</div><div class="kv-val">' +
        (raw.source ? esc(raw.source) : '<span style="color:var(--text-disabled)">未知</span>') + '</div>' +
      '<div class="kv-key">访问</div><div class="kv-val">' +
        (raw.accessCount ? raw.accessCount + ' 次' : '<span style="color:var(--text-disabled)">未检索</span>') + '</div>' +
      '<div class="kv-key">情绪</div><div class="kv-val">' +
        (emo.length ? emo.map((m) => '<span class="chip chip-purple">' + esc(m) + '</span>').join(' ') :
         '<span style="color:var(--text-disabled)">未记录</span>') + '</div>' +
    '</div>' +
    '<div><div class="section-caption" style="margin-bottom:6px">正文</div>' +
      '<div class="body-block" id="drawerText">' + esc(raw.label || '') + '</div></div>' +
    '<div><div class="section-caption" style="margin-bottom:6px">关联（' + rels.length + '）</div>' +
      (rels.length ? rels.slice(0, 10).map((e) => {
        const oid = e.src === raw.id ? e.dst : e.src
        const o = (RAW.nodes || []).find((x) => x.id === oid)
        return '<div class="relation-item" data-goto="' + esc(oid) + '">' +
          '<span class="dot" style="background:' + kindColor(o ? o.kind : 'episode') + '"></span>' +
          '<span class="label">' + esc(o ? String(o.label || oid).slice(0, 40) : oid) + '</span>' +
          '<span class="basis">' + esc(e.kind === 'entity' ? '实体' : (e.kind || '关联')) + '</span>' +
          '</div>'
      }).join('') : '<div style="color:var(--text-disabled);font-size:11px">暂无关联依据</div>') +
    '</div>'

  // 绑定
  $('dEdit').onclick = () => openModal(raw)
  $('dDelete').onclick = () => deleteMemory(raw.id)
  body.querySelectorAll('.relation-item[data-goto]').forEach((e) => {
    e.onclick = () => {
      const t = (RAW.nodes || []).find((x) => x.id === e.dataset.goto)
      if (t && U) { U.focusOn(t); skyEvents.onPick(t) }
    }
  })

  // 拉全文
  api('/dsh-mind-api/memory/get?id=' + encodeURIComponent(raw.id))
    .then((r) => {
      if (r && r.memory && r.memory.text) {
        const t = $('drawerText')
        if (t && drawer.dataset.memoryId === raw.id) t.textContent = r.memory.text
      }
    })
    .catch(() => {})
}

function openClusterDrawer(cl) {
  const drawer = $('skyDrawer')
  const title = $('drawerTitle')
  const body = $('drawerBody')
  const footer = $('drawerFooter')
  if (!drawer) return

  selectedCluster = cl.key
  drawer.inert = false
  drawer.classList.add('open')
  setExplore(false)
  const stage2 = $('skyStage')
  stage2.classList.add('has-drawer')
  U?.resize()
  handleHover(null)
  title.textContent = cl.label + ' · ' + cl.count + ' 条'
  footer.style.display = 'none'

  const inCluster = cl.members || ALL_MEM.filter((n) => clusterOf(n) === cl.key)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))

  // 情绪分布
  const emoCount = {}
  inCluster.forEach((n) => {
    (n.emotionTags || n.mood_tags || []).forEach((t) => {
      if (t) emoCount[t] = (emoCount[t] || 0) + 1
    })
  })
  const tsList = inCluster.map((n) => n.ts).filter(Boolean)
  const tsMin = tsList.length ? Math.min.apply(null, tsList) : null
  const tsMax = tsList.length ? Math.max.apply(null, tsList) : null

  body.innerHTML =
    '<div class="metric-row">' +
      '<div class="metric"><div class="metric-value">' + cl.count + '</div><div class="metric-label">记忆数</div></div>' +
      '<div class="metric"><div class="metric-value">' +
        (cl.avgImportance ? cl.avgImportance.toFixed(2) : '—') + '</div><div class="metric-label">平均重要度</div></div>' +
      '<div class="metric"><div class="metric-value" style="font-size:var(--fs-md)">' +
        (tsMin ? relTime(tsMin) : '—') + '</div><div class="metric-label">最早</div></div>' +
    '</div>' +
    (Object.keys(emoCount).length ?
      '<div><div class="section-caption" style="margin-bottom:6px">情绪分布</div><div style="display:flex;gap:5px;flex-wrap:wrap">' +
      Object.entries(emoCount).sort((a, b) => b[1] - a[1]).slice(0, 8)
        .map(([k, v]) => '<span class="chip chip-purple">' + esc(k) + ' ' + v + '</span>').join('') +
      '</div></div>' : '') +
    '<div><div class="section-caption" style="margin-bottom:6px">该主题下的记忆</div>' +
      (inCluster.length ? inCluster.slice(0, 24).map((n) =>
        '<div class="memory-row" data-mem="' + esc(n.id) + '">' +
          '<div class="body"><div class="text">' + esc(String(n.label || '').slice(0, 90)) + '</div>' +
          '<div class="meta">' +
            '<span class="chip"><span class="chip-dot" style="background:' + kindColor(n.kind) + '"></span>' +
            kindLabel(n.kind) + '</span>' +
            '<span class="chip">' + relTime(n.ts) + '</span>' +
          '</div></div></div>'
      ).join('') : '<div style="color:var(--text-disabled);font-size:11px">该主题暂无记忆</div>') +
    '</div>'

  body.querySelectorAll('.memory-row[data-mem]').forEach((e) => {
    e.onclick = () => {
      const t = (RAW.nodes || []).find((x) => x.id === e.dataset.mem)
      if (t) { if (U) U.focusOn(t); openDrawer(t) }
    }
  })
}

function hideDrawer() {
  const d = $('skyDrawer')
  if (d) { d.classList.remove('open'); d.inert = true }
  const stage = $('skyStage')
  if (stage?.classList.contains('has-drawer')) { stage.classList.remove('has-drawer'); U?.resize() }
  selectedCluster = null
  U?.clearSelection()
  renderClusterFilter()
}

/* ═══════════════════════════════════════════════════════════════════
   星图：筛选 / 图例 / 最近
   ═══════════════════════════════════════════════════════════════════ */

function renderClusterFilter() {
  const box = $('skyClusterFilter')
  if (!box || !U) return
  const clusters = U.getClusters().filter(c => c.count > 0 && c.key !== 'entity')
    .sort((a, b) => b.count - a.count)

  $('statClu').textContent = clusters.length
  box.innerHTML = clusters.map(c =>
    `<button class="theme-key" data-clu="${esc(c.key)}" aria-pressed="${selectedCluster === c.key}"><i style="background:${c.color}"></i>${esc(c.label)}<b>${c.count}</b></button>`
  ).join('') || '<span class="caption">暂无主题</span>'

  box.querySelectorAll('[data-clu]').forEach((b) => {
    b.onclick = () => {
      const key = b.dataset.clu
      if (selectedCluster === key) {
        selectedCluster = null; hideDrawer(); U.fitAll()
      } else {
        selectedCluster = key
        if (U) U.focusCluster(key)
        const cl = U.getClusters().find((c) => c.key === key)
        if (cl) openClusterDrawer(cl)
      }
      renderClusterFilter()
    }
  })
}

async function renderRecent() {
  const box = $('skyRecent')
  if (!box) return
  try {
    const r = await api('/dsh-mind-api/recent')
    const items = ((r && r.items) || []).filter((m) => m && m.text).slice(0, 5)
    if (!items.length) {
      box.innerHTML = '<div style="font-size:10.5px;color:var(--text-tertiary);padding:4px">还没有新记忆</div>'
      return
    }
    box.innerHTML = items.map((m) => {
      const col = kindColor(m.kind)
      const t = String(m.text || '').replace(/\s+/g, ' ').slice(0, 26)
      return '<button class="recent-item" data-id="' + esc(m.id) + '">' +
        '<span class="dot" style="background:' + col + '"></span>' +
        '<span class="txt">' + esc(t) + '</span><time>' + relTime(m.created_at) + '</time></button>'
    }).join('')

    box.querySelectorAll('.recent-item[data-id]').forEach((e) => {
      e.onclick = () => {
        const n = (RAW.nodes || []).find((x) => x.id === e.dataset.id)
        if (n && U) { U.focusOn(n); openDrawer(n) }
        else { const m = items.find(m => m.id === e.dataset.id); if (m) openModal({ ...m, label: m.text, ts: m.created_at }) }
      }
    })
  } catch (e) {
    box.innerHTML = '<div style="font-size:10.5px;color:var(--danger);padding:4px">读取失败</div>'
  }
}

/* ═══════════════════════════════════════════════════════════════════
   星图：搜索
   ═══════════════════════════════════════════════════════════════════ */

/**
 * 星图搜索。
 * 旧实现只拿 query 去 includes(n.label) —— label 是截断过的标题，
 * 正文里的词永远搜不到（"耳洞""熬夜"这类）。现在先走后端 /query（真正的检索：
 * FTS bigram + 图谱 + 新鲜度打分），拿 id 回填高亮；后端没结果再退回标题匹配。
 */
async function doSkySearch(q) {
  const query = String(q || '').trim()
  if (!query) { if (U) U.setSearchHits([]); hideDrawer(); return }

  let ids = [], results = []
  try {
    const r = await api('/dsh-mind-api/query?q=' + encodeURIComponent(query))
    results = r?.hits || []
    ids = results.map(h => h.id)
  } catch (e) { /* 后端不可用就走下面的本地匹配 */ }

  if (currentView !== 'sky' || query !== $('skySearch').value.trim()) return
  if (!ids.length) {
    const lower = query.toLowerCase()
    ids = (RAW.nodes || [])
      .filter((n) => n.group !== 'entity' && String(n.label || '').toLowerCase().includes(lower))
      .map((n) => n.id)
  }

  if (U) U.setSearchHits(ids)
  if (!ids.length) { hideDrawer(); toast('没有匹配的记忆', 'err'); return }
  const first = (RAW.nodes || []).find((n) => n.id === ids[0])
  if (first && U) { U.focusOn(first); openDrawer(first) }
  else if (results[0]) openDrawer({ ...results[0], label: results[0].text, ts: results[0].created_at })
  toast('匹配 ' + ids.length + ' 条', 'ok')
}

/* ═══════════════════════════════════════════════════════════════════
   记忆编辑弹窗
   ═══════════════════════════════════════════════════════════════════ */

let modalTrigger, modalRequest = 0
function openModal(item) {
  if (!item) return
  const request = ++modalRequest
  modalTrigger = document.activeElement
  modalId = item.id
  document.querySelector('.app-shell').inert = true
  $('modalText').disabled = $('modalSave').disabled = $('modalDep').disabled = $('modalDelete').disabled = true
  $('memModal').classList.add('open')
  $('modalTitle').textContent = '编辑记忆'
  $('modalClose').focus()
  $('modalMeta').innerHTML =
    '<span class="chip"><span class="chip-dot" style="background:' + kindColor(item.kind) + '"></span>' +
      kindLabel(item.kind) + '</span>' +
    (item.importance != null ? '<span class="chip">重要 ' + item.importance.toFixed(2) + '</span>' : '') +
    (item.source ? '<span class="chip">' + esc(item.source) + '</span>' : '') +
    '<span class="chip">' + relTime(item.ts) + '</span>'
  $('modalText').value = ''
  $('modalHint').textContent = '正在读取完整正文…'
  api('/dsh-mind-api/memory/get?id=' + encodeURIComponent(item.id))
    .then(r => {
      if (request !== modalRequest) return
      const record = r?.memory
      if (!record?.text) throw new Error('未读取到完整正文')
      const archived = record.status !== 'active'
      $('modalText').value = record.text
      $('modalText').disabled = $('modalDelete').disabled = false
      $('modalText').readOnly = $('modalSave').disabled = $('modalDep').disabled = archived
      $('modalTitle').textContent = archived ? '历史记忆' : '编辑记忆'
      $('modalHint').textContent = archived ? '此版本已归档，仅供查看。' : '最多 400 字。保存会保留旧版本，降权会将召回权重减半。'
      $('modalText').focus()
    }).catch(e => { if (request === modalRequest) $('modalHint').textContent = e.message })
}
function closeModal() {
  modalRequest++
  $('memModal').classList.remove('open')
  document.querySelector('.app-shell').inert = false
  modalTrigger?.focus()
  modalId = null
}
async function refreshAfterChange() {
  hideDrawer(); closeModal()
  $('memHits').replaceChildren(); queryRequest++
  await Promise.all([loadGraph(), loadStats()])
  if (currentView === 'mem') loadMemView()
  if (currentView === 'taste') loadTasteMems()
}

async function saveModal() {
  if (!modalId || $('modalSave').disabled) return
  const text = $('modalText').value.trim()
  if (text.length > 400) { toast('正文超过 400 字，请先精简', 'err'); return }
  if (!text) { toast('内容不能为空', 'err'); return }
  try {
    $('modalSave').disabled = true
    const r = await post('/dsh-mind-api/memory/correct', { id: modalId, text, reason: '面板编辑' })
    if (r && r.ok) {
      toast('已保存', 'ok'); await refreshAfterChange()
    } else toast((r && r.error) || '保存失败', 'err')
  } catch (e) { toast(e.message, 'err') }
  finally { if (modalId && !$('modalText').readOnly && !$('modalText').disabled) $('modalSave').disabled = false }
}

async function deprioritizeModal() {
  if (!modalId) return
  try {
    const r = await post('/dsh-mind-api/memory/forget', { id: modalId, tier: 1, reason: '面板降权' })
    if (r && r.ok) { toast('已降权', 'ok'); await refreshAfterChange() }
    else toast((r && r.error) || '降权失败', 'err')
  } catch (e) { toast(e.message, 'err') }
}

async function deleteMemory(id) {
  if (!id) return
  if (!confirm('彻底删除这条记忆？\n\n会从数据库整行删除，不可恢复。')) return
  try {
    const r = await post('/dsh-mind-api/memory/delete', { id, reason: '用户手动删除' })
    if (r && r.ok) {
      toast('已彻底删除', 'ok'); await refreshAfterChange()
    } else toast((r && r.error) || '删除失败', 'err')
  } catch (e) { toast(e.message, 'err') }
}

/* ═══════════════════════════════════════════════════════════════════
   心情页
   ═══════════════════════════════════════════════════════════════════ */

const MOOD_TONE = {
  calm: '#6FC9B8', happy: '#E8C06A', curious: '#6F86FF', focused: '#7A9EFF',
  excited: '#F0A06A', tired: '#8A90B8', annoyed: '#E88A6A', down: '#7A8AAA',
  fear: '#A77BFF', numb: '#7A8098',
}

async function loadMood() {
  const hero = $('moodHero')
  hero.innerHTML = loadingHtml('读取心情')
  try {
    const r = await api('/dsh-mood-api/state')
    if (!r) { hero.innerHTML = errorHtml('无数据'); return }

    const cur = r.current || {}
    const tone = MOOD_TONE[cur.id] || '#6F86FF'
    const ranked = (r.ranked || []).slice().sort((a, b) => (b.value || 0) - (a.value || 0))

    const topPct = Math.max(0, Math.min(100, Number(ranked[0] ? ranked[0].value : cur.value) || 0))
    hero.innerHTML =
      '<div class="mood-hero">' +
        '<div class="mood-hero-main">' +
          '<div class="mood-hero-title">' +
            '<i class="mood-dot" style="background:' + tone + '"></i>' +
            '<span class="mood-hero-name">' + esc(cur.label || '—') + '</span>' +
            (r.mixed ? '<span class="chip chip-purple">混合态</span>' : '') +
          '</div>' +
          '<div class="mood-hero-meta">' +
            (cur.mixLabel ? '<span>' + esc(cur.mixLabel) + '</span>' : '') +
            '<span>距上次切换 ' + Math.round(r.sinceSwitchMin || 0) + ' 分钟</span>' +
            '<span>下次约 ' + Math.round(r.nextPeriodicMin || 0) + ' 分钟后</span>' +
          '</div>' +
        '</div>' +
        '<div class="mood-hero-gauge">' +
          '<div class="mood-gauge-head"><span>当前强度</span>' +
            '<b class="num">' + topPct.toFixed(1) + '</b></div>' +
          '<div class="mood-gauge-track"><i style="width:' + topPct + '%;background:' + tone + '"></i></div>' +
        '</div>' +
      '</div>'
    // 分组
    const tiers = r.tiers || {}
    const byId = new Map(ranked.map((x) => [x.id, x]))
    const pick = (ids) => (ids || []).map((id) => byId.get(id)).filter(Boolean)
      .sort((a, b) => (b.value || 0) - (a.value || 0))

    const groups = {
      moodBasic: pick(tiers.basic),
      moodComplex: pick(tiers.complex),
      moodModern: pick(tiers.modern),
    }
    // 兜底：没有 tiers 就三等分
    const third = Math.ceil(ranked.length / 3)
    if (!groups.moodBasic.length) groups.moodBasic = ranked.slice(0, third)
    if (!groups.moodComplex.length) groups.moodComplex = ranked.slice(third, third * 2)
    if (!groups.moodModern.length) groups.moodModern = ranked.slice(third * 2)

    for (const [id, list] of Object.entries(groups)) {
      const box = $(id)
      if (!box) continue
      box.innerHTML = list.length ? list.map((m) => {
        const v = m.value || 0
        // 规则：一张图一个色相。情绪统一紫系；疲惫是状态，用黄
        const c = m.id === 'tired' ? 'var(--warn)' : 'rgba(140, 139, 255, 0.9)'
        return '<div class="mood-bar" style="display:flex;align-items:center;gap:10px;padding:4px 0">' +
          '<span style="width:56px;font-size:var(--fs-sm);color:var(--text-secondary);flex:none">' +
            esc(m.label || m.id) + '</span>' +
          '<span style="flex:1;height:6px;background:var(--bg-raised);border-radius:3px;overflow:hidden">' +
            '<span style="display:block;height:100%;width:' + Math.min(100, v) +
            '%;background:' + c + ';border-radius:3px;transition:width 0.5s var(--ease-out)"></span></span>' +
          '<span class="numeric" style="width:32px;text-align:right;font-size:var(--fs-xs);color:var(--text-tertiary)">' +
            v.toFixed(1) + '</span></div>'
      }).join('') : '<div class="empty-state" style="padding:20px 0"><div class="desc">暂无</div></div>'
    }

    $('moodStats').innerHTML =
      '<div class="kv-grid">' +
        '<div class="kv-key">总维度</div><div class="kv-val">' + ranked.length + '</div>' +
        '<div class="kv-key">最强烈</div><div class="kv-val">' +
          (ranked[0] ? esc(ranked[0].label || ranked[0].id) + ' ' + (ranked[0].value || 0).toFixed(1) : '—') + '</div>' +
        '<div class="kv-key">生成时间</div><div class="kv-val">' + esc(r.generateAt || '23:59') + '</div>' +
      '</div>'
  } catch (e) {
    hero.innerHTML = errorHtml(e.message)
  }
}

/* ═══════════════════════════════════════════════════════════════════
   日记页
   ═══════════════════════════════════════════════════════════════════ */

async function loadDiary() {
  const status = $('diaryStatus')
  const body = $('diaryBody')
  status.innerHTML = loadingHtml()
  body.innerHTML = ''
  try {
    const r = await api('/dsh-mood-api/state')
    const count = (r && r.count) || 0
    const unlocked = r && r.unlocked === true
    const unreadable = r && r.diaryUnreadable

    status.innerHTML =
      '<div style="display:flex;gap:20px;flex-wrap:wrap;align-items:center">' +
        '<div class="metric"><div class="metric-value">' + count + '</div><div class="metric-label">已写篇数</div></div>' +
        '<div class="metric"><div class="metric-value" style="font-size:var(--fs-lg)">' +
          esc((r && r.generateAt) || '23:59') + '</div><div class="metric-label">每天生成时间</div></div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          (unreadable ? '<span class="chip chip-danger">文件读取失败</span>' :
           unlocked ? '<span class="chip chip-ok">已解锁</span>' :
           '<span class="chip chip-warn">已锁定</span>') +
          '<span class="chip">加密存储</span>' +
        '</div>' +
      '</div>'

    if (unreadable) {
      body.innerHTML = '<div class="card">' + errorHtml('日记文件读不出来——加密密钥失效或文件被修改，不是没写') + '</div>'
      return
    }
    if (!unlocked) {
      body.innerHTML = '<div class="card">' + emptyHtml(
        '这本日记锁着',
        '日记归AI所有，需要她同意才能查看。已经写了 ' + count + ' 篇，想看就当面问她。',
      ) + '</div>'
      return
    }

    // 已解锁：逐天读取
    body.innerHTML = '<div class="card">' + loadingHtml('读取正文') + '</div>'
    const rows = []
    for (let i = 0; i < 30; i++) {
      const d = new Date()
      d.setDate(d.getDate() - i)
      const ds = d.getFullYear() + '-' +
        String(d.getMonth() + 1).padStart(2, '0') + '-' +
        String(d.getDate()).padStart(2, '0')
      try {
        const rr = await api('/dsh-mood-api/diary?date=' + ds)
        if (rr && rr.ok && rr.text) rows.push({ date: ds, text: rr.text, moodLabel: rr.moodLabel })
      } catch (e) {}
    }

    body.innerHTML = rows.length
      ? '<div class="card" style="display:flex;flex-direction:column;gap:14px">' +
        rows.map((x) =>
          '<div style="padding-bottom:14px;border-bottom:1px solid var(--line-subtle)">' +
            '<div style="display:flex;gap:8px;margin-bottom:8px;align-items:center">' +
              '<span class="chip chip-info">' + esc(x.date) + '</span>' +
              (x.moodLabel ? '<span class="chip">' + esc(x.moodLabel) + '</span>' : '') +
              '<span class="chip">' + (x.text || '').length + ' 字</span>' +
            '</div>' +
            '<div style="font-size:var(--fs-sm);line-height:1.85;color:var(--text-secondary);white-space:pre-wrap">' +
              esc(x.text) + '</div>' +
          '</div>'
        ).join('') + '</div>'
      : '<div class="card">' + emptyHtml('还没有日记正文', '日记在每天 ' + esc((r && r.generateAt) || '23:59') + ' 自动生成') + '</div>'
  } catch (e) {
    status.innerHTML = ''
    body.innerHTML = '<div class="card">' + errorHtml(e.message) + '</div>'
  }
}

/* ═══════════════════════════════════════════════════════════════════
   注入开关（经验卡页 / 记忆页各一个）
   ───────────────────────────────────────────────────────────────────
   这两个开关控制提示词注入里的两个可选小节：
     · inject.withProcedures —— 经验卡检索提示
     · inject.withProfile    —— 偏好类记忆摘要
   默认关闭；关闭时后端**不取数据也不传参**，不占 token。
   ═══════════════════════════════════════════════════════════════════ */

/** 读一处设置值（走后端 settings 接口） */
async function readSetting(key) {
  try {
    const r = await api('/dsh-mind-api/settings')
    if (r && r.values && key in r.values) return r.values[key]
    return undefined
  } catch { return undefined }
}

/** 同步两个开关的勾选状态（进入页面时调用） */
async function syncInjectToggles() {
  try {
    const r = await api('/dsh-mind-api/settings')
    const v = (r && r.values) || {}
    const a = $('injectProcedures')
    const t = $('injectTaste')
    const b = $('injectProfile')
    if (a) a.checked = v['inject.withProcedures'] === true
    if (t) t.checked = v['inject.withTaste'] === true
    if (b) b.checked = v['inject.withProfile'] === true
  } catch { /* 读不到就保持原样 */ }
}

/** 写一个开关并提示 */
async function saveInjectToggle(key, on, label) {
  try {
    const r = await post('/dsh-mind-api/settings', { values: { [key]: !!on } })
    if (r && r.ok === false) throw new Error(r.error || '保存失败')
    toast(label + (on ? '已开启' : '已关闭'), 'ok')
  } catch (e) {
    await syncInjectToggles()
    toast('保存失败：' + (e && e.message ? e.message : e), 'error')
  }
}

/* ═══════════════════════════════════════════════════════════════════
   经验卡页
   ═══════════════════════════════════════════════════════════════════ */

async function loadProc() {
  syncInjectToggles()
  const list = $('procList')
  const inbox = $('procInbox')
  const dir = $('procDir')
  list.innerHTML = loadingHtml()
  try {
    const r = await api('/dsh-mood-api/procedures')
    if (!r) { list.innerHTML = errorHtml('无数据'); return }

    dir.textContent = (r.dir || '').split('\\').pop() || '默认'
    const cards = r.cards || []
    list.innerHTML = cards.length ? cards.map((c) =>
      '<div class="memory-row"><div class="body">' +
        '<div style="font-size:var(--fs-sm);color:var(--text-primary)">' +
          esc(c.name || c.title || c.id || '') + '</div>' +
        (c.symptoms ? '<div class="text" style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-top:3px">' +
          esc(String(c.symptoms).slice(0, 60)) + '</div>' : '') +
      '</div><span class="chip">' + esc(c.status || '卡') + '</span></div>'
    ).join('') : emptyHtml('还没有经验卡', '踩到坑时用右侧收件箱记一句话，收尾会整理成卡')

    const ib = r.inbox
    const lines = Array.isArray(ib) ? ib : ((ib && ib.lines) || [])
    inbox.innerHTML = lines.length
      ? lines.map((l) => '<div style="font-size:var(--fs-xs);color:var(--text-secondary);padding:3px 0">· ' + esc(l) + '</div>').join('')
      : '<div style="color:var(--text-tertiary);font-size:var(--fs-xs);padding:6px 0">收件箱是空的</div>'
  } catch (e) {
    list.innerHTML = errorHtml(e.message)
  }
}

/* ═══════════════════════════════════════════════════════════════════
   品味页
   ═══════════════════════════════════════════════════════════════════ */

async function loadTaste() {
  const prin = $('tastePrinciples')
  const items = $('tasteItems')
  const stats = $('tasteStats')
  prin.innerHTML = loadingHtml()
  loadTasteMems()
  try {
    const r = await api('/dsh-mood-api/taste')
    if (!r) { prin.innerHTML = errorHtml('无数据'); return }

    const p = r.principles || []
    prin.innerHTML = p.length ? p.map((x) =>
      '<div class="memory-row"><div class="body">' +
        '<div style="font-size:var(--fs-sm);color:var(--text-primary);line-height:1.6">' + esc(x.text) + '</div>' +
        (x.why ? '<div style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-top:3px">为什么：' + esc(x.why) + '</div>' : '') +
        (x.unless ? '<div style="font-size:var(--fs-xs);color:var(--text-tertiary)">不适用：' + esc(x.unless) + '</div>' : '') +
        '<div class="meta">' +
          '<span class="chip ' + (x.on === false ? '' : 'chip-ok') + '">' + (x.on === false ? '已停用' : '生效') + '</span>' +
        '</div>' +
      '</div><button class="btn btn-ghost btn-sm" data-del="' + esc(x.id) + '">删</button></div>'
    ).join('') : emptyHtml('还没有原则', '品味是AI自己的偏好，可以在这里告诉她')

    prin.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('删除这条原则？')) return
        try {
          const rr = await post('/dsh-mood-api/taste', { action: 'delPrinciple', id: b.dataset.del })
          if (rr && rr.ok) { toast('已删除', 'ok'); loadTaste() }
          else toast((rr && rr.error) || '失败', 'err')
        } catch (e) { toast(e.message, 'err') }
      }
    })

    const st = r.stats || {}
    stats.textContent = '原则 ' + (st.principlesOn != null ? st.principlesOn : p.length) +
      ' · 条目 ' + (st.items != null ? st.items : (r.items || []).length)

    const it = r.items || []
    items.innerHTML = it.length ? it.slice(0, 40).map((x) =>
      '<div class="memory-row"><div class="body">' +
        '<div class="meta" style="margin-top:0;margin-bottom:4px">' +
          (x.kind ? '<span class="chip">' + esc(x.kind) + '</span>' : '') +
          (x.tags || []).slice(0, 3).map((t) => '<span class="chip">' + esc(t) + '</span>').join('') +
        '</div>' +
        '<div style="font-size:var(--fs-xs);color:var(--text-secondary);line-height:1.6">' +
          esc(x.note || x.said || '') + '</div>' +
      '</div></div>'
    ).join('') : '<div style="color:var(--text-tertiary);font-size:var(--fs-xs);padding:8px">还没有品味条目</div>'
  } catch (e) {
    prin.innerHTML = errorHtml(e.message)
  }
}

async function loadTasteMems() {
  const box = $('tasteMems')
  if (!box) return
  box.innerHTML = loadingHtml()
  try {
    const nodes = ALL_MEM.length ? ALL_MEM :
      ((await api('/dsh-mind-api/graph?limit=400')).nodes || []).filter((n) => n.group !== 'entity')
    const prefer = nodes.filter((n) => n.kind === 'preference' || n.kind === 'profile' || n.kind === 'relation')
    const arr = (prefer.length ? prefer : nodes).slice(0, 30)
    box.innerHTML = arr.length ? arr.map((n) =>
      '<div class="memory-row" data-mem="' + esc(n.id) + '"><div class="body">' +
        '<div class="text">' + esc(String(n.label || '').slice(0, 90)) + '</div>' +
        '<div class="meta"><span class="chip">' +
          '<span class="chip-dot" style="background:' + kindColor(n.kind) + '"></span>' +
          kindLabel(n.kind) + '</span></div>' +
      '</div></div>'
    ).join('') : '<div style="color:var(--text-tertiary);font-size:var(--fs-xs);padding:8px">还没有相关记忆</div>'
    box.querySelectorAll('[data-mem]').forEach((e) => {
      e.onclick = () => {
        const t = nodes.find((x) => x.id === e.dataset.mem)
        if (t) openModal(t)
      }
    })
  } catch (e) {
    box.innerHTML = errorHtml(e.message)
  }
}

/* ═══════════════════════════════════════════════════════════════════
   记忆治理页
   ═══════════════════════════════════════════════════════════════════ */

/* ═══════════════════════════════════════════════════════════════════
   语音页
   ───────────────────────────────────────────────────────────────────
   三块：连接状态（BreezeBlue + SnowLuma 各一）、配置表单、测试按钮。
   配置复用设置页的 schema 渲染，但这里只显示 voice 组。
   ═══════════════════════════════════════════════════════════════════ */

let VOICE_SCHEMA = null
let VOICE_VALUES = {}
let VOICE_DIRTY = new Set()

function loadVoiceView() {
  // 先用现有 schema 立刻渲染，别让"拉模型"卡住整页
  refreshVoiceHealth()
  loadVoiceConfig()
  // 拉到新列表后再刷一次下拉（换过 API 地址时这里才会变）
  refreshVoiceModels().then(() => { if (!VOICE_DIRTY.size) loadVoiceConfig() })
  // 余额进页面就查一次，别让人先点一下才看见
  setTimeout(() => { try { voiceCheckBalance() } catch (e) {} }, 260)
}

/** 按当前配置的 API 地址拉一次模型列表；失败不打扰用户（下拉保留上一次或内置兜底） */
async function refreshVoiceModels() {
  try { await api('/dsh-mind-api/voice/models') } catch (e) { /* 拉不到就继续用旧列表 */ }
}

async function refreshVoiceHealth() {
  const box = $('voiceHealth')
  const chip = $('voiceStateChip')
  if (!box) return
  box.innerHTML = loadingHtml()

  let r = null
  let bal = null
  // 健康检查和余额并行拉，余额失败不影响连接状态展示
  const [healthRes, balRes] = await Promise.all([
    api('/dsh-mind-api/voice/health').catch(() => null),
    api('/dsh-mind-api/voice/balance').catch(() => null),
  ])
  r = healthRes
  bal = balRes

  if (!r || !r.ok) {
    box.innerHTML = errorHtml(r && r.error ? r.error : '读取失败')
    if (chip) chip.textContent = '异常'
    return
  }

  const b = r.breeze || {}
  const sl = r.snowluma || {}
  const rate = r.rate || {}
  const vid = String(b.voiceId || '')
  const hasVoice = b.voiceIdSet !== undefined ? !!b.voiceIdSet : !!vid
  let host = String(b.baseUrl || '')
  try { host = new URL(b.baseUrl).host } catch (e) { /* 地址没填全就原样显示 */ }

  // 余额文案：把后端/中转站的真实情况翻成一句人话
  const balText = (function () {
    if (!bal) return { ok: false, text: '查询失败（后端无响应）' }
    if (bal.ok === false) return { ok: false, text: '查询失败：' + (bal.error || '未知错误') }
    if (bal.supported === undefined) {
      // 旧后端：只有 {ok, balance}
      const raw = bal.balance && (bal.balance.credits ?? bal.balance.balance ?? bal.balance.credit)
      if (raw != null) return { ok: true, text: String(raw) + ' credits' }
      return { ok: false, text: '后端未更新，重启 dsh web 后可见' }
    }
    if (bal.supported === false) {
      let reason = String(bal.reason || '').slice(0, 80)
      try { const j = JSON.parse(bal.reason); reason = j.error || j.detail || reason } catch (e) { /* 非 JSON 就用原文 */ }
      return { ok: false, text: reason ? ('查不到：' + reason) : '该地址未提供余额接口' }
    }
    const src = { relay: '中转站', breeze: 'BreezeBlue', 'one-api': 'one-api', 'openai-billing': 'OpenAI' }[bal.source] || bal.source || ''
    return { ok: true, text: (bal.display || '—') + (src ? ' · ' + src : '') }
  })()

  const rows = [
    {
      name: '语音 API',
      ok: !!(b.configured && hasVoice),
      detail: b.configured
        ? ((hasVoice ? ('音色 ' + vid.slice(0, 16) + (vid.length > 16 ? '…' : '')) : '未填音色 ID') +
           ' · ' + (b.model || '?') + ' · ' + (b.lang || 'zh') +
           (host ? ' · ' + host : '') + (b.boost ? ' · 贴近原声' : ''))
        : '未配置密钥',
    },
    {
      name: 'SnowLuma 网关',
      ok: !!sl.ok,
      detail: sl.ok ? ((sl.userId || '?') + ' ' + (sl.nickname || '')) : '未连接',
    },
    {
      name: '发送目标',
      ok: !!r.target,
      detail: r.target ? ('QQ ' + r.target) : '未知（qq-bridge 没配 ownerQQ）',
    },
    {
      name: '本分钟 / 本小时',
      ok: true,
      detail: (rate.inMinute != null ? rate.inMinute + '/' + rate.maxPerMinute : '—') +
        ' · ' + (rate.inHour != null ? rate.inHour + '/' + rate.maxPerHour : '—'),
    },
    {
      name: '账户余额',
      ok: balText.ok,
      detail: balText.text,
      mono: true,
    },
    {
      name: '今日用量',
      ok: true,
      detail: (r.usage && r.usage.calls)
        ? (r.usage.calls + ' 次合成 · ' + r.usage.chars + ' 字' +
           (r.usage.lastAt ? ' · 最后一次 ' + new Date(r.usage.lastAt).toLocaleTimeString('zh-CN', { hour12: false }) : ''))
        : '今天还没合成过',
    },
  ]

  box.innerHTML = '<div class="kv-grid">' + rows.map((x) =>
    '<div class="kv-key"><span class="dot' + (x.ok ? ' dot-ok' : ' dot-warn') + '"></span>' + esc(x.name) + '</div>' +
    '<div class="kv-val">' + esc(x.detail) + '</div>'
  ).join('') + '</div>'

  if (chip) {
    chip.textContent = b.enabled ? '已启用' : '未启用'
    chip.className = 'chip ' + (b.enabled ? 'chip-ok' : 'chip-warn')
  }
}

async function loadVoiceConfig() {
  const box = $('voiceConfig')
  if (!box) return
  if (!VOICE_SCHEMA) box.innerHTML = loadingHtml()
  try {
    const r = await api('/dsh-mind-api/settings')
    if (!r || !r.schema || !r.schema.voice) {
      box.innerHTML = errorHtml('后端没有返回 voice 配置')
      return
    }
    VOICE_SCHEMA = r.schema.voice
    const draft = Object.fromEntries([...VOICE_DIRTY].map(key => [key, VOICE_VALUES[key]]))
    VOICE_VALUES = { ...r.values, ...draft }
    renderVoiceConfig()
  } catch (e) {
    box.innerHTML = errorHtml(e.message)
  }
}

function renderVoiceConfig() {
  const box = $('voiceConfig')
  if (!box || !VOICE_SCHEMA) return
  const g = VOICE_SCHEMA
  const fields = Object.entries(g.fields || {})

  const ADVANCED = new Set(['proxy', 'maxPerMin', 'maxPerHour'])
  const renderField = ([k, def]) => {
      const key = 'voice.' + k
      const val = VOICE_VALUES[key]
      const dirty = VOICE_DIRTY.has(key)
      return '<div class="field-row' + (dirty ? ' dirty' : '') + '" data-field="' + esc(key) + '">' +
        '<div class="field-main">' +
          '<label class="field-label" for="vf_' + esc(k) + '">' + esc(def.label || k) +
            (dirty ? ' <span class="chip chip-warn" style="font-size:10px">已改</span>' : '') + '</label>' +
          (def.desc ? '<div class="field-desc">' + esc(def.desc) + '</div>' : '') +
        '</div>' +
        '<div class="field-control">' + renderVoiceField(k, def, val) +
          (k === 'model' ? ' <button class="btn btn-ghost btn-sm" id="voiceModelFetch" title="按上面的 API 地址重新拉取模型列表">获取模型</button>' : '') +
        '</div>' +
      '</div>'
  }
  box.innerHTML =
    '<div class="cfg-desc">' + esc(g.desc || '') + '</div>' +
    fields.filter(([k]) => !ADVANCED.has(k)).map(renderField).join('') +
    '<details class="cfg-advanced">' +
      '<summary>高级设置<span class="cfg-adv-hint">代理 · 频率上限</span></summary>' +
      '<div class="cfg-advanced-body">' +
        fields.filter(([k]) => ADVANCED.has(k)).map(renderField).join('') +
      '</div>' +
    '</details>' +
    '<div class="settings-footer">' +
      '<span class="settings-status">' + (VOICE_DIRTY.size ? VOICE_DIRTY.size + ' 项待保存' : '未修改') + '</span>' +
      '<div class="spacer"></div>' +
      '<button class="btn btn-ghost" id="voiceReset">恢复默认</button>' +
      '<button class="btn btn-primary" id="voiceSave">保存</button>' +
    '</div>'

  bindVoiceConfig(box)
}

function renderVoiceField(k, def, val) {
  const id = 'vf_' + k
  if (def.type === 'bool') {
    return '<label class="toggle">' +
      '<input type="checkbox" id="' + id + '" data-vkey="' + esc(k) + '"' + (val ? ' checked' : '') + '>' +
      '<span class="toggle-track"></span></label>'
  }
  if (def.type === 'num') {
    return '<input type="number" class="num-input" id="' + id + '" data-vkey="' + esc(k) + '"' +
      ' value="' + esc(val == null ? (def.def ?? '') : val) + '"' +
      (def.min != null ? ' min="' + def.min + '"' : '') +
      (def.max != null ? ' max="' + def.max + '"' : '') +
      (def.step != null ? ' step="' + def.step + '"' : '') + '>' +
      (def.unit ? ' <span class="unit">' + esc(def.unit) + '</span>' : '')
  }
  if (def.type === 'enum') {
    const opts = def.options || []
    return '<select class="select" id="' + id + '" data-vkey="' + esc(k) + '">' +
      opts.map((o) => '<option value="' + esc(o) + '"' + (String(val) === String(o) ? ' selected' : '') + '>' + esc(o) + '</option>').join('') +
      '</select>'
  }
  return '<input class="input" id="' + id + '" data-vkey="' + esc(k) + '"' +
    (k === 'apiKey' ? ' type="password" autocomplete="off" placeholder="sk-... 或留空用环境变量"' : '') +
    ' value="' + esc(val == null ? '' : val) + '">'
}

function bindVoiceConfig(box) {
  box.querySelectorAll('[data-vkey]').forEach((el) => {
    const k = el.dataset.vkey
    const handler = () => {
      VOICE_VALUES['voice.' + k] = (el.type === 'checkbox') ? el.checked : el.value
      VOICE_DIRTY.add('voice.' + k)
      el.closest('.field-row')?.classList.add('dirty')
      box.querySelector('.settings-status').textContent = VOICE_DIRTY.size + ' 项待保存'
    }
    el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', handler)
  })

  const save = $('voiceSave')
  if (save) save.onclick = saveVoiceConfig
  const reset = $('voiceReset')
  if (reset) reset.onclick = resetVoiceConfig
  const fetchBtn = $('voiceModelFetch')
  if (fetchBtn) fetchBtn.onclick = fetchVoiceModelsManual
}

/** 手动拉模型：优先用表单里当前填的地址/key（还没保存也能试），拉完直接刷新下拉 */
async function fetchVoiceModelsManual() {
  const btn = $('voiceModelFetch')
  const old = btn ? btn.textContent : ''
  if (btn) { btn.disabled = true; btn.textContent = '拉取中…' }
  const q = []
  const baseUrl = String(VOICE_VALUES['voice.baseUrl'] || '').trim()
  const apiKey = String(VOICE_VALUES['voice.apiKey'] || '').trim()
  if (baseUrl) q.push('baseUrl=' + encodeURIComponent(baseUrl))
  if (apiKey) q.push('apiKey=' + encodeURIComponent(apiKey))
  try {
    const r = await api('/dsh-mind-api/voice/models' + (q.length ? ('?' + q.join('&')) : ''))
    const list = (r && r.models) || []
    if (r && r.ok && r.source === 'api') toast('拉到 ' + list.length + ' 个模型', 'ok')
    else toast('没拉到模型（已回退内置 ' + list.length + ' 个）—— 检查 API 地址 / key / 代理', 'error')
    await loadVoiceConfig()
  } catch (e) {
    toast('拉取失败：' + ((e && e.message) || e), 'error')
  } finally {
    const again = $('voiceModelFetch')
    if (again) { again.disabled = false; again.textContent = old || '获取模型' }
  }
}

async function saveVoiceConfig() {
  if (!VOICE_DIRTY.size) return
  const patch = {}
  for (const key of VOICE_DIRTY) {
    patch[key] = VOICE_VALUES[key]
  }
  try {
    const r = await post('/dsh-mind-api/settings', { values: patch })
    if (r && r.ok === false) { toast('保存失败：' + (r.error || ''), 'error'); return }
    toast('已保存 ' + Object.keys(patch).length + ' 项', 'ok')
    VOICE_DIRTY.clear()
    // 地址或 key 变了，模型列表要跟着新地址重拉；不阻塞表单刷新
    refreshVoiceModels().then(() => { loadVoiceConfig(); refreshVoiceHealth() })
    loadVoiceConfig()
    refreshVoiceHealth()
  } catch (e) { toast('保存失败：' + e.message, 'error') }
}

async function resetVoiceConfig() {
  if (!confirm('将语音设置恢复默认值？')) return
  try {
    await post('/dsh-mind-api/settings/reset', { group: 'voice' })
    VOICE_DIRTY.clear()
    toast('已恢复默认', 'ok')
    loadVoiceConfig()
  } catch (e) { toast('重置失败：' + e.message, 'error') }
}

async function voiceTestSynth() {
  const box = $('voiceTestResult')
  const text = ($('voiceTestText') && $('voiceTestText').value || '').trim()
  if (!text) { toast('先填测试文本', 'error'); return }
  box.innerHTML = loadingHtml('合成中（约 2-5 秒）…')
  try {
    const r = await post('/dsh-mind-api/voice/test', { text })
    if (!r || !r.ok) {
      box.innerHTML = '<div class="chip chip-warn">失败</div> <span style="color:var(--text-secondary)">' + esc(r && r.error || '未知') + '</span>'
      return
    }
    box.innerHTML = '<div class="chip chip-ok">合成成功</div> ' +
      '<span style="color:var(--text-secondary)">' +
      Math.round(r.bytes / 1024) + ' KB · ' + r.ms + 'ms · ' + esc(r.contentType || '') +
      '</span>'
  } catch (e) {
    box.innerHTML = '<div class="chip chip-warn">失败</div> <span>' + esc(e.message) + '</span>'
  }
}

async function voiceTestSend() {
  const box = $('voiceTestResult')
  const text = ($('voiceTestText') && $('voiceTestText').value || '').trim()
  if (!text) { toast('先填测试文本', 'error'); return }
  box.innerHTML = loadingHtml('合成并发送中…')
  try {
    const r = await post('/dsh-mind-api/voice/send', { text })
    if (!r || !r.ok) {
      box.innerHTML = '<div class="chip chip-warn">失败</div> <span style="color:var(--text-secondary)">' + esc(r && r.error || '未知') + '</span>'
      return
    }
    box.innerHTML = '<div class="chip chip-ok">已发送</div> ' +
      '<span style="color:var(--text-secondary)">→ QQ ' + esc(String(r.to)) +
      ' · ' + Math.round(r.bytes / 1024) + ' KB · messageId=' + esc(String(r.messageId ?? '?')) + '</span>'
  } catch (e) {
    box.innerHTML = '<div class="chip chip-warn">失败</div> <span>' + esc(e.message) + '</span>'
  }
}

async function voiceCheckBalance() {
  const box = $('voiceBalanceBox') || $('voiceTestResult')
  if (!box) return
  box.innerHTML = loadingHtml('查询中…')
  try {
    const r = await api('/dsh-mind-api/voice/balance')
    if (!r || !r.ok) {
      box.innerHTML = '<div class="chip chip-warn">失败</div> <span>' + esc((r && r.error) || '未知错误') + '</span>'
      return
    }
    // 旧后端还没重启时没有 supported 字段，别显示成"余额 —"
    if (r.supported === undefined) {
      box.innerHTML = '<div class="chip chip-warn">后端未更新</div> <span>重启 dsh web 后这里会显示余额查询结果。</span>'
      return
    }
    // 服务商不提供余额接口（很多自建中转站只有 /v1/models 和 TTS）
    if (r.supported === false) {
      const tried = (r.tried || []).map((t) => (t.path || '') + ' → ' + (t.status || 0)).join('　')
      const reason = r.reason ? String(r.reason).slice(0, 160) : ''
      const hint = r.hint || '已试过的接口都在下面，都是 404/401。'
      box.innerHTML =
        '<div class="chip chip-warn">查不到余额</div> ' +
        '<div class="kv-grid" style="margin-top:8px">' +
          '<div class="kv-key">服务端返回</div><div class="kv-val">' + esc(reason || '—') + '</div>' +
          '<div class="kv-key">说明</div><div class="kv-val">' + esc(hint) + '</div>' +
          '<div class="kv-key">已尝试</div><div class="kv-val">' + esc(tried || '—') + '</div>' +
        '</div>'
      return
    }
    const srcName = { breeze: 'BreezeBlue', 'one-api': 'one-api / new-api', 'openai-billing': 'OpenAI 计费接口' }[r.source] || r.source || ''
    box.innerHTML =
      '<div class="kv-grid">' +
        '<div class="kv-key"><span class="dot dot-ok"></span>账户余额</div>' +
        '<div class="kv-val">' + esc(r.display || '—') + '</div>' +
        '<div class="kv-key">来源</div>' +
        '<div class="kv-val">' + esc(srcName) + '</div>' +
      '</div>'
  } catch (e) {
    box.innerHTML = '<div class="chip chip-warn">失败</div> <span>' + esc(e.message) + '</span>'
  }
}

function loadMemView() {
  syncInjectToggles()
  refreshMemList()
  loadMemRecent()
  loadMemAudit()
}

async function refreshMemList(offset = 0) {
  const request = ++memRequest
  const box = $('memList'), pages = $('memPages'), sel = $('memKind')
  const args = new URLSearchParams({ q: $('memSearch').value.trim(), kind: sel.value, sort: $('memSort').value, offset, limit: 30 })
  pages.replaceChildren()
  box.innerHTML = loadingHtml()
  try {
    const data = await api('/dsh-mind-api/memory/list?' + args)
    if (request !== memRequest) return
    const { items, kinds, total, limit } = data
    if (offset && offset >= total) return refreshMemList(0)
    const selected = sel.value
    sel.replaceChildren(new Option('全部类型', ''))
    for (const kind of kinds) sel.add(new Option(kindLabel(kind), kind))
    sel.value = selected
    $('memCount').textContent = total ? `${offset + 1}–${offset + items.length} / ${total} 条` : '0 条'
    box.innerHTML = items.map((m, i) => `
      <button class="memory-row" data-mem="${esc(m.id)}" style="--kc:${kindColor(m.kind)}">
        <span class="body"><span class="meta"><span class="type-tag"><i class="chip-dot"></i>${esc(kindLabel(m.kind))}</span>
        <time>${relTime(m.ts)}</time>${m.confirmed ? '<span class="confirmed">已确认</span>' : m.isInference ? '<span>推断</span>' : ''}</span>
        <span class="text">${esc(m.label)}</span><span class="byline">${esc(m.source)} · 访问 ${m.accessCount} 次</span></span>
        <span class="weight" title="重要度"><b>${Math.round(100 * m.importance)}%</b><span><i style="width:${100 * m.importance}%"></i></span></span>
      </button>`).join('') || emptyHtml('没有符合条件的记忆', '可更换关键词或清除筛选条件')
    box.querySelectorAll('[data-mem]').forEach((row, i) => { row.onclick = () => openModal(items[i]) })
    if (total > limit) {
      pages.innerHTML = `<button class="btn btn-ghost" ${!offset ? 'disabled' : ''}>上一页</button>
        <span>第 ${1 + Math.floor(offset / limit)} / ${Math.ceil(total / limit)} 页</span>
        <button class="btn btn-ghost" ${offset + limit >= total ? 'disabled' : ''}>下一页</button>`
      pages.querySelectorAll('button').forEach((btn, i) => { btn.onclick = () => {
        refreshMemList(offset + (i ? limit : -limit))
        $('view-mem').scrollTop = 0
      } })
    }
  } catch (e) {
    if (request !== memRequest) return
    $('memCount').textContent = '—'
    box.innerHTML = errorHtml(e.message, '重试')
    box.querySelector('button').onclick = () => refreshMemList(offset)
  }
}

async function doMemQuery() {
  const request = ++queryRequest
  const q = $('memQuery').value.trim(), box = $('memHits')
  if (!q) { box.replaceChildren(); $('memQuery').focus(); return }
  box.innerHTML = loadingHtml('检索中')
  try {
    const result = await api('/dsh-mind-api/query?q=' + encodeURIComponent(q))
    if (request !== queryRequest) return
    const hits = result?.hits || []
    box.innerHTML = hits.map(h => `<button class="memory-row" data-mem="${esc(h.id)}"><span class="body">
      <span class="meta">${esc(kindLabel(h.kind))}<strong>综合 ${h.score.toFixed(3)}</strong></span>
      <span class="text">${esc(h.text)}</span><span class="byline">关键词 ${h.why?.keyword ?? '—'} · 语义 ${h.why?.semantic ?? '—'} · 余弦 ${h.why?.cos ?? '—'}</span>
      </span></button>`).join('') || emptyHtml('未召回相关记忆', '试试更短的关键词或同义词')
    box.querySelectorAll('[data-mem]').forEach((el, i) => {
      const h = hits[i]
      el.onclick = () => openModal({ ...h, label: h.text, ts: h.created_at })
    })
  } catch (e) { if (request === queryRequest) box.innerHTML = errorHtml(e.message) }
}

async function loadMemRecent() {
  const box = $('memRecent')
  if (!box) return
  try {
    const r = await api('/dsh-mind-api/recent')
    const items = ((r && r.items) || []).slice(0, 12)
    box.innerHTML = items.length ? items.map((m) =>
      '<div class="memory-row"><div class="body">' +
        '<div class="text" style="font-size:var(--fs-xs)">' + esc(String(m.text || '').slice(0, 80)) + '</div>' +
      '</div><span class="chip">' + relTime(m.created_at) + '</span></div>'
    ).join('') : '<div style="color:var(--text-tertiary);font-size:var(--fs-xs);padding:8px">还没有记忆</div>'
  } catch (e) {
    box.innerHTML = errorHtml(e.message)
  }
}

async function loadMemAudit() {
  const box = $('memAudit')
  if (!box) return
  try {
    const r = await api('/dsh-mind-api/audit')
    const items = ((r && r.items) || []).slice(0, 15)
    box.innerHTML = items.length ? items.map((a) =>
      '<div class="memory-row"><div class="body">' +
        '<div class="meta" style="margin-top:0;margin-bottom:3px">' +
          '<span class="chip ' + (String(a.action || '').includes('purge') ? 'chip-danger' : '') + '">' +
            esc(a.action) + '</span>' +
          '<span class="chip">' + relTime(a.t) + '</span>' +
        '</div>' +
        '<div style="font-size:var(--fs-xs);color:var(--text-tertiary)">' +
          esc(String(a.target || '').slice(0, 60)) + '</div>' +
      '</div></div>'
    ).join('') : '<div style="color:var(--text-tertiary);font-size:var(--fs-xs);padding:8px">暂无记录</div>'
  } catch (e) {
    box.innerHTML = errorHtml(e.message)
  }
}

/* ═══════════════════════════════════════════════════════════════════
   睡眠页
   ═══════════════════════════════════════════════════════════════════ */

/* ═══════════════════════════════════════════════════════════════════
   睡眠页 —— 状态机 + 疲惫值可视化
   ───────────────────────────────────────────────────────────────────
   数据来源：/dsh-mind-api/state（唯一真相）
   本地只做两件事：① 采样缓存用于画曲线 ② 定时重绘
   数值本身永远由服务端按真实经过时间补算
   ═══════════════════════════════════════════════════════════════════ */

const FATIGUE_KEY = 'dsh-mind-fatigue-samples-v1'

function readSamples() {
  try {
    const a = JSON.parse(localStorage.getItem(FATIGUE_KEY) || '[]')
    return Array.isArray(a) ? a : []
  } catch (e) { return [] }
}

function pushSample(v) {
  if (typeof v !== 'number' || !isFinite(v)) return readSamples()
  const a = readSamples()
  const now = Date.now()
  const last = a[a.length - 1]
  // 60 秒内且变化 < 0.6 不重复记录（避免曲线抖成锯齿）
  if (last && Math.abs(now - last.t) < 60000 && Math.abs(last.v - v) < 0.6) return a
  a.push({ t: now, v: Math.round(v * 10) / 10 })
  const cutoff = now - 12 * 3600000
  const kept = a.filter((x) => x.t >= cutoff).slice(-200)
  try { localStorage.setItem(FATIGUE_KEY, JSON.stringify(kept)) } catch (e) {}
  return kept
}

const SLEEP_TONE = {
  awake:      { color: '#B8F34A', label: '清醒',    desc: '正常活动，会回复消息' },
  preparing:  { color: '#E8C06A', label: '准备入睡', desc: '困意明显，正在过渡到睡眠' },
  sleeping:   { color: '#A77BFF', label: '沉睡中',  desc: '正在睡眠，疲惫值恢复中' },
  recovering: { color: '#6F86FF', label: '将醒',    desc: '逐渐恢复清醒，即将回到活动' },
}

function fmtDur(ms) {
  if (ms == null || ms < 0) return '—'
  const m = Math.floor(ms / 60000)
  if (m < 60) return m + ' 分钟'
  const h = Math.floor(m / 60)
  const mm = m % 60
  return h + ' 小时' + (mm ? ' ' + mm + ' 分' : '')
}

function fmtIn(ms) {
  if (ms == null) return '—'
  if (ms <= 0) return '现在'
  const m = Math.round(ms / 60000)
  if (m < 60) return m + ' 分钟后'
  const h = Math.floor(m / 60)
  const mm = m % 60
  return h + ' 小时' + (mm ? ' ' + mm + ' 分' : '') + '后'
}

function timeOf(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}

let sleepTimerId = null

function loadSleepView() {
  loadSleepState()
  loadSleepSchedule()
  loadSleepHistory()
  if (sleepTimerId) clearInterval(sleepTimerId)
  sleepTimerId = setInterval(() => {
    if (currentView === 'sleep') loadSleepState()
  }, 20000)
}

/* ───────────── 主渲染 ───────────── */

async function loadSleepState() {
  let r = null
  try {
    r = await api('/dsh-mind-api/state')
  } catch (e) {
    const nm = $('sleepStateName')
    if (nm) { nm.textContent = '读取失败'; nm.style.color = 'var(--danger)' }
    const ds = $('sleepStateDesc')
    if (ds) ds.textContent = e.message
    return
  }
  if (!r) return

  const s = r.sleep || {}
  const tone = SLEEP_TONE[s.state] || SLEEP_TONE.awake
  const fat = typeof r.fatigue === 'number' ? r.fatigue : (s.fatigue || 0)
  const v = r.sleepVerdict || {}
  const TH = r.thresholds || {}

  /* ① 状态卡 */
  $('sleepStateName').textContent = tone.label
  $('sleepStateName').style.color = tone.color
  $('sleepStateDesc').textContent = tone.desc

  const orb = $('sleepOrb')
  if (orb) {
    orb.style.setProperty('--state-color', tone.color)
    orb.style.boxShadow = 'inset 0 0 0 1px ' + tone.color + '55'
    const a = orb.querySelector('.orb-glow')
    if (!a) {
      const g = document.createElement('span')
      g.className = 'orb-glow'
      g.style.cssText = 'position:absolute;inset:-7px;border-radius:50%;filter:blur(9px);opacity:0.3;' +
        'background:' + tone.color + ';animation:orb-breathe 3.6s ease-in-out infinite'
      orb.appendChild(g)
    } else {
      a.style.background = tone.color
    }
  }
  $('sleepOrbDot').style.background = tone.color

  const stateElapsed = s.stateElapsedMs || (Date.now() - (s.since || Date.now()))
  const sleptMs = s.sleptMs && s.sleptMs > 0 ? s.sleptMs : null

  $('sleepTiming').innerHTML =
    '<div><div class="k">状态开始</div><div class="v">' + timeOf(s.since) + '</div></div>' +
    '<div><div class="k">已持续</div><div class="v">' + esc(fmtDur(stateElapsed)) + '</div></div>' +
    (sleptMs ? '<div><div class="k">本段睡眠</div><div class="v">' + esc(fmtDur(sleptMs)) + '</div></div>' : '') +
    '<div><div class="k">下次变化</div><div class="v">' + esc(nextChangeText(s, v, TH)) + '</div></div>'

  $('sleepReason').innerHTML = buildReasonText(s, v, TH, fat)

  /* ② 疲惫值卡 */
  const samples = pushSample(fat)
  renderFatigue(fat, samples, s, v, TH)

  /* ③ 时间轴 */
  renderTimeline(s)

  /* ④ 顶部统计同步（同一数据源）*/
  const topFat = $('statFat')
  if (topFat) topFat.textContent = Math.round(fat)
  const topSleep = $('statSleep')
  if (topSleep) {
    topSleep.textContent = tone.label
    topSleep.style.color = s.state === 'awake' ? 'var(--text-primary)' : tone.color
  }
}

function nextChangeText(s, v, TH) {
  const MIN = 60000
  // ⚠️ 必须用服务端的 sleptMs（真实睡了多久），
  //    不是 now - since（那是"本次状态开始时"的粗略值）。
  const elapsed = (typeof s.sleptMs === 'number' && s.sleptMs > 0)
    ? s.sleptMs
    : (Date.now() - (s.sleepSessionStartedAt || s.since || Date.now()))
  if (s.state === 'awake') {
    if (v.sleep && v.sleep.nextWindowInMs != null) {
      return '约 ' + fmtIn(v.sleep.nextWindowInMs) + ' 进入睡眠窗口'
    }
    return '等待疲惫值累积'
  }
  if (s.state === 'preparing') {
    const need = (TH.preparingMinMs || 15 * MIN)
    const left = Math.max(0, need - elapsed)
    return left > 0 ? fmtIn(left) + ' 进入沉睡' : '即将进入沉睡'
  }
  if (s.state === 'sleeping') {
    if (v.wake && v.wake.yes) return '即将转为将醒'
    const minNeed = (TH.minSleepMs || 45 * MIN)
    const normalNeed = (TH.normalSleepMs || 90 * MIN)
    // elapsed = 本段睡眠已持续时间（来自服务端 sleptMs，实时）
    const leftMin = Math.max(0, minNeed - elapsed)
    const leftNormal = Math.max(0, normalNeed - elapsed)
    if (leftMin > 0) {
      return '还需 ' + fmtDur(leftMin) + ' 达最短睡眠，再 ' +
        fmtDur(leftNormal) + ' 达常规时长（按疲惫恢复也可能提前醒）'
    }
    if (leftNormal > 0) {
      return '已达最短睡眠，还需 ' + fmtDur(leftNormal) +
        ' 达常规时长；期间疲惫降到阈值也会醒'
    }
    return '已满足常规睡眠时长，等疲惫恢复或作息窗口结束'
  }
  if (s.state === 'recovering') {
    const max = TH.recoveringMaxMs || 40 * MIN
    const left = Math.max(0, max - elapsed)
    return left > 0 ? fmtIn(left) + ' 回到清醒' : '立即回到清醒'
  }
  return '—'
}

function buildReasonText(s, v, TH, fat) {
  const MIN = 60000
  const parts = []
  if (s.state === 'awake') {
    parts.push('<b>为什么清醒：</b>' + esc((v.sleep && v.sleep.why) || '—'))
    if (v.sleep && v.sleep.nextWindowInMs != null) {
      parts.push('<b>下次建议休息：</b>' + esc(fmtIn(v.sleep.nextWindowInMs)))
    }
  } else if (s.state === 'preparing') {
    parts.push('<b>为什么准备入睡：</b>' + esc(s.reason || '疲惫值达到入睡条件'))
  } else if (s.state === 'sleeping') {
    parts.push('<b>为什么沉睡：</b>' + esc(s.reason || '已进入睡眠'))
    if (v.wake) parts.push('<b>醒来条件：</b>' + esc(v.wake.why))
  } else if (s.state === 'recovering') {
    parts.push('<b>为什么将醒：</b>' + esc(s.reason || '已满足醒来条件'))
    const left = Math.max(0, (TH.recoveringMaxMs || 40 * MIN) - (s.stateElapsedMs || 0))
    parts.push('<b>还需：</b>' + esc(fmtIn(left)) + '回到清醒')
  }
  if (s.manualOverride) {
    const o = s.manualOverride
    parts.push('<b>手动覆盖：</b>' + (o.kind === 'sleep' ? '去睡' : '叫醒') +
      '，' + esc(fmtIn((o.until || 0) - Date.now())) + '恢复自动判断')
  }
  parts.push('<b>疲惫值</b> ' + Math.round(fat) + ' / 100')
  return parts.join('<br>')
}

function renderFatigue(fat, samples, s, v, TH) {
  const col = fat >= 70 ? 'var(--danger)' : (fat >= 45 ? 'var(--warn)' : 'var(--ok)')

  const num = $('fatigueNum')
  num.textContent = Math.round(fat)
  num.style.color = col

  const lv = $('fatigueLevel')
  lv.textContent = fat >= 85 ? '极度疲惫'
    : (fat >= 70 ? '很累' : (fat >= 45 ? '有些困' : (fat >= 20 ? '状态良好' : '精力充足')))
  lv.className = 'fatigue-trend ' + (fat >= 45 ? 'up' : 'down')

  // 趋势
  let trendTxt = '→ 平稳'
  let trendCls = ''
  if (samples.length >= 2) {
    const dv = samples[samples.length - 1].v - samples[0].v
    const dt = (samples[samples.length - 1].t - samples[0].t) / 3600000
    if (dv > 1.2) { trendTxt = '↑ 上升中'; trendCls = 'chip-warn' }
    else if (dv < -1.2) { trendTxt = '↓ 恢复中'; trendCls = 'chip-ok' }
  }
  $('fatigueTrendChip').textContent = trendTxt
  $('fatigueTrendChip').className = 'chip ' + trendCls

  renderFatigueChart(samples, col)

  const rows = []
  if (s.state === 'awake') {
    const TH_SLEEP = 70
    const need = TH_SLEEP - fat
    if (need > 0) {
      rows.push(['距入睡阈值', '还需 ' + need.toFixed(1) + ' 点'])
      rows.push(['预计入睡', '约 ' + fmtIn((need / 6) * 3600000) + '（按当前速率）'])
    } else {
      rows.push(['已达阈值', '可进入准备入睡'])
    }
    if (v.sleep && v.sleep.nextWindowInMs != null) {
      rows.push(['下一个窗口', fmtIn(v.sleep.nextWindowInMs)])
    }
  } else if (s.state === 'sleeping') {
    rows.push(['恢复速度', (s.sleptMs && s.sleptMs < 5400000 ? '较快（深睡期）' : '逐渐放缓')])
    rows.push(['预计醒来', nextChangeText(s, v, TH)])
  } else if (s.state === 'recovering') {
    rows.push(['即将清醒', '疲惫值已降至 ' + Math.round(fat)])
  } else {
    rows.push(['过渡中', s.reason || '准备入睡'])
  }

  $('fatigueOutlook').innerHTML = rows.map(function (kv) {
    return '<div class="row"><span class="k">' + esc(kv[0]) + '</span>' +
      '<span class="v">' + esc(kv[1]) + '</span></div>'
  }).join('')

  $('fatigueUpdated').textContent = '更新于 ' + timeOf(s.fatigueAt || Date.now())
}

function renderFatigueChart(samples, color) {
  const box = $('fatigueChart')
  if (!box) return
  const W = box.clientWidth || 240
  const H = 72
  const pad = 6

  if (samples.length < 2) {
    box.innerHTML = '<div style="height:100%;display:flex;align-items:center;justify-content:center;' +
      'font-size:10.5px;color:var(--text-tertiary)">数据积累中</div>'
    return
  }

  const t0 = samples[0].t
  const t1 = samples[samples.length - 1].t
  const span = Math.max(1, t1 - t0)
  const pts = samples.map(function (x) {
    const px = pad + ((x.t - t0) / span) * (W - pad * 2)
    const py = H - pad - (x.v / 100) * (H - pad * 2)
    return [px, py]
  })

  let d = ''
  for (let i = 0; i < pts.length; i++) {
    d += (i === 0 ? 'M' : 'L') + pts[i][0].toFixed(1) + ' ' + pts[i][1].toFixed(1)
  }
  const base = H - pad
  const areaD = d + ' L' + pts[pts.length - 1][0].toFixed(1) + ' ' + base +
    ' L' + pts[0][0].toFixed(1) + ' ' + base + ' Z'

  const thrY = base - 0.7 * (H - pad * 2)

  box.innerHTML =
    '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' +
      '<defs><linearGradient id="fgrad" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="' + color + '" stop-opacity="0.24"/>' +
        '<stop offset="100%" stop-color="' + color + '" stop-opacity="0"/>' +
      '</linearGradient></defs>' +
      '<line x1="' + pad + '" y1="' + thrY + '" x2="' + (W - pad) + '" y2="' + thrY + '" ' +
        'stroke="var(--warn)" stroke-width="1" stroke-dasharray="3 3" opacity="0.45"/>' +
      '<path d="' + areaD + '" fill="url(#fgrad)"/>' +
      '<path d="' + d + '" stroke="' + color + '" stroke-width="1.6" fill="none" ' +
        'stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
    '</svg>'
}

function renderTimeline(s) {
  const box = $('sleepTimeline')
  const legend = $('timelineLegend')
  const chip = $('timelineDate')
  if (!box) return

  const now = new Date()
  if (chip) chip.textContent = (now.getMonth() + 1) + '月' + now.getDate() + '日'

  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const dayMs = 86400000
  const nowMs = Date.now()
  const pos = function (t) { return ((t - startOfDay) / dayMs) * 100 }

  // 作息窗口（背景）
  const windows = (s.schedule && s.schedule.windows) || []
  const segs = []
  for (const w of windows) {
    if (w.enabled === false) continue
    const a = String(w.start || '').split(':').map(Number)
    const b = String(w.end || '').split(':').map(Number)
    if (!isFinite(a[0]) || !isFinite(b[0])) continue
    let sa = startOfDay + (a[0] * 60 + (a[1] || 0)) * 60000
    let sb = startOfDay + (b[0] * 60 + (b[1] || 0)) * 60000
    const cross = sb <= sa
    if (cross) sb += dayMs

    const color = w.type === 'nap' ? 'rgba(232,192,106,0.30)' : 'rgba(111,134,255,0.26)'
    // 前半段（今天内）
    const f1 = Math.max(0, pos(sa))
    const t1 = Math.min(100, pos(sb))
    if (t1 > f1) segs.push('<div class="timeline-seg" style="left:' + f1 + '%;width:' + (t1 - f1) + '%;background:' + color + '"></div>')
    // 跨午夜的后半段（次日 0 点后）
    if (cross) {
      const t2 = Math.max(0, pos(sb - dayMs))
      if (t2 > 0) segs.push('<div class="timeline-seg" style="left:0%;width:' + t2 + '%;background:' + color + '"></div>')
    }
  }

  // 今天真实状态段（从 history 重建）
  const hist = (s.history || []).slice().reverse()   // 时间正序
  const bars = []
  let cur = null
  for (const h of hist) {
    if (h.kind !== 'transition' || !h.to) continue
    if (cur) {
      const from = Math.max(0, pos(cur.t))
      const to = Math.min(100, pos(h.at))
      if (to > from) {
        const c = (SLEEP_TONE[cur.to] || SLEEP_TONE.awake).color
        bars.push('<div class="timeline-seg" style="left:' + from + '%;width:' + (to - from) +
          '%;background:' + c + ';opacity:0.5;top:calc(50% + 10px);height:4px"></div>')
      }
    }
    cur = { t: h.at, to: h.to }
  }
  if (cur) {
    const from = Math.max(0, pos(cur.t))
    const to = Math.min(100, pos(nowMs))
    if (to > from) {
      const c = (SLEEP_TONE[cur.to] || SLEEP_TONE.awake).color
      bars.push('<div class="timeline-seg" style="left:' + from + '%;width:' + (to - from) +
        '%;background:' + c + ';opacity:0.5;top:calc(50% + 10px);height:4px"></div>')
    }
  }

  let ticks = ''
  for (let h = 0; h <= 24; h += 6) {
    const p = (h / 24) * 100
    ticks += '<div class="timeline-mark" style="left:' + p + '%;opacity:0.22"></div>' +
      '<div class="timeline-label" style="left:' + p + '%;top:calc(50% + 16px)">' +
      String(h).padStart(2, '0') + ':00</div>'
  }

  box.innerHTML = '<div class="timeline-track"></div>' + segs.join('') + bars.join('') + ticks +
    '<div class="timeline-now" style="left:' + pos(nowMs) + '%"></div>'

  if (legend) {
    legend.innerHTML =
      '<span class="item"><span class="sw" style="background:rgba(111,134,255,0.5)"></span>夜间窗口</span>' +
      '<span class="item"><span class="sw" style="background:rgba(232,192,106,0.5)"></span>午睡窗口</span>' +
      '<span class="item"><span class="sw" style="background:var(--accent-lime)"></span>当前时刻</span>'
  }
}

/* ───────────── 作息表 ───────────── */

async function loadSleepSchedule() {
  const box = $('sleepSchedule')
  if (!box) return

  let r = null
  try { r = await api('/dsh-mind-api/sleep/schedule') } catch (e) {
    box.innerHTML = errorHtml(e.message)
    return
  }

  const cfg = (r && r.schedule) || {}
  const wins = cfg.windows || []
  $('schedAuto').checked = cfg.auto !== false
  $('schedFixed').checked = cfg.preferFixedTime === true

  // 冲突检测
  function toMin(s) {
    const a = String(s || '').split(':').map(Number)
    if (!isFinite(a[0])) return null
    return a[0] * 60 + (a[1] || 0)
  }
  const conflicts = []
  for (let i = 0; i < wins.length; i++) {
    if (wins[i].enabled === false) continue
    const a = toMin(wins[i].start), b = toMin(wins[i].end)
    if (a == null || b == null) continue
    for (let j = i + 1; j < wins.length; j++) {
      if (wins[j].enabled === false) continue
      const c = toMin(wins[j].start), d = toMin(wins[j].end)
      if (c == null || d == null) continue
      if (Math.max(a, c) < Math.min(b, d)) {
        conflicts.push('「' + (wins[i].name || '时段') + '」与「' + (wins[j].name || '时段') + '」重叠')
      }
    }
  }
  $('schedConflict').innerHTML = conflicts.length
    ? conflicts.map(function (c) { return '⚠ ' + esc(c) }).join('<br>')
    : ''

  box.innerHTML = wins.map(function (w, i) {
    return '<div class="sched-row' + (conflicts.length ? ' conflict' : '') + '">' +
      '<input type="checkbox" class="wEn" data-i="' + i + '" ' + (w.enabled ? 'checked' : '') +
        ' style="width:auto;accent-color:var(--accent-blue);flex-shrink:0">' +
      '<input class="sched-name wFld" data-i="' + i + '" data-f="name" value="' + esc(w.name || '') + '">' +
      '<input type="time" class="sched-time wFld" data-i="' + i + '" data-f="start" value="' + esc(w.start || '') + '">' +
      '<span style="font-size:10px;color:var(--text-disabled)">→</span>' +
      '<input type="time" class="sched-time wFld" data-i="' + i + '" data-f="end" value="' + esc(w.end || '') + '">' +
      '<button class="btn btn-danger btn-sm" data-rm="' + i + '" ' +
        'style="padding:0 6px;height:22px;min-width:22px;font-size:13px;line-height:1">×</button>' +
      '</div>'
  }).join('') +
    '<div style="font-size:10.5px;color:var(--text-tertiary);margin-top:8px;line-height:1.7">' +
      '跨午夜写 23:30 → 08:30。一天可有多段（夜间 + 午睡）。</div>'

  function collect() {
    const byIdx = new Map()
    box.querySelectorAll('.wFld').forEach(function (el) {
      const i = Number(el.dataset.i)
      if (!byIdx.has(i)) byIdx.set(i, {})
      byIdx.get(i)[el.dataset.f] = el.value
    })
    box.querySelectorAll('.wEn').forEach(function (el) {
      const i = Number(el.dataset.i)
      if (!byIdx.has(i)) byIdx.set(i, {})
      byIdx.get(i).enabled = el.checked
    })
    return [...byIdx.entries()].sort(function (a, b) { return a[0] - b[0] })
      .map(function (e, idx) {
        const w = e[1]
        return {
          name: w.name || '时段',
          start: w.start || '23:00',
          end: w.end || '07:00',
          type: idx === 0 ? 'night' : 'nap',
          enabled: w.enabled !== false,
        }
      })
  }

  async function save() {
    try {
      const rr = await post('/dsh-mind-api/sleep/schedule', {
        auto: $('schedAuto').checked,
        preferFixedTime: $('schedFixed').checked,
        windows: collect(),
      })
      if (rr && rr.ok) {
        toast('作息已保存', 'ok')
        loadSleepSchedule()
        loadSleepState()
        loadSleepHistory()
      } else {
        toast((rr && rr.error) || '保存失败', 'err')
      }
    } catch (e) { toast(e.message, 'err') }
  }

  box.querySelectorAll('.wFld').forEach(function (el) { el.addEventListener('change', save) })
  box.querySelectorAll('.wEn').forEach(function (el) { el.addEventListener('change', save) })
  box.querySelectorAll('[data-rm]').forEach(function (b) {
    b.onclick = function () {
      const cur = wins.slice()
      cur.splice(Number(b.dataset.rm), 1)
      post('/dsh-mind-api/sleep/schedule', {
        auto: $('schedAuto').checked,
        preferFixedTime: $('schedFixed').checked,
        windows: cur,
      }).then(function () { loadSleepSchedule(); loadSleepState() })
        .catch(function (e) { toast(e.message, 'err') })
    }
  })
}

/* ───────────── 判断记录 ───────────── */

async function loadSleepHistory() {
  const box = $('sleepHistory')
  if (!box) return
  try {
    const r = await api('/dsh-mind-api/sleep/history')
    const items = (r && r.items) || []
    if (!items.length) {
      box.innerHTML = '<div style="color:var(--text-tertiary);font-size:var(--fs-xs);padding:10px">' +
        '还没有状态记录，状态变化后会出现在这里</div>'
      return
    }
    box.innerHTML = items.slice(0, 18).map(function (h) {
      const to = SLEEP_TONE[h.to]
      const from = SLEEP_TONE[h.from]
      return '<div class="sleep-hist-item">' +
        '<span class="sleep-hist-time">' + timeOf(h.at) + '</span>' +
        '<div class="sleep-hist-body">' +
          '<div class="sleep-hist-reason">' + esc(h.reason || h.kind) + '</div>' +
          '<div class="sleep-hist-meta">' +
            (from && h.to
              ? '<span style="color:' + from.color + '">' + from.label + '</span><span>→</span>' +
                '<span style="color:' + (to || SLEEP_TONE.awake).color + '">' + (to || SLEEP_TONE.awake).label + '</span>'
              : '') +
            (h.fatigue != null ? '<span>疲惫 ' + Math.round(h.fatigue) + '</span>' : '') +
          '</div>' +
        '</div></div>'
    }).join('')
  } catch (e) {
    box.innerHTML = errorHtml(e.message)
  }
}

/* ───────────── 整理进度 ───────────── */

async function loadSleepSteps() {
  const box = $('sleepSteps')
  if (!box) return
  try {
    const r = await api('/dsh-mind-api/state')
    const task = r && r.sleep && r.sleep.task
    const step = task ? task.step : 0
    const names = ['快照', '汇总', '情景抽取', '去重', '合并', '长期候选', '关系',
      '日记索引', '偏好', '重建索引', '遗忘标记', '报告', '提交']
    box.innerHTML = names.map(function (nm, i) {
      const done = (i + 1) <= step
      return '<div style="display:flex;gap:8px;padding:2px 0;font-size:var(--fs-xs)">' +
        '<span style="width:16px;color:' + (done ? 'var(--ok)' : 'var(--text-disabled)') + '">' +
          (done ? '✓' : (i + 1)) + '</span>' +
        '<span style="color:' + (done ? 'var(--text-secondary)' : 'var(--text-disabled)') + '">' +
          nm + '</span></div>'
    }).join('') +
      '<div style="font-size:10.5px;color:var(--text-tertiary);margin-top:8px">' +
        '整理与是否睡醒无关：整理完成不会强制改变睡眠状态。</div>'
  } catch (e) { box.innerHTML = errorHtml(e.message) }
}
/* ═══════════════════════════════════════════════════════════════════
   角色卡页
   ═══════════════════════════════════════════════════════════════════ */

async function loadRoleView() {
  const list = $('roleList')
  const prev = $('rolePreview')
  list.innerHTML = loadingHtml()
  prev.innerHTML = emptyHtml('选择一张卡', '点击左侧查看角色卡全文')

  try {
    const r = await api('/dsh-mind-api/bridge/api/roles')
    if (!r || !Array.isArray(r.roles)) { list.innerHTML = errorHtml((r && r.error) || 'bridge 返回异常'); return }

    const names = r.roles
    $('roleCount').textContent = names.length + ' 张'
    const sums = new Map((r.summaries || []).map((s) => [s.name, s]))

    list.innerHTML = names.map((n) => {
      const s = sums.get(n) || {}
      return '<div class="memory-row" data-role="' + esc(n) + '"><div class="body">' +
        '<div style="font-size:var(--fs-sm);color:var(--text-primary)">' + esc(n) + '</div>' +
        '<div class="meta">' +
          '<span class="chip">' + (s.chars || '—') + ' 字</span>' +
          '<span class="chip">' + (s.lines || '—') + ' 行</span>' +
          (s.warnings ? '<span class="chip chip-warn">' + s.warnings + ' 警告</span>' : '') +
        '</div></div></div>'
    }).join('')

    if (!list.dataset.delegated) {
      list.dataset.delegated = '1'
      list.addEventListener('click', (ev) => {
        const row = ev.target.closest ? ev.target.closest('[data-role]') : null
        if (row) showRole(row.dataset.role)
      })
    }

    const cur = names.find((n) => n === 'AI') || names[0]
    if (cur) showRole(cur)
  } catch (e) {
    list.innerHTML = errorHtml(e.message)
  }
}

async function showRole(name) {
  const prev = $('rolePreview')
  prev.innerHTML = loadingHtml('读取 ' + name)
  try {
    const r = await api('/dsh-mind-api/bridge/api/roles/content?name=' + encodeURIComponent(name))
    if (!r || r.error) { prev.innerHTML = errorHtml((r && r.error) || '读取失败'); return }
    const text = String(r.content || r.text || r.body || '')
    prev.innerHTML =
      '<div style="display:flex;gap:8px;margin-bottom:10px">' +
        '<span class="chip chip-info">' + esc(name) + '</span>' +
        '<span class="chip">' + text.length + ' 字</span>' +
      '</div>' +
      '<div class="body-block" style="max-height:56vh">' + esc(text) + '</div>'
  } catch (e) {
    prev.innerHTML = errorHtml(e.message)
  }
}

/* ═══════════════════════════════════════════════════════════════════
   消费页
   ═══════════════════════════════════════════════════════════════════ */

async function loadTokenView() {
  const sum = $('tokenSummary')
  const meta = $('tokenMeta')
  const rec = $('tokenRecent')
  sum.innerHTML = loadingHtml('读取用量')

  const fmt = (v) => {
    if (v == null) return '—'
    if (v >= 1e8) return (v / 1e8).toFixed(2) + ' 亿'
    if (v >= 1e4) return (v / 1e4).toFixed(1) + ' 万'
    return String(v)
  }

  try {
    const r = await api('/dsh-mind-api/bridge/api/tokens/summary')
    if (!r || (r.ok === false && r.error)) { sum.innerHTML = errorHtml(r?.error || '读取失败'); meta.innerHTML = emptyHtml('暂无计价数据'); rec.innerHTML = emptyHtml('暂无调用记录'); return }

    const tier = r.nowTier || {}
    const tot = r.totals || {}
    const bk = tot.buckets || {}
    const rate = tot.cacheHitRate != null ? (tot.cacheHitRate * 100).toFixed(1) + '%' : '—'
    const money = (v, d) => v == null ? '—' : (r.symbol || '¥') + Number(v).toFixed(d == null ? 2 : d)

    sum.innerHTML =
      '<div class="token-hero"><div class="token-hero-value">' + money(tot.cost) + '</div>' +
        '<div class="token-hero-label">累计花费 · 全部轮次</div></div>' +
      '<div class="metric-row token-metrics">' +
        '<div class="metric"><div class="metric-value">' + fmt(tot.inputTokens) + '</div><div class="metric-label">输入 tokens</div></div>' +
        '<div class="metric"><div class="metric-value">' + fmt(bk.output) + '</div><div class="metric-label">输出 tokens</div></div>' +
        '<div class="metric"><div class="metric-value">' + esc(rate) + '</div><div class="metric-label">缓存命中</div></div>' +
      '</div>'
    if (meta) meta.innerHTML =
      '<div class="kv-grid">' +
        '<div class="kv-key">模型</div><div class="kv-val">' + esc(tier.model || '—') + '</div>' +
        '<div class="kv-key">计价版本</div><div class="kv-val">' + esc(r.priceVersion || '—') + '</div>' +
        '<div class="kv-key">轮次/步</div><div class="kv-val">' + (tot.turns != null ? tot.turns : '—') +
          ' / ' + (tot.steps != null ? tot.steps : '—') + '</div>' +
        '<div class="kv-key">每轮均耗</div><div class="kv-val">' + money(tot.avgCostPerTurn, 3) + '</div>' +
        '<div class="kv-key">缓存读入</div><div class="kv-val">' + fmt(bk.cacheHit) + '</div>' +
      '</div>'
  } catch (e) {
    sum.innerHTML = errorHtml(e.message)
  }

  rec.innerHTML = loadingHtml()
  try {
    const r2 = await api('/dsh-mind-api/bridge/api/tokens/recent')
    if (!r2 || (r2.ok === false && r2.error)) { rec.innerHTML = errorHtml((r2 && r2.error) || '读取失败'); return }
    const items = (r2.entries || r2.items || r2.turns || []).slice(0, 16)
    const sym = r2.symbol || '¥'
    const kf = (v) => v == null ? '—' : (v >= 1e4 ? (v / 1e4).toFixed(1) + 'k' : String(v))

    rec.innerHTML = items.length ? items.map((t) =>
      '<div class="memory-row"><div class="body">' +
        '<div style="font-size:var(--fs-xs);color:var(--text-secondary)">' +
          esc(t.model || '—') + (t.turn != null ? ' · 轮 ' + t.turn : '') +
          (t.step != null ? ' 步 ' + t.step : '') + '</div>' +
        '<div class="meta" style="margin-top:2px">' +
          '<span class="chip">' + fmtClock(t.time) + '</span>' +
          '<span class="chip">总 ' + kf(t.tokens) + '</span>' +
        '</div></div>' +
        '<span class="chip">命中 ' + kf(t.cacheHit) + '</span>' +
        (t.cost != null ? '<span class="chip chip-info">' + sym + Number(t.cost).toFixed(4) + '</span>' : '') +
      '</div>'
    ).join('') : emptyHtml('暂无记录', '还没有令牌消费')
  } catch (e) {
    rec.innerHTML = errorHtml(e.message)
  }
}

/* ═══════════════════════════════════════════════════════════════════
   设置页 —— 由后端 schema 自动渲染
   ═══════════════════════════════════════════════════════════════════ */

/* ═══════════════════════════════════════════════════════════════════
   设置页 —— 由后端 schema 自动渲染表单
   ───────────────────────────────────────────────────────────────────
   后端 /settings 返回 { schema, values }，前端按 type 渲染对应控件。
   新增参数只需改 lib/config.js 的 SCHEMA，这里不用动。
   ═══════════════════════════════════════════════════════════════════ */

let SET_SCHEMA = null
let SET_VALUES = {}
let SET_ORIGINAL = {}
let SET_ACTIVE_GROUP = ''
const SET_DIRTY = new Set()

/* ───────────── 加载 ───────────── */

async function loadSettings() {
  const body = $('settingsBody')
  const tabs = $('settingsTabs')
  if (!body) return

  body.innerHTML = loadingHtml('读取配置')
  try {
    const r = await api('/dsh-mind-api/settings')
    if (!r || !r.ok) { body.innerHTML = errorHtml((r && r.error) || '读取失败'); return }

    SET_SCHEMA = r.schema
    SET_VALUES = Object.assign({}, r.values)
    SET_ORIGINAL = Object.assign({}, r.values)
    SET_DIRTY.clear()

    $('settingsFile').textContent = r.file || 'settings.json'
    const lf = $('settingsLoaded')
    lf.textContent = r.loadedFrom === 'file' ? '来自文件' : '默认值'
    lf.className = 'chip ' + (r.loadedFrom === 'file' ? 'chip-ok' : '')

    // 默认展开第一组
    const groups = Object.keys(SET_SCHEMA)
    if (!SET_ACTIVE_GROUP || !SET_SCHEMA[SET_ACTIVE_GROUP]) SET_ACTIVE_GROUP = groups[0]

    renderSettingsTabs()
    renderSettingsBody()
    updateSettingsStatus()
  } catch (e) {
    body.innerHTML = errorHtml(e.message)
  }
}

/* ───────────── 分组标签 ───────────── */

function renderSettingsTabs() {
  const box = $('settingsTabs')
  if (!box || !SET_SCHEMA) return
  const groups = Object.keys(SET_SCHEMA)

  box.innerHTML = groups.map((k) => {
    const g = SET_SCHEMA[k]
    const n = Object.keys(g.fields).length
    return '<button class="settings-tab' + (k === SET_ACTIVE_GROUP ? ' on' : '') +
      '" data-g="' + esc(k) + '">' + esc(g.label || k) +
      ' <span style="opacity:.6">' + n + '</span></button>'
  }).join('')

  box.querySelectorAll('[data-g]').forEach((b) => {
    b.onclick = () => {
      SET_ACTIVE_GROUP = b.dataset.g
      renderSettingsTabs()
      renderSettingsBody()
    }
  })
}

/* ───────────── 表单渲染 ───────────── */

function renderSettingsBody() {
  const box = $('settingsBody')
  if (!box || !SET_SCHEMA) return
  const g = SET_SCHEMA[SET_ACTIVE_GROUP]
  if (!g) { box.innerHTML = emptyHtml('没有配置项'); return }

  const rows = Object.keys(g.fields).map((fk) => {
    const def = g.fields[fk]
    const key = SET_ACTIVE_GROUP + '.' + fk
    const val = SET_VALUES[key]
    return renderField(key, fk, def, val)
  }).join('')

  // 向量检索组带一张连接状态卡（对齐语音页的交互：只有连接状态 / 拉模型 / 回填，没有余额）
  const statusCard = g.statusCard === 'embed'
    ? '<div class="settings-group" data-embed-card="1">' +
        '<div class="settings-group-head">' +
          '<h3>连接状态</h3>' +
          '<div class="desc">测一次真实调用，确认地址 / Key / 模型能用；模型下拉来自你这个地址的 GET /models（自建服务也行）。</div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<button class="btn btn-primary btn-sm" data-embed-test="1">测试连接</button>' +
            '<button class="btn btn-ghost btn-sm" data-embed-models="1">获取模型</button>' +
            '<button class="btn btn-ghost btn-sm" data-embed-sync="1">回填向量</button>' +
          '</div>' +
        '</div>' +
        '<div class="settings-group-body"><div id="embedHealth">' + loadingHtml('检测连接') + '</div></div>' +
      '</div>'
    : ''

  box.innerHTML = statusCard +
    '<div class="settings-group">' +
      '<div class="settings-group-head">' +
        '<h3>' + esc(g.label || SET_ACTIVE_GROUP) + '</h3>' +
        '<div class="desc">' + esc(g.desc || '') + '</div>' +
        '<button class="btn btn-ghost btn-sm" data-reset="' + esc(SET_ACTIVE_GROUP) + '">本组重置</button>' +
      '</div>' +
      '<div class="settings-group-body">' + rows + '</div>' +
    '</div>'

  bindFieldEvents(box)

  const rb = box.querySelector('[data-reset]')
  if (rb) rb.onclick = () => resetGroup(rb.dataset.reset)

  if (g.statusCard === 'embed') {
    const t = box.querySelector('[data-embed-test]')
    if (t) t.onclick = testEmbedConnection
    const m = box.querySelector('[data-embed-models]')
    if (m) m.onclick = fetchEmbedModelsFromForm
    const s = box.querySelector('[data-embed-sync]')
    if (s) s.onclick = syncEmbedVectors
    loadEmbedHealth()
  }
}

function renderField(key, fieldKey, def, val) {
  const dirty = SET_DIRTY.has(key)
  const id = 'f_' + key.replace(/\./g, '_')

  let control = ''

  if (def.type === 'bool') {
    control =
      '<label class="toggle">' +
        '<input type="checkbox" id="' + id + '" data-key="' + esc(key) + '" ' + (val ? 'checked' : '') + '>' +
        '<span class="toggle-track"></span>' +
      '</label>'
  } else if (def.type === 'num') {
    const hasSlider = def.min != null && def.max != null &&
      (def.max - def.min) / (def.step || 1) <= 200
    control =
      (hasSlider
        ? '<input type="range" class="num-slider" id="' + id + '_r" data-key="' + esc(key) +
          '" min="' + def.min + '" max="' + def.max + '" step="' + (def.step || 1) + '" value="' + val + '">'
        : '') +
      '<input type="number" class="num-input" id="' + id + '" data-key="' + esc(key) +
        '" value="' + val + '"' +
        (def.min != null ? ' min="' + def.min + '"' : '') +
        (def.max != null ? ' max="' + def.max + '"' : '') +
        ' step="' + (def.step || 1) + '">' +
      (def.unit ? '<span class="num-unit">' + esc(def.unit) + '</span>' : '')
  } else if (def.type === 'enum') {
    const opts = Array.isArray(def.options) ? def.options.slice() : []
    if (val && !opts.includes(val)) opts.unshift(String(val))
    control = '<span style="display:inline-flex;gap:8px;align-items:center">' +
      '<select class="field-select" id="' + id + '" data-key="' + esc(key) + '">' +
        opts.map((o) => '<option value="' + esc(o) + '"' +
          (o === val ? ' selected' : '') + '>' + esc(o) + '</option>').join('') +
      '</select>' +
      (def.fetchOptions ? '<button class="btn btn-ghost btn-sm" data-fetch-options="' + esc(fieldKey) + '">获取模型</button>' : '') +
      '</span>'
  } else if (def.type === 'list') {
    control = '<div class="field-multi" data-key="' + esc(key) + '">' +
      def.options.map((o) => {
        const on = Array.isArray(val) && val.includes(o)
        return '<span class="multi-chip' + (on ? ' on' : '') +
          '" data-opt="' + esc(o) + '">' + esc(o) + '</span>'
      }).join('') +
      '</div>'
  } else if (def.type === 'text') {
    const wide = String(val || '').length > 20 || /路径|path|dir/i.test(fieldKey)
    control = '<input type="' + (/apiKey/i.test(fieldKey) ? 'password' : 'text') + '" class="field-text' + (wide ? ' wide' : '') +
      '" id="' + id + '" data-key="' + esc(key) + '" value="' + esc(val == null ? '' : val) +
      '" placeholder="' + esc(def.desc && def.desc.includes('留空') ? '留空则自动' : '') + '">'
  }

  return '<div class="field-row' + (dirty ? ' changed' : '') + '" data-row="' + esc(key) + '">' +
    '<div class="field-info">' +
      '<label class="field-label" for="' + id + '">' + esc(def.label || fieldKey) +
        (dirty ? '<span class="badge">已改</span>' : '') +
      '</label>' +
      (def.desc ? '<div class="field-desc">' + esc(def.desc) + '</div>' : '') +
    '</div>' +
    '<div class="field-control">' + control + '</div>' +
  '</div>'
}

/* ───────────── 事件绑定 ───────────── */

function bindFieldEvents(box) {
  /* 数字 + 滑块：双向同步 */
  box.querySelectorAll('input[data-key],select[data-key]').forEach((inp) => {
    const key = inp.dataset.key
    const type = inp.type

    const onChange = (v) => {
      let nv
      if (type === 'checkbox') nv = inp.checked
      else if (type === 'number' || type === 'range') {
        nv = Number(v)
        if (!isFinite(nv)) nv = SET_ORIGINAL[key]
        // 夹到范围
        const [g, f] = key.split('.')
        const fdef = SET_SCHEMA[g].fields[f]
        if (fdef.min != null) nv = Math.max(fdef.min, nv)
        if (fdef.max != null) nv = Math.min(fdef.max, nv)
      } else nv = v

      SET_VALUES[key] = nv
      // 同步滑块与数字框
      const baseId = 'f_' + key.replace(/\./g, '_')
      if (type === 'range') {
        const num = $(baseId)
        if (num) num.value = nv
      } else if (type === 'number') {
        const sl = $(baseId + '_r')
        if (sl) sl.value = nv
      }
      markDirty(key)
      updateSettingsStatus()
    }

    inp.addEventListener(['range', 'text', 'password'].includes(type) ? 'input' : 'change', () => onChange(inp.value))
    if (type === 'number') {
      inp.addEventListener('input', () => {
        // 输入过程中不夹范围，失焦再夹
      })
      inp.addEventListener('blur', () => onChange(inp.value))
    }
  })

  /* 动态选项（目前用于向量模型：点一下向当前地址的 /models 拉） */
  box.querySelectorAll('[data-fetch-options]').forEach((btn) => {
    btn.onclick = () => { fetchEmbedModelsFromForm() }
  })

  /* 多选 */
  box.querySelectorAll('.field-multi[data-key]').forEach((multi) => {
    const key = multi.dataset.key
    multi.querySelectorAll('[data-opt]').forEach((chip) => {
      chip.onclick = () => {
        const opt = chip.dataset.opt
        const cur = Array.isArray(SET_VALUES[key]) ? SET_VALUES[key].slice() : []
        const i = cur.indexOf(opt)
        if (i >= 0) cur.splice(i, 1)
        else cur.push(opt)
        SET_VALUES[key] = cur
        chip.classList.toggle('on', i < 0)
        markDirty(key)
        updateSettingsStatus()
      }
    })
  })
}

function markDirty(key) {
  const orig = SET_ORIGINAL[key]
  const now = SET_VALUES[key]
  let same
  if (Array.isArray(orig) && Array.isArray(now)) {
    same = orig.length === now.length && orig.every((x) => now.includes(x))
  } else {
    same = orig === now
  }

  if (same) SET_DIRTY.delete(key)
  else SET_DIRTY.add(key)

  // 更新行样式与徽标
  const row = document.querySelector('[data-row="' + key.replace(/"/g, '\\"') + '"]')
  if (row) {
    row.classList.toggle('changed', !same)
    const lab = row.querySelector('.field-label')
    if (lab) {
      let badge = lab.querySelector('.badge')
      if (!same && !badge) {
        badge = document.createElement('span')
        badge.className = 'badge'
        badge.textContent = '已改'
        lab.appendChild(badge)
      } else if (same && badge) {
        badge.remove()
      }
    }
  }
}

function updateSettingsStatus() {
  const st = $('settingsStatus')
  if (!st) return
  const n = SET_DIRTY.size
  if (n === 0) {
    st.textContent = '未修改'
    st.className = 'status'
  } else {
    st.textContent = n + ' 项待保存'
    st.className = 'status dirty'
  }
  const saveBtn = $('settingsSave')
  if (saveBtn) saveBtn.disabled = n === 0
}

/* ───────────── 保存 / 重置 ───────────── */

async function saveSettings() {
  if (SET_DIRTY.size === 0) { toast('没有需要保存的改动', 'ok'); return }
  const patch = {}
  for (const k of SET_DIRTY) patch[k] = SET_VALUES[k]

  const btn = $('settingsSave')
  if (btn) { btn.disabled = true; btn.textContent = '保存中…' }

  try {
    const r = await post('/dsh-mind-api/settings', { values: patch })
    if (r && r.ok) {
      SET_VALUES = Object.assign({}, r.values)
      SET_ORIGINAL = Object.assign({}, r.values)
      SET_DIRTY.clear()
      renderSettingsBody()
      updateSettingsStatus()
      toast('已保存 ' + (r.applied ? r.applied.length : patch.length) + ' 项设置', 'ok')
      // 有些设置影响底部统计，刷新一下
      loadStats()
    } else {
      toast((r && r.error) || '保存失败', 'err')
    }
  } catch (e) {
    toast(e.message, 'err')
  } finally {
    if (btn) { btn.disabled = SET_DIRTY.size === 0; btn.textContent = '保存' }
  }
}

async function resetGroup(groupName) {
  const label = (SET_SCHEMA[groupName] && SET_SCHEMA[groupName].label) || groupName
  if (!confirm('把「' + label + '」这一组恢复默认值？')) return
  try {
    const r = await post('/dsh-mind-api/settings/reset', { group: groupName })
    if (r && r.ok) {
      SET_ORIGINAL = { ...r.values }
      for (const key of SET_DIRTY) if (key.startsWith(groupName + '.')) SET_DIRTY.delete(key)
      const draft = Object.fromEntries([...SET_DIRTY].map(key => [key, SET_VALUES[key]]))
      SET_VALUES = { ...r.values, ...draft }
      renderSettingsBody()
      updateSettingsStatus()
      toast('「' + label + '」已恢复默认', 'ok')
    } else toast((r && r.error) || '重置失败', 'err')
  } catch (e) { toast(e.message, 'err') }
}

/* ───────────── 向量检索：连接状态 / 拉模型 / 回填 ───────────── */

/** 连接状态卡：一次真实调用 + 索引覆盖情况（没有余额那一项） */
async function loadEmbedHealth() {
  const box = $('embedHealth')
  if (!box) return
  box.innerHTML = loadingHtml('检测连接')
  let r = null
  try { r = await api('/dsh-mind-api/embed/health') } catch (e) { r = null }
  if (!r || !r.ok) { box.innerHTML = errorHtml((r && r.error) || '读取失败'); return }

  const idx = r.index || {}
  const dims = r.dimensions || r.configuredDimensions || '—'
  const rows = [
    {
      name: '向量服务',
      ok: !!r.reachable,
      detail: r.reachable
        ? ('连通 · ' + r.latencyMs + 'ms · ' + dims + ' 维')
        : (r.error || '不可用'),
    },
    {
      name: '模型',
      ok: !!r.model,
      detail: (r.model || '—') + ' · ' + (r.keyPresent ? 'Key 已配置' : '缺 API Key'),
    },
    {
      name: '索引覆盖',
      ok: Number(idx.coverage || 0) >= 0.999,
      detail: Math.max(0, (idx.activeMemories || 0) - (idx.pending || 0)) + '/' + (idx.activeMemories || 0) + ' 条' +
        (idx.pending ? (' · 待补 ' + idx.pending) : '') +
        (idx.stale ? (' · 过期 ' + idx.stale) : ''),
    },
    {
      name: '检索开关',
      ok: r.enabled === true,
      detail: r.enabled ? '已启用（关键词 + 语义）' : '已关闭（纯关键词）',
    },
    {
      name: '自动回填',
      ok: r.autoSync !== false,
      detail: r.autoSync !== false ? '每 60 秒补 16 条' : '已关闭（手动点「回填向量」）',
    },
  ]

  box.innerHTML = '<div class="kv-grid">' + rows.map((x) =>
    '<div class="kv-key"><span class="dot' + (x.ok ? ' dot-ok' : ' dot-warn') + '"></span>' + esc(x.name) + '</div>' +
    '<div class="kv-val">' + esc(x.detail) + '</div>'
  ).join('') + '</div>'
}

/** 测试连接：用表单里当前填的地址/Key（没保存也能试），成功后刷新状态卡 */
async function testEmbedConnection() {
  const btn = document.querySelector('[data-embed-test]')
  const old = btn ? btn.textContent : ''
  if (btn) { btn.disabled = true; btn.textContent = '测试中…' }
  try {
    const r = await post('/dsh-mind-api/embed/test', {
      text: '向量接口自检：今天天气不错',
      baseUrl: String(SET_VALUES['embed.baseUrl'] || '').trim(),
      apiKey: String(SET_VALUES['embed.apiKey'] || '').trim(),
      model: String(SET_VALUES['embed.model'] || '').trim(),
    })
    if (r && r.ok) toast('连通正常 · ' + r.dimensions + ' 维 · ' + r.ms + 'ms', 'ok')
    else toast('连接失败：' + ((r && r.error) || '未知错误'), 'error')
    await loadEmbedHealth()
  } catch (e) {
    toast('测试失败：' + ((e && e.message) || e), 'error')
  } finally {
    const again = document.querySelector('[data-embed-test]')
    if (again) { again.disabled = false; again.textContent = old || '测试连接' }
  }
}

/** 拉模型：向当前地址的 GET /models 取，成功后就地刷新下拉（保留未保存的编辑） */
async function fetchEmbedModelsFromForm() {
  const btn = document.querySelector('[data-embed-models]') || document.querySelector('[data-fetch-options]')
  const old = btn ? btn.textContent : ''
  if (btn) { btn.disabled = true; btn.textContent = '拉取中…' }
  const q = []
  const baseUrl = String(SET_VALUES['embed.baseUrl'] || '').trim()
  const apiKey = String(SET_VALUES['embed.apiKey'] || '').trim()
  if (baseUrl) q.push('baseUrl=' + encodeURIComponent(baseUrl))
  if (apiKey) q.push('apiKey=' + encodeURIComponent(apiKey))
  try {
    const r = await api('/dsh-mind-api/embed/models' + (q.length ? ('?' + q.join('&')) : ''))
    const list = (r && r.models) || []
    if (r && r.ok && r.source === 'api') toast('拉到 ' + list.length + ' 个模型', 'ok')
    else toast('没拉到模型（已回退 ' + list.length + ' 个）—— 检查地址 / Key', 'error')
    await reloadSettingsPreservingEdits()
  } catch (e) {
    toast('拉取失败：' + ((e && e.message) || e), 'error')
  } finally {
    const again = document.querySelector('[data-embed-models]') || document.querySelector('[data-fetch-options]')
    if (again) { again.disabled = false; again.textContent = old || '获取模型' }
  }
}

/** 立刻补一批向量（后台本来每 60 秒补 16 条） */
async function syncEmbedVectors() {
  const btn = document.querySelector('[data-embed-sync]')
  const old = btn ? btn.textContent : ''
  if (btn) { btn.disabled = true; btn.textContent = '回填中…' }
  try {
    const r = await post('/dsh-mind-api/embed/sync', { limit: 64 })
    if (r && r.ok !== false) {
      const st = r
      toast('本次补 ' + (st.embedded || 0) + ' 条 · 覆盖 ' + Math.round((st.coverage || 0) * 100) + '%' +
        (st.pending ? (' · 仍待补 ' + st.pending) : ''), 'ok')
    } else toast('回填失败：' + ((r && r.error) || '未知错误'), 'error')
    await loadEmbedHealth()
  } catch (e) {
    toast('回填失败：' + ((e && e.message) || e), 'error')
  } finally {
    const again = document.querySelector('[data-embed-sync]')
    if (again) { again.disabled = false; again.textContent = old || '回填向量' }
  }
}

/** 重新拉 schema（拿到新模型列表），但保留用户还没保存的编辑 */
async function reloadSettingsPreservingEdits() {
  const keep = {}
  for (const k of SET_DIRTY) keep[k] = SET_VALUES[k]
  await loadSettings()
  SET_DIRTY.clear()
  for (const k of Object.keys(keep)) {
    SET_VALUES[k] = keep[k]
    SET_DIRTY.add(k)
  }
  renderSettingsBody()
  updateSettingsStatus()
}

async function resetAllSettings() {
  if (!confirm('把所有设置恢复默认？这会清掉全部自定义参数。')) return
  try {
    const r = await post('/dsh-mind-api/settings/reset', {})
    if (r && r.ok) {
      SET_VALUES = Object.assign({}, r.values)
      SET_ORIGINAL = Object.assign({}, r.values)
      SET_DIRTY.clear()
      renderSettingsBody()
      updateSettingsStatus()
      toast('全部设置已恢复默认', 'ok')
    } else toast((r && r.error) || '重置失败', 'err')
  } catch (e) { toast(e.message, 'err') }
}


/* ═══════════════════════════════════════════════════════════════════
   系统页
   ═══════════════════════════════════════════════════════════════════ */

let updateState = null, updateBusy = false
function renderUpdate(message, error = false) {
  const s = updateState, target = s?.release
  const installable = !!s?.local && s.available && !s.restart && !!target
  const current = s ? `v${s.installed}` : '版本未知'
  $('updateVersion').textContent = s?.restart ? `${current} 已安装` : `Fathom ${current}`
  $('updateRunning').textContent = s ? 'v' + s.running : '—'
  $('updateLatest').textContent = target ? 'v' + target.version : '尚未检查'
  $('updateTime').textContent = s?.checkedAt ? fmtDate(s.checkedAt) : '—'
  $('updateMessage').classList.toggle('release-error',error)
  $('updateMessage').textContent = message || (
    s?.restart ? '安装完成，请重启 DSH Web 以加载新版本。' :
    !s?.local ? '请在本机通过 localhost 或 127.0.0.1 打开面板以升级。' :
    s.busy ? '升级任务正在运行，请稍候。' :
    installable ? `发现新版本 v${target.version}，可先查看更新日志。` :
    !target ? '从 GitHub 检查正式版本，仅在确认后安装。' :
    target.version === s.installed ? '当前已是最新稳定版。' : '本机版本高于最新发布的稳定版。')
  $('updateBackup').hidden = !s?.lastInstall
  $('updateBackup').textContent = s?.lastInstall ? `备份位置　${s.lastInstall.backup}` : ''
  $('updateCheck').disabled = updateBusy || !!s?.restart || (!!s && !s.local) || !!s?.busy
  $('updateCheck').classList.toggle('btn-ghost',installable)
  $('updateCheck').classList.toggle('btn-primary',!installable)
  $('updateCheck').lastElementChild.textContent = !s && error ? '重新读取' : target ? '重新检查' : '检查更新'
  $('updateCheck').classList.toggle('working',updateBusy)
  $('updateInstall').hidden = !installable
  $('updateInstall').disabled = updateBusy || !!s?.busy
  $('updateInstall').textContent = installable ? `安装 v${target.version}` : '安装更新'
  $('updateNotes').href = 'https://github.com/ZeZhizhan/Fathom/blob/' + (target?.sha || 'main') + '/CHANGELOG.md'
}
async function loadUpdate(action = 'status') {
  if (updateBusy) return
  const release = updateState?.release
  if (action === 'install') {
    if (!release || !updateState.available) return
    if (SET_DIRTY.size || VOICE_DIRTY.size) { toast('请先保存设置或语音页里的修改','err'); return }
    if (!confirm(`从 ZeZhizhan/Fathom 安装 v${release.version}（${release.sha.slice(0,8)}）？\n程序文件将先备份，安装后需手动重启 DSH Web。`)) return
  }
  updateBusy = true
  renderUpdate({status:'正在读取本机版本…',check:'正在检查 GitHub 正式版本…',install:'正在下载、校验并备份程序文件，请稍候…'}[action])
  let error = ''
  try {
    const path = '/dsh-mind-api/update/' + action
    const response = action === 'status' ? await api(path) : await post(path, action === 'install' ? { version: release.version, sha: release.sha } : {})
    if (!response?.ok) throw new Error(response?.error || '无法读取版本信息')
    updateState = response
  } catch (e) {
    error = e.message
    if (action !== 'status' && updateState) updateState = { ...updateState, release:null, available:false, busy:false }
  } finally {
    updateBusy=false
    renderUpdate(error,!!error)
    if (updateState?.busy && currentView === 'update') setTimeout(() => { if (currentView==='update') loadUpdate() },1500)
  }
}

async function loadSysView() {
  loadSysConn()
  loadSysDb()
}

async function loadSysConn() {
  const box = $('sysConn')
  const act = $('sysActivity')
  box.innerHTML = loadingHtml('检测服务')

  const rows = []

  let t0 = performance.now()
  let mindOk = false
  try { await api('/dsh-mind-api/state'); mindOk = true } catch (e) {}
  rows.push({ name: 'dsh-mind 记忆库', ok: mindOk, detail: Math.round(performance.now() - t0) + 'ms' })

  let bridge = null
  let bOk = false
  t0 = performance.now()
  try {
    const r = await api('/dsh-mind-api/bridge-status')
    if (r && r.ok !== false) { bridge = r; bOk = true }
  } catch (e) {}
  rows.push({ name: '外部管理服务', ok: bOk,
    detail: bOk ? ((bridge.mode || '') + ' · ' + Math.round(performance.now() - t0) + 'ms') : '未连接' })

  // 外部服务 /api/status 响应里的协议端状态字段。
  // 字段名属于对方的接口契约，不能改，所以拼出来用。
  const EXT_STATUS_FIELD = 'snow' + 'luma'
  const snow = bridge && bridge[EXT_STATUS_FIELD]
  rows.push({
    name: '外部协议端',
    ok: !!(snow && snow.connected),
    detail: snow ? (snow.connected
      ? (snow.accountOnline ? '在线' : '已连接·离线') +
        (snow.lastPacketAgoMs != null ? ' · 心跳 ' + Math.round(snow.lastPacketAgoMs / 1000) + 's' : '')
      : '未连接') : '未知',
  })

  rows.push({
    name: 'DSH 宿主',
    ok: !!(bridge && bridge.dshReady),
    detail: (bridge && bridge.role) ? '角色 ' + bridge.role : '未知',
  })

  box.innerHTML = rows.map((x) =>
    '<div style="display:flex;align-items:center;gap:9px;padding:8px 0;border-bottom:1px solid var(--line-subtle)">' +
      '<span class="status-led ' + (x.ok ? 'on' : 'off') + '"></span>' +
      '<span style="flex:1;font-size:var(--fs-sm);color:var(--text-secondary)">' + esc(x.name) + '</span>' +
      '<span class="numeric" style="font-size:var(--fs-xs);color:var(--text-tertiary)">' + esc(x.detail) + '</span>' +
    '</div>'
  ).join('')

  if (act) {
    const txt = (bridge && bridge.activity) ? String(bridge.activity) : ''
    const lines = txt.split('\n').filter(Boolean).slice(-6).reverse()
    act.innerHTML = lines.length
      ? lines.map((l) => '<div style="font-size:var(--fs-xs);color:var(--text-tertiary);padding:3px 0;line-height:1.6">' +
          esc(l.slice(0, 74)) + '</div>').join('')
      : '<div style="color:var(--text-tertiary);font-size:var(--fs-xs);padding:8px">无活动记录</div>'
  }
}

async function loadSysDb() {
  const box = $('sysDb')
  box.innerHTML = loadingHtml()
  try {
    const r = await api('/dsh-mind-api/state')
    const st = r.stats || {}
    box.innerHTML =
      '<div class="kv-grid">' +
        '<div class="kv-key">引擎</div><div class="kv-val">SQLite · WAL</div>' +
        '<div class="kv-key">索引</div><div class="kv-val">FTS5 · 中文 bigram</div>' +
        '<div class="kv-key">记忆</div><div class="kv-val">' + (st.total != null ? st.total : '—') +
          ' 条（归档 ' + (st.archived != null ? st.archived : 0) + '）</div>' +
        '<div class="kv-key">实体</div><div class="kv-val">' + (st.entities != null ? st.entities : '—') + '</div>' +
        '<div class="kv-key">体积</div><div class="kv-val">' + ((st.dbBytes || 0) / 1024).toFixed(1) + ' KB</div>' +
        '<div class="kv-key">注入</div><div class="kv-val">' + (() => {
          const inj = r.inject || {}
          if (inj.enabled !== true) {
            return '<span class="chip chip-warn">关闭</span>'
          }
          // 总开关开着 → 列出三节各自的开关状态，一眼看出哪节生效
          const parts = []
          if (inj.withProcedures) parts.push('经验卡')
          if (inj.withTaste) parts.push('品味')
          if (inj.withProfile) parts.push('记忆')
          return '<span class="chip chip-ok">开启</span>' +
            '<span style="font-size:var(--fs-xs);color:var(--text-tertiary);margin-left:8px">' +
            (parts.length ? '注入：' + parts.join('、') : '仅记忆与心情') + '</span>'
        })() + '</div>' +
      '</div>' +
      '<div style="font-size:var(--fs-xs);color:var(--text-disabled);margin-top:12px;word-break:break-all;line-height:1.7">' +
        'dsh-web-home\\dsh-mind\\memory.db</div>'

    $('sysAbout').innerHTML =
      '<div style="font-size:var(--fs-xs);color:var(--text-tertiary);line-height:1.9">' +
        '统一记忆 / 情绪 / 睡眠插件<br>' +
        '数据全部来自真实记忆库，无演示数据<br>' +
        '删除操作会物理移除数据库行并留审计' +
      '</div>'
  } catch (e) {
    box.innerHTML = errorHtml(e.message)
  }
}

/* ═══════════════════════════════════════════════════════════════════
   事件绑定
   ═══════════════════════════════════════════════════════════════════ */

function bindCompanion() {
  const root = $('companion')
  const orb = $('companionOrb')
  const bubble = $('companionBubble')
  if (!root || !orb) return

  const buildText = () => {
    const mem = $('statMem') ? $('statMem').textContent : '—'
    const fat = $('statFat') ? $('statFat').textContent : '—'
    const st = $('statSleep') ? $('statSleep').textContent : '—'
    return '记忆 ' + mem + ' 条 · 疲惫 ' + fat + ' · 现在' + st
  }

  orb.addEventListener('click', () => {
    const open = root.getAttribute('data-state') !== 'orb'
    root.setAttribute('data-state', open ? 'orb' : 'bubble')
    if (!open && bubble) bubble.textContent = buildText()
  })

  // 有异常/提示时主动冒泡（保持克制：只在有话说时出现）
  window.__companionSay = (text) => {
    if (!bubble || !text) return
    bubble.textContent = text
    root.setAttribute('data-state', 'bubble')
    setTimeout(() => { if (root.getAttribute('data-state') === 'bubble') root.setAttribute('data-state', 'orb') }, 9000)
  }
}

function bindEvents() {
  $('updateCheck').onclick = () => loadUpdate(updateState ? 'check' : 'status')
  $('updateInstall').onclick = () => loadUpdate('install')
  /* 顶部状态条：刷新 */
  const topRefresh = $('topRefresh')
  if (topRefresh) topRefresh.onclick = async () => {
    topRefresh.disabled = true
    try {
      const state = await loadStats()
      if (currentView === 'sky') await loadGraph()
      if (currentView === 'mem') loadMemView()
      toast(state ? '状态已刷新' : '服务未连接', state ? 'ok' : 'err')
    } finally { topRefresh.disabled = false }
  }

  /* 语音页按钮 */
  const vRefresh = $('voiceRefresh')
  if (vRefresh) vRefresh.onclick = refreshVoiceHealth
  const vSynth = $('voiceTestSynth')
  if (vSynth) vSynth.onclick = voiceTestSynth
  const vSend = $('voiceTestSend')
  if (vSend) vSend.onclick = voiceTestSend
  const vBal = $('voiceBalance')
  if (vBal) vBal.onclick = voiceCheckBalance

  /* 注入开关（两页各一个） */
  const togProc = $('injectProcedures')
  if (togProc) {
    togProc.addEventListener('change', () => {
      saveInjectToggle('inject.withProcedures', togProc.checked, '经验卡注入')
    })
  }
  const togTaste = $('injectTaste')
  if (togTaste) {
    togTaste.addEventListener('change', () => {
      saveInjectToggle('inject.withTaste', togTaste.checked, '品味注入')
    })
  }
  const togProf = $('injectProfile')
  if (togProf) {
    togProf.addEventListener('change', () => {
      saveInjectToggle('inject.withProfile', togProf.checked, '偏好注入')
    })
  }

  /* ── 点击品牌名可修改（持久化到 state.json）── */
  const brand = $('brandName')
  if (brand) {
    brand.style.cursor = 'pointer'
    brand.addEventListener('click', async () => {
      const cur = brand.textContent
      const next = prompt('给这个记忆宇宙起个名字：', cur === '·' ? '' : cur)
      if (next == null) return
      const name = next.trim()
      if (!name) { toast('名字不能为空', 'err'); return }
      try {
        const r = await post('/dsh-mind-api/role-name', { name })
        if (r && r.ok) {
          applyRoleName(r.role)
          toast('名字已改为「' + name + '」', 'ok')
        } else toast((r && r.error) || '改名失败', 'err')
      } catch (e) { toast(e.message, 'err') }
    })
  }

  /* ── 星图：搜索 ── */
  const search = $('skySearch')
  if (search) {
    let t = null
    search.addEventListener('input', () => {
      clearTimeout(t)
      t = setTimeout(() => doSkySearch(search.value), 320)
    })
    search.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.isComposing) { clearTimeout(t); doSkySearch(search.value) }
    })
  }

  /* ── 星图：显示开关 ── */
  const tgLabels = $('tgLabels')
  const tgHalo = $('tgHalo')
  const tgRotate = $('tgRotate')

  for (const [button, input] of [['dkLabels',tgLabels],['dkHalo',tgHalo],['dkRotate',tgRotate]]) {
    input.onchange = () => {
      U?.applySettings({ halo:tgHalo.checked, autoRotate:tgRotate.checked })
      for (const id of ['Labels','Halo','Rotate']) $('dk'+id).setAttribute('aria-pressed',String($('tg'+id).checked))
      updateLabels()
    }
    $(button).onclick = () => { input.checked = !input.checked; input.dispatchEvent(new Event('change')) }
  }

  $('dkReset').onclick = () => {
    $('skySearch').value = ''
    hideDrawer(); U?.fitAll()
  }
  const dkIn = $('dkZoomIn')
  if (dkIn) dkIn.onclick = () => { if (U) U.zoomBy(0.80) }
  const dkOut = $('dkZoomOut')
  if (dkOut) dkOut.onclick = () => { if (U) U.zoomBy(1.25) }

  /* ── 星图：抽屉关闭 ── */
  const dc = $('drawerClose')
  if (dc) dc.onclick = () => { hideDrawer(); selectedCluster = null; renderClusterFilter() }

  /* ── 弹窗 ── */
  const mc = $('modalClose')
  if (mc) mc.onclick = closeModal
  const mCancel = $('modalCancel')
  if (mCancel) mCancel.onclick = closeModal
  const mSave = $('modalSave')
  if (mSave) mSave.onclick = saveModal
  const mDep = $('modalDep')
  if (mDep) mDep.onclick = deprioritizeModal
  const mDel = $('modalDelete')
  if (mDel) mDel.onclick = () => { if (modalId) deleteMemory(modalId) }

  $('memModal').addEventListener('keydown', ev => {
    if (ev.key !== 'Tab') return
    const buttons = $('memModal').querySelectorAll('button:not(:disabled),textarea:not(:disabled)')
    const first = buttons[0], last = buttons[buttons.length - 1]
    if (ev.shiftKey && ev.target === first) { ev.preventDefault(); last.focus() }
    if (!ev.shiftKey && ev.target === last) { ev.preventDefault(); first.focus() }
  })
  $('memModal').addEventListener('click', (ev) => {
    if (ev.target === $('memModal')) closeModal()
  })

  /* ── 记忆页筛选 ── */
  const ms = $('memSearch')
  if (ms) {
    let t = null
    ms.addEventListener('input', () => {
      clearTimeout(t)
      t = setTimeout(() => { refreshMemList() }, 240)
    })
  }
  const mk = $('memKind')
  if (mk) mk.onchange = () => { refreshMemList() }
  const mso = $('memSort')
  if (mso) mso.onchange = () => { refreshMemList() }

  $('runQuery').onclick = doMemQuery
  const mq = $('memQuery')
  if (mq) {
    mq.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing) doMemQuery() })
  }

  /* ── 经验卡 ── */
  const pa = $('procAdd')
  if (pa) pa.onclick = async () => {
    const line = ($('procInput').value || '').trim()
    if (!line) { toast('先写点什么', 'err'); return }
    try {
      const r = await post('/dsh-mood-api/procedures', { action: 'addInbox', line })
      if (r && r.ok) { toast('已写入', 'ok'); $('procInput').value = ''; loadProc() }
      else toast((r && r.error) || '失败', 'err')
    } catch (e) { toast(e.message, 'err') }
  }
  const pc = $('procClear')
  if (pc) pc.onclick = async () => {
    if (!confirm('清空收件箱？')) return
    try {
      const r = await post('/dsh-mood-api/procedures', { action: 'clearInbox' })
      if (r && r.ok) { toast('已清空', 'ok'); loadProc() } else toast((r && r.error) || '失败', 'err')
    } catch (e) { toast(e.message, 'err') }
  }
  const psc = $('procScaffold')
  if (psc) psc.onclick = async () => {
    try {
      const r = await post('/dsh-mood-api/procedures', { action: 'scaffold' })
      if (r && r.ok) { toast('模板已生成', 'ok'); loadProc() } else toast((r && r.error) || '失败', 'err')
    } catch (e) { toast(e.message, 'err') }
  }

  /* ── 品味 ── */
  const ta = $('tasteAdd')
  if (ta) ta.onclick = async () => {
    const text = ($('tasteText').value || '').trim()
    if (!text) { toast('原则正文不能为空', 'err'); return }
    try {
      const r = await post('/dsh-mood-api/taste', {
        action: 'addPrinciple', text,
        why: ($('tasteWhy').value || '').trim(),
        unless: ($('tasteUnless').value || '').trim(),
      })
      if (r && r.ok) {
        toast('已加入', 'ok')
        $('tasteText').value = ''; $('tasteWhy').value = ''; $('tasteUnless').value = ''
        loadTaste()
      } else toast((r && r.error) || '失败', 'err')
    } catch (e) { toast(e.message, 'err') }
  }

  /* ── 睡眠：手动操作 ── */
  function refreshSleepAll() {
    loadSleepState()
    loadSleepSchedule()
    loadSleepHistory()
    loadSleepSteps()
  }

  const sg = $('sleepGo')
  if (sg) sg.onclick = async () => {
    try {
      const r = await post('/dsh-mind-api/sleep/enter', { manual: true })
      if (r && r.ok) { toast('已让她去睡（2 小时内不自动唤醒）', 'ok'); refreshSleepAll() }
      else toast((r && r.error) || '失败', 'err')
    } catch (e) { toast(e.message, 'err') }
  }

  const sw = $('sleepWake')
  if (sw) sw.onclick = async () => {
    try {
      const r = await post('/dsh-mind-api/sleep/wake', { manual: true })
      if (r && r.ok) { toast('已叫醒（2 小时内不自动入睡）', 'ok'); refreshSleepAll() }
      else toast((r && r.error) || '失败', 'err')
    } catch (e) { toast(e.message, 'err') }
  }

  const sh = $('sleepHeal')
  if (sh) sh.onclick = async () => {
    try {
      const r = await post('/dsh-mind-api/sleep/heal', {})
      if (r && r.ok) {
        toast('状态已修复：' + (SLEEP_TONE[r.sleep.state] || {}).label, 'ok')
        refreshSleepAll()
      } else toast((r && r.error) || '修复失败', 'err')
    } catch (e) { toast(e.message, 'err') }
  }

  const sa = $('schedAdd')
  if (sa) sa.onclick = async () => {
    try {
      const r = await api('/dsh-mind-api/sleep/schedule')
      const cfg = (r && r.schedule) || {}
      const wins = (cfg.windows || []).concat([{
        name: '新时段', start: '15:00', end: '16:00', type: 'nap', enabled: true,
      }])
      const rr = await post('/dsh-mind-api/sleep/schedule', {
        auto: cfg.auto !== false,
        preferFixedTime: cfg.preferFixedTime === true,
        windows: wins,
      })
      if (rr && rr.ok) { toast('已添加时段', 'ok'); refreshSleepAll() }
      else toast((rr && rr.error) || '失败', 'err')
    } catch (e) { toast(e.message, 'err') }
  }

  /* 疲惫值快捷键（20 / 50 / 80）*/
  document.querySelectorAll('[data-fatigue]').forEach((b) => {
    b.onclick = async () => {
      const v = Number(b.dataset.fatigue)
      try {
        const r = await post('/dsh-mind-api/sleep/fatigue', { value: v })
        if (r && r.ok) { toast('疲惫值设为 ' + Math.round(r.fatigue), 'ok'); refreshSleepAll(); loadStats() }
        else toast((r && r.error) || '失败', 'err')
      } catch (e) { toast(e.message, 'err') }
    }
  })

  const shr = $('sleepHistRefresh')
  if (shr) shr.onclick = () => { loadSleepHistory(); loadSleepState() }

  /* 自动判断 / 固定优先 开关 */
  const autoCb = $('schedAuto')
  if (autoCb) autoCb.onchange = async () => {
    try {
      await post('/dsh-mind-api/sleep/schedule', { auto: autoCb.checked })
      refreshSleepAll()
    } catch (e) { toast(e.message, 'err') }
  }
  const fixedCb = $('schedFixed')
  if (fixedCb) fixedCb.onchange = async () => {
    try {
      await post('/dsh-mind-api/sleep/schedule', { preferFixedTime: fixedCb.checked })
      refreshSleepAll()
    } catch (e) { toast(e.message, 'err') }
  }

  /* ── 设置页按钮 ── */
  const setSave = $('settingsSave')
  if (setSave) setSave.onclick = () => saveSettings()
  const setReset = $('settingsReset')
  if (setReset) setReset.onclick = () => resetAllSettings()

  /* ── 消费 / 系统刷新 ── */
  const tr = $('tokenRefresh')
  if (tr) tr.onclick = loadTokenView
  const sr = $('sysRefresh')
  if (sr) sr.onclick = loadSysConn

  $('skyPanelHead').onclick = () => setExplore($('skyPanel').inert)
  $('panelClose').onclick = () => { setExplore(false); $('skyPanelHead').focus() }
  /* ── 键盘：Esc 关闭 ── */
  document.addEventListener('keydown', (ev) => {
    if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === '/' && currentView==='sky' && !$('memModal').classList.contains('open') && !/INPUT|TEXTAREA/.test(ev.target.tagName)) {
      ev.preventDefault(); toggleMenu(false); setExplore(false); hideDrawer(); setImmersive(false); $('skySearch').focus()
    }
    if (ev.key === 'Escape') {
      if (document.body.classList.contains('menu-open')) { toggleMenu(false); $('menuToggle').focus() }
      else if ($('memModal').classList.contains('open')) closeModal()
      else if ($('skyDrawer').classList.contains('open')) hideDrawer()
      else if (!$('skyPanel').inert) setExplore(false)
      else setImmersive(false)
    }
  })

  /* ── 提示语：首次交互后淡出 ──
     注意：canvas 是 initSky() 里动态创建的，而 bindEvents() 在 initSky() 之前跑，
     所以这里不能查 #sky-canvas（早查一定是 null，提示语永远不消失）。
     改成监听一直存在的 #skyStage，交互冒泡上来即可。 */
  const stageForHint = $('skyStage')
  if (stageForHint) {
    const fade = () => {
      const hint = $('skyHint')
      if (hint) hint.classList.add('hide')
    }
    stageForHint.addEventListener('pointerdown', fade, { once: true })
    stageForHint.addEventListener('wheel', fade, { once: true, passive: true })
  }
}

/* ═══════════════════════════════════════════════════════════════════
   启动
   ═══════════════════════════════════════════════════════════════════ */

/* ═══════════════════════════════════════════════════════════════════
   演示 / 录屏模式（?mask=1）
   记忆正文属于私密数据，录屏或演示时需要打码。
   只影响正文类节点，类型/时间/重要度/来源这些"结构性信息"保持清晰。
   ═══════════════════════════════════════════════════════════════════ */

function applyDemoMask() {
  let on = false
  try {
    const q = new URLSearchParams(location.search || '')
    on = q.get('mask') === '1' || q.get('demo') === '1'
  } catch (e) { on = false }
  if (!on) return
  document.documentElement.classList.add('mask-memory')
  const badge = el('div', 'mask-badge')
  badge.textContent = '演示模式 · 记忆正文已打码'
  document.body.appendChild(badge)
}

function bootStep(pct, tip) {
  const bar = $('bootBar')
  if (bar) bar.style.width = pct + '%'
  const t = $('bootTip')
  if (t && tip) t.textContent = tip
}

function bootDone() {
  const b = $('boot')
  if (!b) return
  bootStep(100, '就绪')
  setTimeout(() => {
    b.classList.add('is-done')
    setTimeout(() => { try { b.remove() } catch (e) {} }, 720)
  }, 60)
}

async function boot() {
  applyDemoMask()
  bootStep(12, '读取统计')
  buildNav()
  initRail()
  bindEvents()
  try { bindCompanion() } catch (e) {}
  try { syncTopTitle(currentView) } catch (e) {}
  const statsReady = loadStats()
  bootStep(48, '绘制记忆星图')
  await Promise.all([statsReady, initSky()])
  bootStep(88, '准备就绪')
  switchView(location.hash.slice(1))
  bootDone()

  // 周期刷新统计与最近
  setInterval(() => { try { loadStats() } catch (e) {} }, 30000)
  setInterval(() => { if (currentView === 'sky') try { renderRecent() } catch (e) {} }, 60000)

  // 窗口尺寸变化：星图重算 + 标签重排
  window.addEventListener('resize', () => {
    if (U) { U.resize(); updateLabels() }
  })
}

function startPanel() {
  boot().catch(error => { bootDone(); toast('面板加载失败：' + error.message, 'err') })
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startPanel)
else startPanel()
