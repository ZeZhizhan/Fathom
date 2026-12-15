// dsh-mind 离线单测：向量检索（不联网、不碰真实库）
// 用伪造的 fetch 模拟 /embeddings，验证存储、打分、降级与混合排序。

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { openDb } from '../lib/db.js'
import { createMemoryStore } from '../lib/memory.js'
import {
  packVec, unpackVec, normalizeInPlace, dot, cosine, semScore,
  createVectorStore, createEmbedder, EMBED_DEFAULTS, apiRootOf,
} from '../lib/embed.js'

function tmpDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mind-embed-'))
  return { dir, db: openDb(path.join(dir, 'memory.db')) }
}

/** 造一个固定维度的归一化向量（用它当"语义"） */
function vec(...xs) { return normalizeInPlace(Float32Array.from(xs)) }

test('向量编解码：Float32 往返无损，BLOB 长度正确', () => {
  const v = Float32Array.from([0.25, -1.5, 3, 1e-3])
  const buf = packVec(v)
  assert.equal(buf.byteLength, 16)
  const back = unpackVec(buf)
  assert.equal(back.length, 4)
  for (let i = 0; i < v.length; i++) assert.ok(Math.abs(back[i] - v[i]) < 1e-7)
})

test('归一化后点积 = 余弦，且自相似为 1', () => {
  const a = vec(1, 2, 3)
  const b = vec(3, 2, 1)
  assert.ok(Math.abs(Math.hypot(...a) - 1) < 1e-6)
  assert.ok(Math.abs(dot(a, a) - 1) < 1e-6)
  assert.ok(Math.abs(dot(a, b) - cosine(Float32Array.from([1, 2, 3]), Float32Array.from([3, 2, 1]))) < 1e-6)
})

test('semScore：真实数据校准点（噪声封 0，相关接近 1）', () => {
  assert.equal(semScore(0.30), 0)      // 无关查询实测最高 0.34 → 必须封 0
  assert.equal(semScore(0.40), 0)
  assert.ok(semScore(0.55) > 0.4 && semScore(0.55) < 0.6)
  assert.ok(semScore(0.727) > 0.85)
  assert.equal(semScore(0.80), 1)
  assert.equal(semScore(NaN), 0)
})

test('向量表：写入/待补/过期判定/孤儿清理', () => {
  const { db } = tmpDb()
  const store = createMemoryStore(db)
  const vs = createVectorStore(db)
  const a = store.note({ kind: 'fact', text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' }).id
  const b = store.note({ kind: 'fact', text: '他晚饭常点麻辣拌，肉肠加一块饼。' }).id

  assert.equal(vs.stats().pending, 2)
  vs.upsert({ memoryId: a, model: 'm', dim: 3, vec: vec(1, 0, 0), text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' })
  assert.equal(vs.stats().pending, 1)
  assert.equal(vs.stats().vectors, 1)

  // 原文变了 → 该条重新算作"过期"
  db.prepare('UPDATE memories SET text = ? WHERE id = ?').run('他玩的是英雄联盟，最近在打排位。', a)
  assert.equal(vs.stats().stale, 1)
  assert.ok(vs.stats().pending >= 1)

  // 遗忘后向量成孤儿 → prune 清掉（用有向量的那条来验）
  db.prepare("UPDATE memories SET status='deleted' WHERE id = ?").run(a)
  const prunedNow = vs.prune()
  assert.equal(typeof prunedNow, 'number')
  assert.ok(prunedNow >= 1, '被删除的记忆留下的向量必须能被 prune 清掉')
  assert.equal(vs.prune(), 0, '重复 prune 不应再删（幂等）')
})

test('近邻检索：余弦降序、按 minCos 过滤', () => {
  const { db } = tmpDb()
  const vs = createVectorStore(db)
  vs.upsert({ memoryId: 'm1', model: 'm', dim: 3, vec: vec(1, 0, 0), text: 'x' })
  vs.upsert({ memoryId: 'm2', model: 'm', dim: 3, vec: vec(0, 1, 0), text: 'y' })
  vs.upsert({ memoryId: 'm3', model: 'm', dim: 3, vec: vec(0.7, 0.7, 0), text: 'z' })
  const near = vs.neighbors(vec(1, 0, 0), { limit: 10 })
  assert.deepEqual(near.map((n) => n.id), ['m1', 'm3', 'm2'])
  assert.ok(near[0].cos > 0.999)
  assert.equal(vs.neighbors(vec(1, 0, 0), { minCos: 0.99 }).length, 1)
})

test('混合检索：关键词全不命中也能靠语义召回（同义改写）', () => {
  const { db } = tmpDb()
  const store = createMemoryStore(db)
  const vs = createVectorStore(db)
  const a = store.note({ kind: 'fact', text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' }).id
  const b = store.note({ kind: 'fact', text: '他晚饭常点麻辣拌，肉肠加一块饼。' }).id
  vs.upsert({ memoryId: a, model: 'm', dim: 4, vec: vec(1, 0, 0, 0), text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' })
  vs.upsert({ memoryId: b, model: 'm', dim: 4, vec: vec(0, 1, 0, 0), text: '他晚饭常点麻辣拌，肉肠加一块饼。' })

  const q = '他平时玩什么网游'      // 与正文没有共同 bigram
  const ftsOnly = store.search(q, { k: 3, minScore: 0 })
  assert.equal(ftsOnly.length, 0, '纯关键词必须查不到（这就是改造前的病根）')

  const semOnly = store.search(q, { k: 3, minScore: 0, queryVec: vec(1, 0, 0, 0), semMinScore: 0 })
  assert.equal(semOnly.length, 1)
  assert.equal(semOnly[0].id, a)
  assert.ok(semOnly[0].why.semantic > 0.9)
  assert.equal(semOnly[0].why.keyword, 0)
})

test('混合检索：无关提问不会靠语义噪声混进结果', () => {
  const { db } = tmpDb()
  const store = createMemoryStore(db)
  const vs = createVectorStore(db)
  const a = store.note({ kind: 'fact', text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' }).id
  vs.upsert({ memoryId: a, model: 'm', dim: 4, vec: vec(1, 0, 0, 0), text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' })
  // 正交向量 → cos 0 → semScore 0 → 低于 semGate，不应进候选
  const hits = store.search('量子色动力学重整化群', { k: 3, minScore: 0, queryVec: vec(0, 0, 0, 1), semMinScore: 0 })
  assert.equal(hits.length, 0)
})

test('不传 queryVec 时行为与接入前一致（回归护栏）', () => {
  const { db } = tmpDb()
  const store = createMemoryStore(db)
  const vs = createVectorStore(db)
  const a = store.note({ kind: 'fact', text: '读书会的日期是每年10月29日。' }).id
  vs.upsert({ memoryId: a, model: 'm', dim: 3, vec: vec(1, 0, 0), text: '读书会的日期是每年10月29日。' })
  const hits = store.search('他读书会日期', { k: 3, minScore: 0.1 })
  assert.ok(hits.length >= 1)
  assert.equal(hits[0].why.semantic, 0)      // 没有语义分参与
  assert.ok(hits[0].why.keyword > 0)
})

test('embedder：按 index 对齐顺序、维度/批量正确、失败重试后抛错', async () => {
  const calls = []
  let failNext = 0
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    if (failNext > 0) { failNext--; return { ok: false, status: 500, text: async () => 'boom' } }
    // 故意按倒序返回，验证按 index 排序
    const data = body.input.map((t, i) => ({ index: i, embedding: Array.from({ length: body.dimensions }, (_, d) => (i === 0 ? 1 : 0) + d * 0.01) })).reverse()
    return { ok: true, status: 200, text: async () => JSON.stringify({ data }) }
  }
  const em = createEmbedder({ baseUrl: 'http://x/v1', apiKey: 'k', model: 'm', dimensions: 8, batch: 2, fetchImpl: fakeFetch })
  assert.equal(em.enabled, true)
  const out = await em.embed(['甲', '乙', '丙'])
  assert.equal(out.length, 3)
  assert.equal(out[0].length, 8)
  assert.ok(Math.abs(Math.hypot(...out[0]) - 1) < 1e-6, '必须已归一化')
  assert.equal(calls.length, 2)              // 3 条 / 每批 2 = 2 次
  assert.equal(calls[0].model, 'm')
  assert.equal(calls[0].dimensions, 8)

  failNext = 2                               // 每次请求重试一次 → 2 次都失败后抛错
  await assert.rejects(() => em.embed(['x']), /HTTP 500/)
  assert.ok(em.stats().errors >= 1)
})

test('embedder：缺 key 时 enabled=false 且调用抛错（上层据此降级）', async () => {
  const em = createEmbedder({ baseUrl: 'http://x/v1', apiKey: '', fetchImpl: async () => ({ ok: true, text: async () => '{}' }) })
  assert.equal(em.enabled, false)
  await assert.rejects(() => em.embedOne('x'), /未启用/)
})

test('换模型/换维度：旧向量不会被拿去硬算（避免"看着像但不成立"的分数）', () => {
  const { db } = tmpDb()
  const store = createMemoryStore(db)
  const vs = createVectorStore(db)
  const a = store.note({ kind: 'fact', text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' }).id
  vs.upsert({ memoryId: a, model: 'old-model', dim: 3, vec: vec(1, 0, 0), text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' })

  // 同维度但模型不同 → 语义分必须为 0（还能靠关键词命中，但不能假装语义相似）
  const sameDimOtherModel = store.search('他玩什么游戏', { k: 3, minScore: 0, queryVec: vec(1, 0, 0), semMinScore: 0, vecModel: 'new-model' })
  assert.ok(sameDimOtherModel.every((h) => h.why.semantic === 0), '模型不同不能被当成同一语义空间')

  // 同模型但维度不同 → 同样不产生语义分（点积截断会算出假分）
  const otherDim = store.search('他玩什么游戏', { k: 3, minScore: 0, queryVec: vec(1, 0, 0, 0), semMinScore: 0, vecModel: 'old-model' })
  assert.ok(otherDim.every((h) => h.why.semantic === 0), '维度不同必须跳过')

  // 只有关键词、没有语义时，纯语义才能召回的那种提问查不到 → 证明语义确实没参与
  const paraphrase = store.search('他平时玩什么网游', { k: 3, minScore: 0, queryVec: vec(1, 0, 0), semMinScore: 0, vecModel: 'new-model' })
  assert.equal(paraphrase.length, 0, '模型不匹配时不应出现语义召回')

  // 模型+维度都匹配 → 正常命中
  const ok = store.search('他玩什么游戏', { k: 3, minScore: 0, queryVec: vec(1, 0, 0), semMinScore: 0, vecModel: 'old-model' })
  assert.equal(ok.length, 1)
  assert.equal(ok[0].why.semantic, 1)

  // 待补队列要把"模型不对"的记忆算进去（否则换了模型永远不回填）
  assert.equal(vs.pending(10, { model: 'old-model', dim: 3 }).length, 0)
  assert.equal(vs.pending(10, { model: 'new-model', dim: 3 }).length, 1)
  assert.equal(vs.pending(10, { model: 'new-model', dim: 4 }).length, 1)
})


// ── 以下是 2026-11-09 独立复核发现的回归用例（P0/P1）──

test('P0-1 回归：关键词候选的语义分来自缓存时必须取 .vec（不是缓存条目对象）', () => {
  const { db } = tmpDb()
  const store = createMemoryStore(db)
  // 40 条"语义近邻"（余弦 0.52，占满 neighbors 的 40 条名额）+ 5 条"关键词命中"（余弦 0.6）
  // → 后 5 条不在近邻列表里，语义分只能由"填充循环"从缓存补，正是出 bug 的那条路径
  // 正文用不同汉字区分，避免被 note() 的"相似合并"（≥0.75）并成一条
  const uniq = (n) => String.fromCharCode(0x4e00 + n)
  for (let i = 1; i <= 40; i++) {
    const text = '普通' + uniq(i * 3)
    const r = store.note({ kind: 'fact', text })
    assert.ok(!r.duplicateOf, '夹具不能互相合并')
    store.vecUpsert({ memoryId: r.id, model: 'm', dim: 3, vec: vec(0.52, 0.854, 0), text })
  }
  const targets = []
  for (let i = 1; i <= 5; i++) {
    const text = '目标词' + uniq(500 + i * 3)
    const r = store.note({ kind: 'fact', text })
    assert.ok(!r.duplicateOf, '夹具不能互相合并')
    store.vecUpsert({ memoryId: r.id, model: 'm', dim: 3, vec: vec(0.6, 0.8, 0), text })
    targets.push(r.id)
  }
  const hits = store.search('目标词', { k: 5, minScore: 0, queryVec: vec(1, 0, 0), semMinScore: 0, vecModel: 'm' })
  assert.equal(hits.length, 5)
  for (const h of hits) {
    assert.ok(targets.includes(h.id), '前 5 名应是关键词命中的 5 条')
    assert.ok(h.why.cos > 0.55, '语义分必须来自真实点积，不能是 0：' + JSON.stringify(h.why))
    assert.ok(h.why.semantic > 0.5)
  }
})

test('P0-2 回归：被遗忘/被 kinds 排除的记忆不能被语义通道重新召回', () => {
  const { db } = tmpDb()
  const store = createMemoryStore(db)
  const gone = store.note({ kind: 'fact', text: '麻辣拌：他晚饭常点，肉肠加一块饼。' }).id
  const epi = store.note({ kind: 'episode', text: '那天他吃了麻辣拌配米饭。' }).id
  for (const id of [gone, epi]) {
    const text = store.get(id).text
    store.vecUpsert({ memoryId: id, model: 'm', dim: 3, vec: vec(1, 0, 0), text })
  }
  const q = '他平时晚饭爱吃啥'   // 无共同 bigram → 只能靠语义
  const before = store.search(q, { k: 5, minScore: 0, queryVec: vec(1, 0, 0), semMinScore: 0, vecModel: 'm' })
  assert.equal(before.length, 2)

  // ① 彻底遗忘 → status=deleted，向量也一起删掉，绝不能再被召回
  store.forget(gone, { tier: 3, reason: 'test' })
  assert.equal(store.vecStats().vectors, 1, '遗忘时必须同步删向量（不能等 60s prune）')
  const afterForget = store.search(q, { k: 5, minScore: 0, queryVec: vec(1, 0, 0), semMinScore: 0, vecModel: 'm' })
  assert.ok(!afterForget.some((h) => h.id === gone), '被遗忘的记忆不能靠向量回来')

  // ② kinds 过滤：只要 fact，episode 不应借语义混进来
  const onlyFact = store.search(q, { k: 5, minScore: 0, queryVec: vec(1, 0, 0), semMinScore: 0, vecModel: 'm', kinds: ['fact'] })
  assert.equal(onlyFact.length, 0, 'kinds 过滤必须对语义通道同样生效')
})

test('P1-7 回归：provider 忽略 dimensions 时按实际维度记账（不会永远"待补"）', async () => {
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body)
    const data = body.input.map((t, i) => ({ index: i, embedding: [1, 0, 0] }))   // 固定 3 维
    return { ok: true, status: 200, text: async () => JSON.stringify({ data }) }
  }
  const em = createEmbedder({ baseUrl: 'http://x/v1', apiKey: 'k', model: 'm', dimensions: 8, fetchImpl: fakeFetch })
  assert.equal(em.effectiveDimensions(), 8, '还没调用前按配置值'
  )
  const v = await em.embedOne('x')
  assert.equal(v.length, 3)
  assert.equal(em.effectiveDimensions(), 3, '调用后按实际返回长度')
})

test('P2 回归：readCredentialRef 只认 refs 段、缺失返回空串', async () => {
  const os2 = await import('node:os')
  const path2 = await import('node:path')
  const { readCredentialRef } = await import('../lib/pointer.js')
  const home = fs.mkdtempSync(path2.join(os2.tmpdir(), 'dsh-cred-'))
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    assert.equal(readCredentialRef('ALI_API_KEY'), '', '没有凭据文件时必须返回空串')
    fs.writeFileSync(path2.join(home, '.credentials.yaml'),
      ['version: 1', 'records:', '  a:', '    kind: grant', 'refs:', '  ALI_API_KEY: fixture-only-not-a-key', '  OTHER: \'v2\'', ''].join('\n'))
    assert.equal(readCredentialRef('ALI_API_KEY'), 'fixture-only-not-a-key')
    assert.equal(readCredentialRef('OTHER'), 'v2', '引号要剥掉')
    assert.equal(readCredentialRef('NOPE'), '')
    assert.equal(readCredentialRef(''), '')
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('默认值安全：向量能力默认关闭、维度/模型有默认', () => {
  assert.equal(EMBED_DEFAULTS.dimensions, 512)
  assert.ok(EMBED_DEFAULTS.model.startsWith('text-embedding'))
  assert.ok(EMBED_DEFAULTS.batch <= 10)
})

test('地址容错：用户直接粘 …/v1/embeddings 时不能拼成双端点', async () => {
  assert.equal(apiRootOf('https://h/v1/embeddings'), 'https://h/v1')
  assert.equal(apiRootOf('https://h/v1/embeddings/'), 'https://h/v1')
  assert.equal(apiRootOf('https://h/v1'), 'https://h/v1')
  assert.equal(apiRootOf('https://h/v1/'), 'https://h/v1')
  assert.equal(apiRootOf(''), '')

  const urls = []
  const fakeFetch = async (url, init) => {
    urls.push(url)
    const body = JSON.parse(init.body)
    const data = body.input.map((x, i) => ({ index: i, embedding: [1, 0, 0, 0] }))
    return { ok: true, status: 200, text: async () => JSON.stringify({ data }) }
  }
  // baseUrl 粘成完整端点
  const em = createEmbedder({ baseUrl: 'https://h/v1/embeddings', apiKey: 'k', model: 'm', dimensions: 4, fetchImpl: fakeFetch })
  await em.embedOne('x')
  assert.deepEqual(urls, ['https://h/v1/embeddings'], '不能出现 /v1/embeddings/embeddings')
  assert.equal(em.apiRoot(), 'https://h/v1', 'API 根用于拼 /models')

  // 正常根地址仍然工作
  urls.length = 0
  const em2 = createEmbedder({ baseUrl: 'https://h/v1', apiKey: 'k', model: 'm', dimensions: 4, fetchImpl: fakeFetch })
  await em2.embedOne('x')
  assert.deepEqual(urls, ['https://h/v1/embeddings'])
})
