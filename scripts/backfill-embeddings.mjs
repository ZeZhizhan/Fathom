#!/usr/bin/env node
// dsh-mind / scripts/backfill-embeddings.mjs —— 给历史记忆批量建向量
//
// 用法：
//   node scripts/backfill-embeddings.mjs                 # 回填真实库（$DSH_HOME/dsh-mind/memory.db）
//   node scripts/backfill-embeddings.mjs --db <路径>     # 指定库
//   node scripts/backfill-embeddings.mjs --limit 50      # 只补 50 条
//   node scripts/backfill-embeddings.mjs --dry           # 只报告待补数量，不调接口、不写库
//   node scripts/backfill-embeddings.mjs --check         # 只测通接口（打一条探针）
//
// 幂等：只处理「没有向量」或「原文已变」的记忆，重复跑不会重复花钱。
// 配额提示：text-embedding-v4 约 ¥0.0005 / 千 token；400 字以内的记忆一条不到 1 分钱。

import fs from 'node:fs'
import path from 'node:path'
import { openDb } from '../lib/db.js'
import { createEmbedder, createVectorStore, EMBED_DEFAULTS } from '../lib/embed.js'
import { readCredentialRef, dshHome } from '../lib/pointer.js'

const args = process.argv.slice(2)
function arg(name, def = '') {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def
}
const dry = args.includes('--dry')
const check = args.includes('--check')
const limit = Number(arg('limit', '0')) || 0

function readSettings() {
  try {
    const p = path.join(dshHome(), 'dsh-mind', 'settings.json')
    if (!fs.existsSync(p)) return {}
    return JSON.parse(fs.readFileSync(p, 'utf8')) || {}
  } catch { return {} }
}
function resolveKey(s) {
  const direct = arg('key') || String(s.embedApiKey || '').trim()
  if (direct) return direct
  for (const n of ['DSH_MIND_EMBED_KEY', 'OPENAI_API_KEY', 'ALI_API_KEY']) {
    const v = process.env[n]
    if (v && v.trim()) return v.trim()
  }
  const ref = String(s.embedCredentialRef || 'ALI_API_KEY').trim()
  return ref ? readCredentialRef(ref) : ''
}

const settings = readSettings()
const baseUrl = arg('base', String(settings.embedBaseUrl || EMBED_DEFAULTS.baseUrl))
const model = arg('model', String(settings.embedModel || EMBED_DEFAULTS.model))
const dimensions = Number(arg('dim', settings.embedDimensions ?? EMBED_DEFAULTS.dimensions))
const apiKey = resolveKey(settings)
const dbPath = arg('db', path.join(dshHome(), 'dsh-mind', 'memory.db'))

if (!fs.existsSync(dbPath)) { console.error('数据库不存在：' + dbPath); process.exit(2) }
if (!apiKey) { console.error('没有可用的 embedding 密钥（--key / DSH_MIND_EMBED_KEY / OPENAI_API_KEY / ALI_API_KEY / 凭据库 refs）'); process.exit(2) }

const db = openDb(dbPath)
const vecs = createVectorStore(db)
const embedder = createEmbedder({ baseUrl, apiKey, model, dimensions, log: () => {} })

console.log(`库：${dbPath}`)
console.log(`接口：${baseUrl}  |  模型：${model} / ${dimensions} 维`)

if (check) {
  const t0 = Date.now()
  try {
    const v = await embedder.embedOne('向量接口自检：今天天气不错')
    console.log(`✓ 接口可用：${v.length} 维，${Date.now() - t0}ms`)
    process.exit(0)
  } catch (e) { console.error('✗ 接口不可用：' + (e?.message ?? e)); process.exit(1) }
}

// ⚠️ 必须按当前模型/维度统计：换模型后旧向量虽然还在，但对新模型是"不可用"的
const st0 = vecs.stats({ model, dim: embedder.effectiveDimensions() })
console.log(`现状：active ${st0.activeMemories} 条，已有向量 ${st0.vectors} 条，按当前模型/维度待补 ${st0.pending} 条（过期 ${st0.stale}，模型/维度不符 ${st0.mismatched || 0}）`)
if (dry) { console.log('（--dry：只统计，不调接口；建表是幂等 DDL，无数据写入）'); process.exit(0) }
if (embedder.enabled && embedder.effectiveDimensions() !== dimensions) {
  console.log(`提示：接口实际返回 ${embedder.effectiveDimensions()} 维（配置写的是 ${dimensions}），按实际维度记账`)
}

const pruned = vecs.prune()
if (pruned) console.log(`清理孤儿向量 ${pruned} 条`)

let done = 0
let failed = 0
for (;;) {
  // ⚠️ 必须带 model/dim：换模型或换维度后，旧向量要能被判成"待补"，
  //    否则这个脚本反而成了"换了模型却不重建"的帮凶。
  // 每次少取一点（自建 4B 服务 10 条可能要 10s+），批量自适应会再往下二分
  const rows = vecs.pending(limit ? Math.min(5, limit - done) : 5, {
    model,
    dim: embedder.effectiveDimensions(),
  })
  if (!rows.length || (limit && done >= limit)) break
  try {
    const vs = await embedder.embed(rows.map((r) => r.text))
    rows.forEach((r, i) => {
      if (!vs[i]) return
      vecs.upsert({ memoryId: r.id, model, dim: vs[i].length, vec: vs[i], text: r.text })
      done++
    })
    process.stdout.write(`  \r已回填 ${done} 条（最近一批 ${rows.length} 条，${embedder.stats().lastMs}ms）`)
  } catch (e) {
    failed++
    console.error('\n批次失败：' + (e?.message ?? e) + '（继续下一批）')
    if (failed >= 3) { console.error('连续失败 3 次，停止。'); break }
  }
}
console.log('')
const st1 = vecs.stats({ model, dim: embedder.effectiveDimensions() })
console.log(`完成：本次回填 ${done} 条；按当前模型/维度覆盖率 ${(st1.coverage * 100).toFixed(1)}%（${st1.activeMemories - st1.pending}/${st1.activeMemories}），仍待补 ${st1.pending} 条`)
if (st1.models?.length) console.log('库内模型分布：' + st1.models.map((m) => `${m.model}×${m.n}`).join(', '))
db.close()
