// dsh-mind / pointer.js —— 存储指针 + mood 数据一次性导入（拷贝式，mood 文件零改动）
//
// 指针：$DSH_HOME/dsh-mind-store.json → { "default": "D:\\x", "dirs": {...} }
// 迁移：首次启动检测 dsh-mood-memory.jsonl → memories(kind=episode, source='mood-archive')
//       全程读源写新，源文件不动；迁移前自动备份到 <dataDir>/backup/<ts>/
// 回滚：卸载 dsh-mind + 重装 dsh-mood——mood 数据从未被写坏。

import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'

export function dshHome() {
  return process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
}
// 惰性求值：测试会改 DSH_HOME，路径必须在调用时算
export function pointerFile() { return join(dshHome(), 'dsh-mind-store.json') }
export function moodPointerFile() { return join(dshHome(), 'dsh-mood-store.json') }

export function readPointer() {
  try {
    if (!existsSync(pointerFile())) return { default: null, dirs: {}, migrated: undefined }
    const j = JSON.parse(readFileSync(pointerFile(), 'utf8')) || {}
    return { default: j.default || null, dirs: j.dirs || {}, migrated: j.migrated }
  } catch { return { default: null, dirs: {}, migrated: undefined } }
}

export function writePointer(p) {
  mkdirSync(dshHome(), { recursive: true })
  writeFileSync(pointerFile(), JSON.stringify(p, null, 2))
}

export function dataDir(cfg = {}) {
  const p = readPointer()
  return cfg.dataDir || p.default || join(dshHome(), 'dsh-mind')
}

/**
 * 从 DSH 的凭据库读一个具名密钥（只读，不落盘、不打印）。
 *
 * 为什么需要：DSH 的 provider config 用 `apiKeyEnv: ALI_API_KEY` 引用凭据，
 * 但这些 ref 存在 $DSH_HOME/.credentials.yaml 的 refs 段里，不一定进 process.env。
 * 插件的 embedding 想复用同一把 key，就得能读到它。
 *
 * 只认 `refs:` 段的 `NAME: value`（当前 DSH 版本的格式），读不到就返回 ''；
 * 任何异常都静默（凭据库坏了不能连带插件起不来）。绝不 log 值。
 */
export function readCredentialRef(name) {
  try {
    const key = String(name || '').trim()
    if (!key) return ''
    const file = join(dshHome(), '.credentials.yaml')
    if (!existsSync(file)) return ''
    const text = readFileSync(file, 'utf8')
    let inRefs = false
    for (const line of text.split(/\r?\n/)) {
      if (/^refs:\s*$/.test(line)) { inRefs = true; continue }
      if (!inRefs) continue
      if (/^\S/.test(line) && !/^refs:/.test(line)) { inRefs = false; continue }
      const m = line.match(/^\s+([A-Za-z0-9_.-]+):\s*(.+?)\s*$/)
      if (m && m[1] === key) return String(m[2]).replace(/^['"]|['"]$/g, '')
    }
    return ''
  } catch { return '' }
}

export function moodDataDir() {
  try {
    const j = JSON.parse(readFileSync(moodPointerFile(), 'utf8')) || {}
    return j.default || j.dir || dshHome()
  } catch { return dshHome() }
}

export function moodArchiveFile() {
  try {
    const j = JSON.parse(readFileSync(moodPointerFile(), 'utf8')) || {}
    const dir = j.default || j.dir
    return dir ? join(dir, 'dsh-mood-memory.jsonl') : join(dshHome(), 'dsh-mood-memory.jsonl')
  } catch { return join(dshHome(), 'dsh-mood-memory.jsonl') }
}

/**
 * mood memory.jsonl 行格式映射（实测字段：{id, t, s, k:'u'|'a', x}）→ 记忆行。null=跳过
 *
 * 入坑门槛（按使用者设定）：去掉 [角色名] / [引用 …] 前缀后正文不足 15 字一律不收。
 * 聊天气泡里的"嗯嗯""好呀""在吗凛凛"这类碎片进库只会污染检索，
 * 真正值得记的事实由整理（agent-note）环节单独写入，不依赖这里。
 */
const MIN_TEXT_LEN = 15
const PURE_ACK = /^(ok|okay|yes|no|嗯+|哦+|啊+|哈+|好+|对|是|行|行的|可以|没有|没事|在吗|来了|收到|知道了|行吧|好吧|随便|都行|666+)$/i
/* 系统提示词块 —— mood 归档会把整段 prompt 当成一条"消息"写进 jsonl，
 * 这种几百字的角色卡/时间头进了记忆库就是纯粹的污染物（而且会淹掉真记忆）。 */
const PROMPT_BLOCK = /^【当前时间】|【当前角色】|【角色卡|^\[dsh-mind\]|^# DSH Mind|^你是(一|个)?(支|名)?(由|高级)|^\s*<system|tool_calls?\]/

export function archiveText(raw) {
  const s = String(raw ?? '').trim()
  const clean = s
    .replace(/^\[引用[^\]]*\]\s*/, '')
    .replace(/^\[[^\]]*\]\s*/, '')
    .trim()
  return { full: s, clean }
}

export function isWorthImporting(raw) {
  const { full, clean } = archiveText(raw)
  const bare = clean.replace(/[\s。，、！？~…\.·\-—_]+/g, '')
  if (!bare) return false
  if (PURE_ACK.test(bare)) return false
  if (PROMPT_BLOCK.test(full) || PROMPT_BLOCK.test(clean)) return false
  return clean.length >= MIN_TEXT_LEN
}

export function mapMoodLine(line, { onlyUser = false } = {}) {
  try {
    const o = JSON.parse(line)
    const { full: text } = archiveText(o.x ?? o.text ?? o.content)
    if (!isWorthImporting(text)) return null               // 门槛：正文 < 15 字 / 纯应答不入库
    if (onlyUser && o.k !== 'u') return null               // onlyUser 模式只收用户消息
    if (!['u', 'a'].includes(o.k)) return null
    return {
      kind: 'episode',
      text,
      importance: o.k === 'u' ? 0.6 : 0.45,                // 用户侧记忆默认更值得留
      valence: 0,
      entities: [],
      source: 'mood-archive',
      source_refs: [o.s ? `session:${o.s}` : 'mood', `msg:${o.id || ''}`].filter((x) => x !== 'msg:'),
      confirmed: 0,
      is_inference: 0,                                     // 归档原文是真实发生过的对话
      created_at: Number(o.t) || undefined,
    }
  } catch { return null }
}

/**
 * 导入 mood 归档。store: memory.js 的 store；返回 {imported, skipped, backupDir|null}
 * 幂等：meta 表记 migrated_at，重复启动不重复导入。
 */
export function importMoodArchive(store, { db, dataDir, pointerFilePath = pointerFile(), force = false } = {}) {
  const done = db.prepare("SELECT value FROM meta WHERE key='mood_archive_imported_at'").get()
  if (done && !force) return { imported: 0, skipped: 0, reason: 'already-imported' }
  const file = moodArchiveFile()
  if (!existsSync(file)) return { imported: 0, skipped: 0, reason: 'no-mood-archive' }
  let backupDir = null
  try {
    const ts = new Date().toISOString().replace(/[:.]/g, '-')
    backupDir = join(dataDir, 'backup', ts)
    mkdirSync(backupDir, { recursive: true })
    copyFileSync(file, join(backupDir, 'dsh-mood-memory.jsonl'))
    if (existsSync(moodPointerFile())) copyFileSync(moodPointerFile(), join(backupDir, 'dsh-mood-store.json'))
  } catch { backupDir = null } // 备份失败不阻塞导入（源文件本来就只读）

  const raw = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
  let imported = 0, skipped = 0
  for (const line of raw) {
    const mapped = mapMoodLine(line)
    if (!mapped) { skipped++; continue }
    try {
      const r = store.note(mapped)
      if (r.duplicateOf) skipped++; else imported++
    } catch { skipped++ }
  }
  db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('mood_archive_imported_at', ?)").run(String(now()))
  try { writeFileSync(pointerFile, JSON.stringify({ ...(readPointer()), migrated: { at: now(), imported, skipped, from: file } }, null, 2)) } catch {}
  return { imported, skipped, backupDir }
}

function now() { return Date.now() }
