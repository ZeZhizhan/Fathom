import test from 'node:test'
import assert from 'node:assert/strict'
import { openDb } from '../lib/db.js'
import { createMemoryStore } from '../lib/memory.js'
import { createVectorStore, createEmbedder, cosine, dot } from '../lib/embed.js'
import { buildInjectBlock } from '../lib/retrieve.js'

function setup(t) {
  const db = openDb(':memory:')
  t.after(() => db.close())
  const store = createMemoryStore(db)
  function add(text, vec, fields = {}) {
    const { id } = store.note({ text, ...fields })
    if (vec) assert.ok(store.vecUpsert({ memoryId: id, text, vec, model: 'test', dim: vec.length }))
    return id
  }
  return { db, store, add }
}
const query = { queryVec: [1, 0], vecModel: 'test', k: 2, minScore: 0.4 }

test('写入保留扩展类型，否定、日期、对象、细节、可见范围及确认状态不同的事实不合并', t => {
  const { store } = setup(t)
  for (const kind of ['preference', 'plan', 'profile', 'relationship', 'promise', 'conflict', 'insight', 'milestone']) {
    const { id } = store.note({ text: '偏爱乌龙茶', kind })
    assert.equal(store.get(id).kind, kind)
  }
  const fact = (text, fields) => store.note({ kind: 'fact', text, ...fields })
  const text = '用户每周一早晨喜欢喝咖啡'
  const first = fact(text)
  for (const s of [text.replace('喜欢','不喜欢'), text.replace('一','二'), text.replace('咖啡','红茶'), text + '，加两块糖']) {
    assert.equal(fact(s).duplicateOf, undefined, s)
  }
  assert.equal(fact(text, { visibility: 'public' }).duplicateOf, undefined)
  assert.equal(fact(text, { confirmed: true }).duplicateOf, undefined)
  assert.equal(fact(text + '。').duplicateOf, first.id)
  assert.ok(!fact('每月 12 日需要提交报告').duplicateOf)
  assert.ok(!fact('每月 13 日需要提交报告').duplicateOf)
})

test('纠正后只召回有效版本，保留来源、可见范围、实体与历史，不召回已过期的条目', t => {
  const { store, db, add } = setup(t)
  const id = add('周一去老车站', [1, 0], { visibility: 'public', entities: ['车站'] })
  const { newId } = store.correct(id, { newText: '周二去新车站' })
  assert.equal(store.get(newId).prev_id, id)
  assert.equal(store.get(newId).visibility, 'public')
  assert.equal(store.get(id).text, '周一去老车站')
  assert.ok(db.prepare('SELECT 1 FROM relations WHERE src_id=?').get(newId))
  add('老车站临时通知', [1, 0], { expires_at: Date.now() - 1000 })
  // 新版本仍能命中共用实体‘车站’，只有被替换的旧断言和过期通知不得返回。
  assert.deepEqual(store.search('老车站', query).map(h => h.id), [newId])
  assert.equal(store.search('新车站', { visibility: 'public' })[0].id, newId)
  assert.ok(!store.vecPending(100).some(r => r.text.includes('老车站')))
})

test('纠正写入失败时回滚整个版本链', t => {
  const { store, db, add } = setup(t)
  const id = add('春日计划', [1, 0])
  db.exec(`CREATE TRIGGER stop_write BEFORE INSERT ON memories BEGIN SELECT RAISE(ABORT, 'test failure'); END`)
  assert.throws(() => store.correct(id, { newText: '冬日计划' }), /test failure/)
  assert.equal(store.get(id).version, 1)
  assert.equal(store.get(id).decay, 1)
  assert.equal(store.search('春日计划', query)[0].id, id)
})

test('向量补全期间精确关键词仍能召回，预览不增加访问次数', t => {
  const { store, add } = setup(t)
  const exact = add('早晨去看流星雨')
  add('本地天气预报', [0.7, 0.7])
  const options = { ...query, minScore: 0.45, trackAccess: false }
  assert.ok(store.search('流星雨', options).some(h => h.id === exact))
  assert.equal(store.get(exact).access_count, 0)
  assert.ok(store.vecUpsert({ memoryId: exact, model: 'test', dim: 2, text: '早晨去看流星雨', vec: [0, 1] }))
  assert.ok(store.search('流星雨', options).some(h => h.id === exact))
})

test('语义 Top-K 先过滤权限、过期时间和类型，过期向量不挤占有效候选', t => {
  const { store, add, db } = setup(t)
  const target = add('下午喝绿茶', [0.8, 0.6], { visibility: 'public' })
  for (let i = 0; i < 48; i++) add(`样本${i}`, [1, 0], i % 2 ? { visibility: 'public', kind: 'skill' } : {})
  const options = { ...query, visibility: 'public', kinds: ['episode'] }
  assert.equal(store.search('饮品', options)[0]?.id, target)
  db.prepare('UPDATE memories SET text=? WHERE id=?').run('今天写代码', target)
  assert.equal(store.search('饮品', options).length, 0)
})

test('待补和覆盖率按有效行去重，孤儿不冒充覆盖，支持缓存和流式扫描', t => {
  const { db, add } = setup(t)
  const a = add('小猫', [2, 0]), b = add('小狗', [0, 2])
  add('小鸟')
  db.prepare('UPDATE memories SET text=? WHERE id=?').run('猫咪', a)
  db.prepare('UPDATE memory_vecs SET model=? WHERE memory_id=?').run('other', a)
  const vs = createVectorStore(db, { maxCachedRows: 0 })
  vs.upsert({ memoryId: 'orphan', text: 'x', model: 'test', dim: 2, vec: [1, 0] })
  const opts = { model: 'test', dim: 2 }
  assert.equal(vs.stats(opts).coverage, 0.333)
  db.prepare("DELETE FROM memory_vecs WHERE memory_id='orphan'").run()
  assert.equal(vs.stats(opts).pending, 2)
  assert.equal(vs.pending(9, opts).length, 2)
  assert.equal(vs.ensureCache(), null)
  assert.deepEqual(vs.neighbors([0, 4], { ...opts, minCos: 0.8 }), [{ id: b, cos: 1 }])
})

test('拒绝零向量、非有限分量、维度截断和错误的接口响应索引', async t => {
  const { store, add } = setup(t)
  const id = add('测试')
  for (const vec of [[0, 0], [1], [Infinity, 1], [NaN, 0]]) {
    assert.equal(store.vecUpsert({ memoryId: id, text: '测试', model: 'test', dim: 2, vec }), false)
  }
  assert.equal(cosine([1], [1, 2]), 0)
  assert.equal(dot([1], [1, 2]), 0)
  for (const data of [[{ index: 0, embedding: [0, 0] }], [{ embedding: [null, 1] }], [0, 0].map(index => ({ index, embedding: [1, 2] }))]) {
    const em = createEmbedder({ baseUrl: 'http://localhost/v1', apiKey: 'local', fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify({ data }) }) })
    await assert.rejects(em.embed(data.map(() => '示例')))
  }
})

test('预算较小时按排名保留完整的首条记忆', () => {
  const memoryHits = ['周三开会', '其他较长的次要内容'.repeat(20)].map(text => ({ text, kind: 'fact', score: 0.9 }))
  const result = buildInjectBlock({ memoryHits }, { injectBudgetChars: 60 })
  assert.ok(result.text.includes('周三开会'))
  assert.ok(result.usedChars <= 60)
})

test('管理页能找到星图 400 条之外的正文，支持翻页、排序、类型和字面量筛选', t => {
  const { add, store } = setup(t)
  const id = add('长正文'.repeat(30) + '目标_100%', null, { kind: 'profile', importance: 0, created_at: 1 })
  for (let i = 0; i < 401; i++) add(`正常样本${i}`, null, { created_at: i + 10 })
  assert.ok(!store.graphData({ limit: 400 }).nodes.some(n => n.id === id))
  assert.equal(store.list({ q: '目标_100%', kind: 'profile' }).items[0].id, id)
  assert.equal(store.list({ q: '%' }).total, 1)
  assert.equal(store.list({ sort: 'time-asc', limit: 1 }).items[0].id, id)
  assert.equal(store.list({ offset: 400 }).items.length, 2)
  assert.equal(store.list({ kind: 'profile', q: '未找到' }).total, 0)
})

test('堆选 Top-K 与完整排序一致，字节上限触发的流式扫描也能为关键词补分', t => {
  const { db, add } = setup(t)
  const entries = []
  for (let i = 1; i <= 159; i++) {
    const v = [i % 13 - 6, Math.sin(i), i % 5]
    entries.push({ id: add(`堆选样本${i}`, v), cos: cosine(v, [0, 1, 0]) })
  }
  entries.sort((a, b) => b.cos - a.cos || (a.id < b.id ? -1 : 1))
  for (const maxCachedBytes of [10, 10000]) {
    const vs = createVectorStore(db, { maxCachedBytes })
    assert.equal(!!vs.ensureCache(), maxCachedBytes > 10)
    const last = entries.at(-1)
    const keywordScores = new Map([[last.id, null]])
    const hits = vs.neighbors([0, 1, 0], { limit: 12, minCos: -1, keywordScores })
    assert.deepEqual(hits.map(h => h.id), entries.slice(0,12).map(h => h.id))
    assert.ok(Math.abs(keywordScores.get(last.id) - last.cos) < 1e-6)
  }
})
