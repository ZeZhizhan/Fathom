#!/usr/bin/env node
// dsh-mind / scripts/eval-recall.mjs —— 检索质量评测 + 权重校准台
//
// 用法：
//   node scripts/eval-recall.mjs                 # 拷一份真实库到临时目录评测，不动线上数据
//   node scripts/eval-recall.mjs --db <路径>     # 指定库（会写入 memory_vecs，建议先用副本）
//   node scripts/eval-recall.mjs --json          # 只输出 JSON（给自动化用）
//
// 做什么：
//   ① 用真实 embedding 接口把库里每条 active 记忆向量化（写进 memory_vecs）
//   ② 跑一组人工标注的中文查询，对比【纯 bigram FTS】与【FTS+向量混合】的命中
//   ③ 打印 top-3、命中情况、语义分，用来调 semScore 的 lo/hi 与权重
//
// 密钥来源：--key → DSH_MIND_EMBED_KEY → OPENAI_API_KEY → ALI_API_KEY → DSH 凭据库 refs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDb } from '../lib/db.js'
import { createMemoryStore } from '../lib/memory.js'
import { createEmbedder, createVectorStore, EMBED_DEFAULTS } from '../lib/embed.js'
import { readCredentialRef, dshHome } from '../lib/pointer.js'

const args = process.argv.slice(2)
function arg(name, def = '') {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def
}
const asJson = args.includes('--json')

function resolveKey() {
  const direct = arg('key')
  if (direct) return direct
  for (const n of ['DSH_MIND_EMBED_KEY', 'OPENAI_API_KEY', 'ALI_API_KEY']) {
    const v = process.env[n]
    if (v && v.trim()) return v.trim()
  }
  return readCredentialRef('ALI_API_KEY')
}

// ── 标注集：query → 期望命中的记忆关键词（命中任一即算 hit）──
const CASES = arg('cases') ? JSON.parse(fs.readFileSync(arg('cases'), 'utf8')) : [
  { q: '周末去哪里看书', gold: ['图书馆', '书店'] },
  { q: '平常喝什么茶', gold: ['乌龙茶', '红茶', '绿茶'] },
  { q: '下次读书会的安排', gold: ['读书会', '分享会'] },
  { q: '量子色动力学重整化群', gold: [], negative: true },
]

const model = arg('model', EMBED_DEFAULTS.model)
const dimensions = Number(arg('dim', EMBED_DEFAULTS.dimensions))
const baseUrl = arg('base', EMBED_DEFAULTS.baseUrl)
const apiKey = resolveKey()
if (!apiKey) { console.error('没有可用的 embedding 密钥（--key / DSH_MIND_EMBED_KEY / OPENAI_API_KEY / ALI_API_KEY / 凭据库 refs）'); process.exit(2) }

// ── 选库：默认拷贝真实库到临时目录 ──
let dbPath = arg('db', '')
let tmpDir = ''
if (!dbPath) {
  const live = path.join(dshHome(), 'dsh-mind', 'memory.db')
  if (!fs.existsSync(live)) { console.error('找不到真实库：' + live + '（用 --db 指定）'); process.exit(2) }
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mind-eval-'))
  for (const f of ['memory.db', 'memory.db-wal', 'memory.db-shm']) {
    if (fs.existsSync(live + '-' + f.split('-').pop()) || f === 'memory.db') fs.copyFileSync(path.join(path.dirname(live), f), path.join(tmpDir, f))
  }
  dbPath = path.join(tmpDir, 'memory.db')
}

const db = openDb(dbPath)
const store = createMemoryStore(db)
const embedder = createEmbedder({ baseUrl, apiKey, model, dimensions, log: () => {} })
const vecs = createVectorStore(db)
if (!embedder.enabled) { console.error('embedder 未启用'); process.exit(2) }

const rows = db.prepare("SELECT id, text FROM memories WHERE status='active' ORDER BY created_at DESC").all()
process.stderr.write(`索引 ${rows.length} 条记忆（${model}/${dimensions} 维）…\n`)

let indexed = 0
for (let i = 0; i < rows.length; i += 10) {
  const chunk = rows.slice(i, i + 10)
  let out
  try { out = await embedder.embed(chunk.map((r) => r.text)) } catch (e) { console.error('  批次失败：' + e.message); continue }
  chunk.forEach((r, j) => { if (out[j]) { vecs.upsert({ memoryId: r.id, model, dim: out[j].length, vec: out[j], text: r.text }); indexed++ } })
}
process.stderr.write(`完成 ${indexed} 条\n`)

const results = []
for (const c of CASES) {
  let qv = null
  try { qv = await embedder.embedOne(c.q) } catch (e) { qv = null }
  const fts = store.search(c.q, { k: 3, minScore: 0 })
  const hyb = qv ? store.search(c.q, { k: 3, minScore: 0, queryVec: qv, semMinScore: 0 }) : []
  const judge = (hits) => hits.some((h) => c.gold.some((g) => String(h.text || '').includes(g)))
  const neg = (hits) => hits.filter((h) => !c.negative || true).length
  results.push({
    q: c.q,
    gold: c.gold,
    fts: fts.map((h) => ({ text: h.text, score: h.score, why: h.why })),
    hybrid: hyb.map((h) => ({ text: h.text, score: h.score, why: h.why })),
    ftsHit: judge(fts),
    hybridHit: judge(hyb),
    ftsN: fts.length,
    hybridN: hyb.length,
  })
}

if (asJson) {
  console.log(JSON.stringify({ model, dimensions, indexed, results }, null, 2))
} else {
  const trunc = (s, n = 34) => (String(s || '').length > n ? String(s).slice(0, n) + '…' : String(s || ''))
  console.log(`\n模型 ${model} / ${dimensions} 维 · 已索引 ${indexed}/${rows.length} 条\n` + '='.repeat(92))
  for (const r of results) {
    const mark = r.gold.length === 0 ? (r.hybridN === 0 && r.ftsN === 0 ? '✓ 负例正确无命中' : '✗ 负例却命中') : (r.hybridHit ? (r.ftsHit ? '✓ 都中' : '✓ 向量救回') : '✗ 未中')
    console.log(`\n【${r.q}】 ${mark}   gold: ${r.gold.join(' / ') || '(无)'}`)
    for (const [label, list] of [['FTS', r.fts], ['混合', r.hybrid]]) {
      console.log(`  ${label.padEnd(3)} ${list.length ? '' : '(空)'}`)
      for (const h of list) {
        const w = h.why || {}
        console.log(`      ${String(h.score.toFixed(3))}  语义${String(w.semantic ?? '-')} 词${String(w.keyword ?? '-')}  ${trunc(h.text)}`)
      }
    }
  }
  const pos = results.filter((r) => r.gold.length > 0)
  const neg = results.filter((r) => r.gold.length === 0)
  const rate = (k) => (pos.filter((r) => r[k]).length + '/' + pos.length)
  console.log('\n' + '='.repeat(92))
  console.log(`命中率：FTS ${rate('ftsHit')}  →  混合 ${rate('hybridHit')}`)
  for (const r of neg) console.log(`负例「${r.q}」：FTS ${r.ftsN} 条 / 混合 ${r.hybridN} 条`)
}
db.close()
if (tmpDir) { try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {} }
