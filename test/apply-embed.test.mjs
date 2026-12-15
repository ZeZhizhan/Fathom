// dsh-mind 集成单测：向量注入的完整链路（session/event 预取 → system-prompt/assemble 瀑布）
//
// 用一个本地假的 OpenAI 兼容 /embeddings 服务，把"语义"写死成可预测的向量：
//   含「联盟/网游/游戏」→ [1,0,0,0]，含「麻辣拌/晚饭」→ [0,1,0,0]，其余 → [0,0,1,0]
// 这样就能断言：一句和正文没有共同 bigram 的改写提问，仍能靠语义把记忆注入。
// 全程离线（127.0.0.1）、临时目录、不碰真实库。

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mind-embed-home-'))
process.env.DSH_HOME = HOME

const { apply } = await import('../index.js')

/** 本地假 /embeddings */
function startFakeEmbeddingServer() {
  const server = http.createServer((req, res) => {
    // OpenAI 兼容的模型列表（向量设置页的「获取模型」用它）
    if (req.method === 'GET' && /\/models$/.test(String(req.url || ''))) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'fake-embed' }, { id: 'fake-embed-2' }, { id: 'bge-m3' }] }))
      return
    }
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      let body = {}
      try { body = JSON.parse(raw) } catch {}
      const inputs = Array.isArray(body.input) ? body.input : [body.input || '']
      const dim = Number(body.dimensions) || 4
      const pick = (text) => {
        const s = String(text || '')
        if (/联盟|网游|游戏|开黑/.test(s)) return 1
        if (/麻辣拌|晚饭|吃/.test(s)) return 2
        return 3
      }
      const data = inputs.map((text, index) => {
        const v = new Array(dim).fill(0)
        v[pick(text) - 1] = 1
        return { index, embedding: v }
      }).reverse()   // 故意倒序：客户端必须按 index 对齐
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
  })
}

/** 带 on（事件/瀑布）的 mock ctx */
function makeCtx() {
  const registered = { tools: [], http: null, sections: [], handlers: new Map() }
  const ctx = {
    get(key) {
      if (key === 'tools') return { register(def) { registered.tools.push(def) } }
      if (key === 'web') return { register(o) { registered.http = o } }
      if (key === 'systemPrompt') return { section(s) { registered.sections.push(s) } }
      return undefined
    },
    effect(fn) { try { return fn() } catch { return undefined } },
    on(name, fn) {
      const list = registered.handlers.get(name) || []
      list.push(fn)
      registered.handlers.set(name, list)
      return () => {}
    },
    inject() { /* mock 宿主：不需要真注入 */ },
    systemPrompt: { section(s) { registered.sections.push(s) } },
  }
  return { ctx, registered }
}

function sectionText(registered) {
  const sec = registered.sections.filter((s) => s.name === 'dsh-mind/inject').pop()
  assert.ok(sec, 'inject 节必须已注册')
  return typeof sec.text === 'function' ? sec.text() : sec.text
}

async function fireTurn(registered, userText, assemblySections) {
  // ① 模拟宿主派发 user/message（插件在这里 setQueryHint + 预取向量）
  for (const h of registered.handlers.get('session/event') || []) {
    h(null, { type: 'user/message', data: { content: userText } })
  }
  // ② 模拟宿主组装提示词：先同步取各节 text（此时只有 FTS 结果）
  const assembly = { sections: assemblySections.map((name) => ({ name, text: sectionText(registered), interpolate: false })) }
  const next = async () => assembly
  // ③ 跑瀑布：这是唯一能 await embedding 的地方
  for (const h of registered.handlers.get('system-prompt/assemble') || []) {
    await h(assembly, { agent: undefined }, next)
  }
  return assembly
}

test('语义注入链路：改写提问（无共同 bigram）也能把相关记忆注入提示词', async () => {
  const { server, port } = await startFakeEmbeddingServer()
  try {
    const { ctx, registered } = makeCtx()
    const dataDir = path.join(HOME, 'data-semantic')
    const api = apply(ctx, {
      dataDir,
      inject: true,
      withProfile: false,
      embedEnabled: true,
      embedBaseUrl: 'http://127.0.0.1:' + port + '/v1',
      embedApiKey: 'test-key',
      embedModel: 'fake-embed',
      embedDimensions: 4,
      embedTimeoutMs: 3000,
      embedAutoSync: false,
      recallMinScore: 0.45,
      embedMinScore: 0.35,
    })

    const idA = api.store.note({ kind: 'fact', text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' }).id
    const idB = api.store.note({ kind: 'fact', text: '他晚饭常点麻辣拌，肉肠加一块饼。' }).id
    // 先建好向量（等价于后台回填完成）
    api.db.prepare('INSERT INTO memory_vecs(memory_id, model, dim, vec, text, updated_at) VALUES (?,?,?,?,?,?)')
      .run(idA, 'fake-embed', 4, Buffer.from(Float32Array.from([1, 0, 0, 0]).buffer), '他玩的是英雄联盟，战绩 1/6 也照样乐呵。', Date.now())
    api.db.prepare('INSERT INTO memory_vecs(memory_id, model, dim, vec, text, updated_at) VALUES (?,?,?,?,?,?)')
      .run(idB, 'fake-embed', 4, Buffer.from(Float32Array.from([0, 1, 0, 0]).buffer), '他晚饭常点麻辣拌，肉肠加一块饼。', Date.now())

    // 关掉加密/预算干扰：把预算调大，确保记忆能进块
    const asm = await fireTurn(registered, '他平时玩什么网游', ['dsh-mind/inject', 'dsh-mood/state'])
    const inject = asm.sections.find((s) => s.name === 'dsh-mind/inject')
    assert.ok(inject, 'inject 节必须还在（瀑布是替换内容，不是删节）')
    assert.ok(inject.text.includes('英雄联盟'), '语义相近的记忆必须被注入：' + inject.text)
    assert.ok(!inject.text.includes('麻辣拌'), '不相关的记忆不能混进来')
  } finally { server.close() }
})

test('向量关闭时：瀑布不改动提示词（零回归）', async () => {
  const { ctx, registered } = makeCtx()
  const api = apply(ctx, { dataDir: path.join(HOME, 'data-off'), inject: true, embedEnabled: false })
  api.store.note({ kind: 'fact', text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' })
  const asm = await fireTurn(registered, '他平时玩什么网游', ['dsh-mind/inject'])
  const inject = asm.sections.find((s) => s.name === 'dsh-mind/inject')
  assert.equal(inject.text, '', '注入默认关闭 / 无向量时不应产生内容')
})

test('向量接口挂掉时：这一轮安静退回 FTS，不抛错、不空转', async () => {
  const { ctx, registered } = makeCtx()
  const api = apply(ctx, {
    dataDir: path.join(HOME, 'data-broken'),
    inject: true,
    // 指向一个必然拒绝连接的端口
    embedEnabled: true,
    embedBaseUrl: 'http://127.0.0.1:9/v1',
    embedApiKey: 'x',
    embedModel: 'fake',
    embedDimensions: 4,
    embedTimeoutMs: 300,
    embedAutoSync: false,
  })
  api.store.note({ kind: 'fact', text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' })
  const asm = await fireTurn(registered, '他玩什么游戏', ['dsh-mind/inject'])
  const inject = asm.sections.find((s) => s.name === 'dsh-mind/inject')
  // 关键词能命中 → 走 FTS 结果；不抛错即可
  assert.equal(typeof inject.text, 'string')
})

/** GET 版本：直接驱动插件的 HTTP handler */
function getJson(registered, urlPath) {
  return new Promise((resolve, reject) => {
    let out = ''
    const res = { writeHead() {}, end(s) { out = s; try { resolve(JSON.parse(s)) } catch (e) { reject(e) } } }
    try { registered.http.handler({ url: urlPath, method: 'GET', headers: {} }, res) } catch (e) { reject(e) }
  })
}

/** 直接驱动插件的 HTTP handler（模拟 panel / curl） */
function postJson(registered, urlPath, body) {
  return new Promise((resolve, reject) => {
    let out = ''
    const listeners = {}
    const req = {
      url: urlPath,
      method: 'POST',
      headers: { 'x-dsh-mind': '1' },
      on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); return req },
    }
    const res = { writeHead() {}, end(s) { out = s; try { resolve(JSON.parse(s)) } catch (e) { reject(e) } } }
    try { registered.http.handler(req, res) } catch (e) { return reject(e) }
    setTimeout(() => {
      for (const fn of listeners.data || []) fn(JSON.stringify(body))
      for (const fn of listeners.end || []) fn()
    }, 0)
  })
}

test('P0-3 回归：瀑布里 next() 抛错必须原样抛给宿主，不能变成 unhandled rejection（会崩进程）', async () => {
  const { ctx, registered } = makeCtx()
  apply(ctx, {
    dataDir: path.join(HOME, 'data-reject'),
    inject: true,
    embedEnabled: true,
    embedBaseUrl: 'http://127.0.0.1:9/v1',   // 必然连不上：模拟"正在等向量时下游先炸"
    embedApiKey: 'x',
    embedModel: 'fake',
    embedDimensions: 4,
    embedTimeoutMs: 200,
    embedAutoSync: false,
  })
  for (const h of registered.handlers.get('session/event') || []) h(null, { type: 'user/message', data: { content: '随便一句' } })
  const waterfall = registered.handlers.get('system-prompt/assemble') || []
  assert.equal(waterfall.length, 1, '瀑布必须已注册')
  await assert.rejects(
    () => waterfall[0]({ sections: [] }, { agent: undefined }, async () => { throw new Error('boom-from-downstream') }),
    /boom-from-downstream/,
    '下游错误必须冒泡给宿主，而不是被吞成 unhandled rejection',
  )
})

test('P1-5 回归：热关闭向量后，缓存里的旧查询向量不能继续驱动注入', async () => {
  const { server, port } = await startFakeEmbeddingServer()
  try {
    const { ctx, registered } = makeCtx()
    const api = apply(ctx, {
      dataDir: path.join(HOME, 'data-hotoff'),
      inject: true,
      embedEnabled: true,
      embedBaseUrl: 'http://127.0.0.1:' + port + '/v1',
      embedApiKey: 'test-key',
      embedModel: 'fake-embed',
      embedDimensions: 4,
      embedTimeoutMs: 3000,
      embedAutoSync: false,
      embedMinScore: 0.35,
      recallMinScore: 0.45,
    })
    const id = api.store.note({ kind: 'fact', text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' }).id
    api.db.prepare('INSERT INTO memory_vecs(memory_id, model, dim, vec, text, updated_at) VALUES (?,?,?,?,?,?)')
      .run(id, 'fake-embed', 4, Buffer.from(Float32Array.from([1, 0, 0, 0]).buffer), '他玩的是英雄联盟，战绩 1/6 也照样乐呵。', Date.now())

    const on = await fireTurn(registered, '他平时玩什么网游', ['dsh-mind/inject'])
    assert.ok(on.sections[0].text.includes('英雄联盟'), '开着的时候必须语义召回')

    const r = await postJson(registered, '/dsh-mind-api/settings', { values: { 'embed.enabled': false } })
    assert.equal(r.ok, true)
    assert.ok(r.applied.includes('embed.enabled'))

    // 关掉之后：同一句改写提问不能再借语义进来（同步 text() 也不能用缓存里的旧向量）
    assert.equal(sectionText(registered), '', '热关闭后注入必须立刻退回纯关键词（这句话关键词查不到 → 空）')
    const preview = await new Promise((resolve, reject) => {
      let out = ''
      const res = { writeHead() {}, end(s) { out = s; try { resolve(JSON.parse(s)) } catch (e) { reject(e) } } }
      try { registered.http.handler({ url: '/dsh-mind-api/inject-preview', method: 'GET', headers: {} }, res) } catch (e) { reject(e) }
    })
    assert.equal(preview.semantic, false, '自检接口也要如实反映已关闭的状态')
  } finally { server.close() }
})

// ── 2026-11-10：向量设置页对齐语音页（连接状态 + 拉模型 + 去凭据名）──

test('设置页 schema：向量组有状态卡、模型是可下拉枚举、不再暴露"凭据库名字"', async () => {
  const { ctx, registered } = makeCtx()
  apply(ctx, {
    dataDir: path.join(HOME, 'data-schema'),
    inject: true,
    embedEnabled: true,
    embedModel: 'fake-embed',
    embedBaseUrl: 'http://127.0.0.1:9/v1',
    embedApiKey: 'k',
  })
  const r = await getJson(registered, '/dsh-mind-api/settings')
  assert.equal(r.ok, true)
  const g = r.schema.embed
  assert.ok(g, '必须有 embed 组')
  assert.equal(g.statusCard, 'embed', '面板据此渲染连接状态卡')
  assert.equal(g.fields.model.type, 'enum', '模型必须是下拉（自建服务的模型名无法靠手输靠谱）')
  assert.equal(g.fields.model.fetchOptions, true, '下拉旁边要有「获取模型」按钮')
  assert.ok(g.fields.model.options.includes('fake-embed'), '当前模型必须在选项里')
  assert.ok(!('credentialRef' in g.fields), '凭据库名字不该再出现在设置页')
  assert.ok(!('embed.credentialRef' in r.values), 'values 里也不该再回传凭据名')
  // 余额是语音页特有的，向量组不能有这东西
  assert.ok(!JSON.stringify(g.fields).includes('余额'), '向量组不该有余额项')
})

test('GET /embed/models：从当前地址的 /models 拉模型，失败回退内置列表', async () => {
  const { server, port } = await startFakeEmbeddingServer()
  try {
    const { ctx, registered } = makeCtx()
    apply(ctx, {
      dataDir: path.join(HOME, 'data-models'),
      embedEnabled: true,
      embedBaseUrl: 'http://127.0.0.1:' + port + '/v1',
      embedApiKey: 'test-key',
      embedModel: 'fake-embed',
      embedDimensions: 4,
      embedAutoSync: false,
    })
    const ok = await getJson(registered, '/dsh-mind-api/embed/models')
    assert.equal(ok.ok, true)
    assert.equal(ok.source, 'api')
    assert.deepEqual(ok.models, ['fake-embed', 'fake-embed-2', 'bge-m3'])

    // 覆盖参数：面板里改了地址还没保存时，也要能拉
    const withOverride = await getJson(registered, '/dsh-mind-api/embed/models?baseUrl=' + encodeURIComponent('http://127.0.0.1:' + port + '/v1'))
    assert.equal(withOverride.source, 'api')

    // 地址不通 → 回退列表（仍返回该模型，页面不至于空白）
    const bad = await getJson(registered, '/dsh-mind-api/embed/models?baseUrl=' + encodeURIComponent('http://127.0.0.1:9/v1'))
    assert.equal(bad.ok, false)
    assert.ok(bad.models.length >= 1, '拉不到时必须给兜底列表')
    assert.ok(bad.models.includes('fake-embed'))
  } finally { server.close() }
})

test('GET /embed/health：连接状态含真实连通性、延迟、维度与索引覆盖', async () => {
  const { server, port } = await startFakeEmbeddingServer()
  try {
    const { ctx, registered } = makeCtx()
    const api = apply(ctx, {
      dataDir: path.join(HOME, 'data-health'),
      inject: true,
      embedEnabled: true,
      embedBaseUrl: 'http://127.0.0.1:' + port + '/v1',
      embedApiKey: 'test-key',
      embedModel: 'fake-embed',
      embedDimensions: 4,
      embedAutoSync: false,
    })
    const id = api.store.note({ kind: 'fact', text: '他玩的是英雄联盟，战绩 1/6 也照样乐呵。' }).id
    api.db.prepare('INSERT INTO memory_vecs(memory_id, model, dim, vec, text, updated_at) VALUES (?,?,?,?,?,?)')
      .run(id, 'fake-embed', 4, Buffer.from(Float32Array.from([1, 0, 0, 0]).buffer), '他玩的是英雄联盟，战绩 1/6 也照样乐呵。', Date.now())

    const r = await getJson(registered, '/dsh-mind-api/embed/health')
    assert.equal(r.ok, true)
    assert.equal(r.reachable, true, '假服务在线时必须报连通')
    assert.equal(r.dimensions, 4)
    assert.ok(r.latencyMs >= 0)
    assert.equal(r.keyPresent, true)
    assert.equal(r.keySource, 'settings', 'Key 填在设置里就报 settings')
    assert.equal(r.index.vectors, 1)
    assert.equal(r.index.activeMemories, 1)
  } finally { server.close() }
})

test('GET /embed/health：地址不通时如实报错，且不让接口本身失败', async () => {
  const { ctx, registered } = makeCtx()
  apply(ctx, {
    dataDir: path.join(HOME, 'data-health-down'),
    embedEnabled: true,
    embedBaseUrl: 'http://127.0.0.1:9/v1',
    embedApiKey: 'k',
    embedModel: 'm',
    embedDimensions: 4,
    embedAutoSync: false,
  })
  const r = await getJson(registered, '/dsh-mind-api/embed/health')
  assert.equal(r.ok, true, '健康检查接口本身不能 500')
  assert.equal(r.reachable, false)
  assert.ok(String(r.error || '').length > 0, '要给出人话错误，便于面板显示')
})

test('POST /embed/test：支持用面板里未保存的地址/Key 试连', async () => {
  const { server, port } = await startFakeEmbeddingServer()
  try {
    const { ctx, registered } = makeCtx()
    apply(ctx, { dataDir: path.join(HOME, 'data-test-override'), embedEnabled: false })
    const r = await postJson(registered, '/dsh-mind-api/embed/test', {
      text: '试一下',
      baseUrl: 'http://127.0.0.1:' + port + '/v1',
      apiKey: 'temp-key',
      model: 'fake-embed',
    })
    assert.equal(r.ok, true)
    assert.ok(r.dimensions > 0)
    assert.equal(r.model, 'fake-embed', '应使用面板传入的模型名')
    assert.ok(Number.isFinite(r.ms))
  } finally { server.close() }
})

test('面板分组重置只影响该组，保存和重置均返回完整配置', async t => {
  const { ctx, registered } = makeCtx()
  const dataDir = path.join(HOME, 'reset-isolation')
  fs.mkdirSync(dataDir, { recursive:true })
  const file = path.join(dataDir, 'settings.json')
  fs.writeFileSync(file, JSON.stringify({customOption: 193}))
  const app = apply(ctx, { dataDir, embedAutoSync: false, recallK: 2 })
  t.after(() => app.db.close())
  const values = { 'inject.recallK': 8, 'graph.halo': false, 'embed.model': 'mock-model', 'voice.lang':'en' }
  const saved = await postJson(registered, '/dsh-mind-api/settings', { values })
  for (const [k,v] of Object.entries(values)) assert.equal(saved.values[k], v)
  const reset = await postJson(registered, '/dsh-mind-api/settings/reset', {group:'inject'})
  assert.equal(reset.values['inject.recallK'], 2)
  assert.equal(reset.values['embed.model'], 'mock-model')
  assert.equal(reset.values['voice.lang'], 'en')
  assert.equal(reset.values['graph.halo'], false)
  assert.equal(JSON.parse(fs.readFileSync(file)).customOption, 193)
  const voice = await postJson(registered, '/dsh-mind-api/settings/reset', {group:'voice'})
  assert.equal(voice.values['voice.lang'], 'zh')
  assert.equal(voice.values['embed.model'], 'mock-model')
})

test('回填与纠正并发时，旧正文的在途向量不会重新入库', {timeout: 5000}, async t => {
  let release, started
  const incoming = new Promise(resolve => { started = resolve })
  const hold = new Promise(resolve => { release = resolve })
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET') { res.end('{"data":[]}'); return }
    req.resume(); started(); await hold
    res.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { release(); server.close() })
  const { ctx, registered } = makeCtx()
  const api = apply(ctx, { dataDir: path.join(HOME, 'sync-race'), embedEnabled: true, embedAutoSync: false,
    embedBaseUrl: `http://127.0.0.1:${server.address().port}/v1`, embedModel: 'fake', embedApiKey: 'local', embedDimensions: 2 })
  t.after(() => api.db.close())
  const { id } = api.store.note({ text: '旧站台' })
  const pending = postJson(registered, '/dsh-mind-api/embed/sync', { limit: 1 })
  await incoming
  api.store.correct(id, { newText: '新站台' })
  release()
  assert.equal((await pending).embedded, 0)
  assert.equal(api.store.vecStats().vectors, 0)
})
