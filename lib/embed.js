// dsh-mind / embed.js —— 向量检索核心（零运行时依赖）
//
// 设计约束（对齐 PRD）：
//  ① 向量本地持久化，启用时正文与查询会发给配置的服务：向量存同一个 memory.db 的 memory_vecs 表（Float32 BLOB），不引外部向量库
//  ② 零依赖：只用全局 fetch（Node 18+）+ Float32Array，不装 transformers / 不拉 sqlite-vec
//  ③ 可降级：没有 key、接口超时、模型改名 → 检索退回纯 bigram FTS
//  ④ 可换源：任何 OpenAI 兼容 /embeddings 端点都能用（阿里百炼 / OpenAI / 本地 llama.cpp / Ollama）
//
// 存储约定：向量**入库前做 L2 归一化**，于是余弦相似度 = 点积，查询时省一次开方。

export const EMBED_DEFAULTS = {
  baseUrl: '', // 首次启用时显式选择服务，避免误发私人记忆
  model: 'text-embedding-v4',
  dimensions: 512,      // 512 足够中文短句；1024 更准但存储/内存翻倍
  timeoutMs: 15000,
  batch: 10,            // 百炼 text-embedding-v4 单请求上限 10 条
  maxCachedBytes: 64 * 1024 * 1024, // 限制常驻向量的原始字节数（不含 Map 和元数据）
  maxCachedRows: 20000, // 超过这个行数就不常驻内存，改为逐查询扫描
}

/* ── 向量基础运算 ── */

/** Float32Array → Buffer（小端，直接存 BLOB） */
export function packVec(v) {
  const f = v instanceof Float32Array ? v : Float32Array.from(v || [])
  return Buffer.from(f.buffer, f.byteOffset, f.byteLength)
}

/** Buffer(Uint8Array) → Float32Array（拷贝一份，避免与 sqlite 的内存别名） */
export function unpackVec(buf) {
  if (!buf || !buf.byteLength) return new Float32Array(0)
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  const copy = new Uint8Array(u8.byteLength)
  copy.set(u8)
  return new Float32Array(copy.buffer, 0, copy.byteLength >> 2)
}

/** 就地 L2 归一化；零向量原样返回（余弦按 0 处理） */
export function normalizeInPlace(v) {
  let s = 0
  for (let i = 0; i < v.length; i++) s += v[i] * v[i]
  if (!(s > 0)) return v
  const inv = 1 / Math.sqrt(s)
  for (let i = 0; i < v.length; i++) v[i] *= inv
  return v
}

/** 点积（已归一化的向量即余弦） */
export function dot(a, b) {
  if (a.length !== b.length) return 0
  const n = a.length
  let s = 0
  for (let i = 0; i < n; i++) s += a[i] * b[i]
  return Number.isFinite(s) ? s : 0
}

/** 任意两个向量的余弦（未归一化也能算） */
export function cosine(a, b) {
  let ab = 0, aa = 0, bb = 0
  if (a.length !== b.length) return 0
  const n = a.length
  for (let i = 0; i < n; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i] }
  if (!(aa > 0) || !(bb > 0)) return 0
  const value = ab / Math.sqrt(aa * bb)
  return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0
}

/** 余弦 → 0..1 语义分。
 *  实测（132 条真实记忆，text-embedding-v4/512 维）：
 *    无关查询最高 0.34，随机配对均值 0.43，真正相关 0.55~0.78
 *  → 基线抬到 0.40 抹掉噪声段，0.75 以上算满相关。 */
export function semScore(cos, lo = 0.40, hi = 0.75) {
  if (!Number.isFinite(cos)) return 0
  const t = (cos - lo) / (hi - lo)
  return t <= 0 ? 0 : t >= 1 ? 1 : t
}

/* ── 向量表（存 memory.db，跟记忆同生共死）── */

export const VEC_SCHEMA = `
CREATE TABLE IF NOT EXISTS memory_vecs(
  memory_id TEXT PRIMARY KEY,   -- 对应 memories.id
  model     TEXT NOT NULL,      -- 模型名（换模型后旧向量仍可识别）
  dim       INTEGER NOT NULL,
  vec       BLOB NOT NULL,      -- Float32 小端，已归一化
  text      TEXT NOT NULL,      -- 建索引时的原文，用来判断是否过期
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memory_vecs_updated ON memory_vecs(updated_at);
`

/** 在边界拷贝并验证，避免修改调用者的数组。零向量没有方向。 */
function unitVector(values, dim) {
  if (!Number.isSafeInteger(dim) || dim < 1 || values?.length !== dim) return null
  if (!Array.isArray(values) && !ArrayBuffer.isView(values)) return null
  const v = new Float32Array(dim)
  let norm = 0
  for (let i = 0; i < dim; i++) {
    if (!Number.isFinite(values[i])) return null
    v[i] = values[i]
    norm += v[i] * v[i]
  }
  if (!Number.isFinite(norm) || norm <= 0) return null
  const scale = 1 / Math.sqrt(norm)
  for (let i = 0; i < dim; i++) v[i] *= scale
  return v
}

// 只在候选进入前 K 时调整最小堆，同分时按 id 升序保证两条检索路径结果一致。
function topNeighbors(limit) {
  const heap = []
  const worse = (a, b) => a.cos < b.cos || (a.cos === b.cos && a.id > b.id)
  function add(id, cos) {
    if (heap.length === limit && (cos < heap[0].cos || (cos === heap[0].cos && id >= heap[0].id))) return
    const item = { id, cos }
    if (heap.length < limit) {
      let i = heap.length
      while (i > 0) {
        const parent = (i - 1) >> 1
        if (!worse(item, heap[parent])) break
        heap[i] = heap[parent]
        i = parent
      }
      heap[i] = item
      return
    }
    let i = 0
    while (i * 2 + 1 < heap.length) {
      let child = i * 2 + 1
      if (child + 1 < heap.length && worse(heap[child + 1], heap[child])) child++
      if (!worse(heap[child], item)) break
      heap[i] = heap[child]
      i = child
    }
    heap[i] = item
  }
  return { add, sorted: () => heap.sort((a, b) => b.cos - a.cos || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) }
}

const liveRows = `FROM memories m LEFT JOIN memory_vecs v ON v.memory_id=m.id
  WHERE m.status='active' AND (m.expires_at IS NULL OR m.expires_at > $now)`
const staleSql = `(v.text != m.text OR v.dim <= 0 OR length(v.vec) != 4 * v.dim)`
const wrongSpace = `(($model != '' AND v.model != $model) OR ($dim != 0 AND v.dim != $dim))`
const pendingSql = `(v.memory_id IS NULL OR ${staleSql} OR ${wrongSpace})`
const params = ({model, dim}) => ({ $model: model || '', $dim: Number(dim) || 0, $now: Date.now() })
const vectorRows = `SELECT v.memory_id, v.vec, v.model, v.dim, m.kind, m.visibility, m.expires_at
  FROM memory_vecs v LEFT JOIN memories m ON m.id=v.memory_id
  WHERE m.id IS NULL OR (m.status='active' AND NOT ${staleSql})`

function readEntry(row) {
  if (row.vec?.byteLength !== row.dim * 4) return null
  const bytes = row.vec
  const source = bytes.byteOffset % 4 === 0 ? new Float32Array(bytes.buffer, bytes.byteOffset, row.dim) : unpackVec(bytes)
  const vec = unitVector(source, row.dim)
  if (!vec) return null
  return { vec, model: row.model, dim: row.dim, visibility: row.visibility, kind: row.kind, expires: row.expires_at }
}

export function createVectorStore(db, { log = () => {}, maxCachedRows = EMBED_DEFAULTS.maxCachedRows, maxCachedBytes = EMBED_DEFAULTS.maxCachedBytes } = {}) {
  let cache = null, revision = -1, localChanges = -1
  // data_version 识别独立回填进程，total_changes 识别同一连接上的其他写入。
  const changes = db.prepare('SELECT total_changes() AS n')
  const version = db.prepare('PRAGMA data_version')
  function invalidate() { cache = null; revision = -1 }
  function recordAccessUpdates(count) {
    // 只有本次访问计数写入时可继续复用缓存，不能漏掉同连接上的其他更新。
    if (cache && changes.get().n === localChanges + count) localChanges += count
  }
  function ensureCache() {
    try {
      const rev = version.get().data_version, n = changes.get().n
      if (rev === revision && localChanges === n) return cache
      invalidate()
      const size = db.prepare('SELECT count(*) AS n FROM memory_vecs').get().n
      if (size <= maxCachedRows) {
        const map = new Map()
        let bytes = 0
        for (const row of db.prepare(vectorRows).iterate()) {
          bytes += row.vec.byteLength
          if (bytes > maxCachedBytes) break
          const entry = readEntry(row)
          if (entry) map.set(row.memory_id, entry)
        }
        if (bytes <= maxCachedBytes) cache = map
      }
      revision = rev
      localChanges = n
      return cache
    } catch (e) {
      invalidate()
      log?.('向量缓存载入失败，使用流式扫描：' + (e?.message ?? e))
      return null
    }
  }

  function upsert({ memoryId, model, dim, vec, text }) {
    const unit = unitVector(vec, Number(dim))
    if (!unit) return false
    const buf = packVec(unit)
    db.prepare(`INSERT INTO memory_vecs(memory_id, model, dim, vec, text, updated_at)
                VALUES (?,?,?,?,?,?)
                ON CONFLICT(memory_id) DO UPDATE SET
                  model=excluded.model, dim=excluded.dim, vec=excluded.vec,
                  text=excluded.text, updated_at=excluded.updated_at`)
      .run(String(memoryId), String(model || ''), Number(dim) || 0, buf, String(text || ''), Date.now())
    invalidate()
    return true
  }

  function del(memoryId) {
    const r = db.prepare('DELETE FROM memory_vecs WHERE memory_id = ?').run(String(memoryId))
    invalidate()
    return r.changes > 0
  }

  /** 需要建/重建向量的记忆：没有向量、原文已变、或换了模型/维度 */
  function pending(limit = 64, opts = {}) {
    try {
      return db.prepare(`SELECT m.id, m.text ${liveRows} AND ${pendingSql}
        ORDER BY m.created_at DESC, m.id LIMIT $limit`).all({ ...params(opts), $limit: Math.max(0, Math.trunc(limit) || 0) })
    } catch (err) { log?.('待索引查询失败：' + (err?.message ?? err)); return [] }
  }

  /** 同一次扫描同时取语义 Top-K 和所有关键词候选的余弦，过滤必须早于截断。 */
  function neighbors(queryVec, { limit = 40, minCos = 0, model = '', dim = 0, visibility, kinds, keywordScores } = {}) {
    const wantDim = Number(dim) || queryVec?.length
    const query = unitVector(queryVec, wantDim)
    limit = Math.trunc(limit)
    if (!query || !Number.isSafeInteger(limit) || limit <= 0) return []
    const top = topNeighbors(limit), now = Date.now()
    function consider(id, entry) {
      if (!entry || entry.dim !== wantDim || (model && entry.model !== model)) return
      if (entry.expires != null && entry.expires <= now) return
      if (visibility != null && entry.visibility !== visibility && entry.visibility !== 'public') return
      if (kinds?.length && !kinds.includes(entry.kind)) return
      const cos = Math.min(1, Math.max(-1, dot(query, entry.vec)))
      if (keywordScores?.has(id)) keywordScores.set(id, cos)
      if (cos >= minCos) top.add(id, cos)
    }
    const map = ensureCache()
    if (map) {
      for (const [id, entry] of map) consider(id, entry)
    } else {
      for (const row of db.prepare(vectorRows).iterate()) {
        if (row.dim === wantDim && (!model || row.model === model)) consider(row.memory_id, readEntry(row))
      }
    }
    return top.sorted()
  }

  /** 清掉孤儿向量（记忆被遗忘/合并/物理删除后留下的行） */
  function prune() {
    try {
      const r = db.prepare(`DELETE FROM memory_vecs WHERE memory_id NOT IN
        (SELECT id FROM memories WHERE status = 'active')`).run()
      if (r.changes) invalidate()
      return r.changes || 0
    } catch { return 0 }
  }

  function stats(opts = {}) {
    // 缺失、文本变化和模型变化可能重叠。按记忆行计数，避免重复扣除或把孤儿算入覆盖。
    const row = db.prepare(`SELECT count(*) AS active,
      count(*) FILTER (WHERE ${pendingSql}) AS pending,
      count(*) FILTER (WHERE ${staleSql}) AS stale,
      count(*) FILTER (WHERE ${wrongSpace}) AS mismatched ${liveRows}`).get(params(opts))
    const models = db.prepare('SELECT model, count(*) AS n FROM memory_vecs GROUP BY model').all()
    return {
      vectors: models.reduce((n, r) => n + r.n, 0), activeMemories: row.active,
      coverage: row.active ? Number((1 - row.pending / row.active).toFixed(3)) : 1,
      pending: row.pending, stale: row.stale, mismatched: row.mismatched,
      cachedRows: cache?.size || 0, models,
    }
  }

  return { upsert, del, pending, neighbors, stats, prune, invalidate, ensureCache, recordAccessUpdates }
}

/**
 * 把用户填的"地址"归一成 API 根。
 *
 * 实际踩到的坑：用户会把**完整端点**粘进来（https://host/v1/embeddings），
 * 代码再拼一次 /embeddings 就变成 /v1/embeddings/embeddings → 404。
 * 这里统一剥掉尾部 /embeddings（以及多余的斜杠），根路径既能拼 /embeddings 也能拼 /models。
 */
export function apiRootOf(baseUrl) {
  let u = String(baseUrl || '').trim().replace(/\/+$/, '')
  u = u.replace(/\/embeddings$/i, '').replace(/\/+$/, '')
  return u
}

/* ── 远程 embedding 客户端（OpenAI 兼容）── */

/**
 * @param {{baseUrl:string, apiKey:string, model?:string, dimensions?:number,
 *          timeoutMs?:number, batch?:number, log?:Function, fetchImpl?:Function}} o
 */
export function createEmbedder(o = {}) {
  const baseUrl = apiRootOf(o.baseUrl || EMBED_DEFAULTS.baseUrl)
  const apiKey = String(o.apiKey || '').trim()
  const model = String(o.model || EMBED_DEFAULTS.model)
  const dimensions = Number(o.dimensions) || EMBED_DEFAULTS.dimensions
  const timeoutMs = Number(o.timeoutMs) || EMBED_DEFAULTS.timeoutMs
  const batchSize = Math.max(1, Math.min(Number(o.batch) || EMBED_DEFAULTS.batch, 64))
  const log = o.log || (() => {})
  const fetchImpl = o.fetchImpl || (typeof fetch === 'function' ? fetch : null)
  const counters = { calls: 0, texts: 0, errors: 0, lastError: '', lastMs: 0, lastAt: 0 }
  // 实际返回的维度（provider 可能忽略 dimensions 参数，按真实长度记账）
  let actualDim = 0

  const enabled = !!(apiKey && baseUrl && fetchImpl)

  async function request(texts) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    const t0 = Date.now()
    try {
      const res = await fetchImpl(baseUrl + '/embeddings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
        body: JSON.stringify({ model, input: texts, dimensions, encoding_format: 'float' }),
        signal: ctrl.signal,
      })
      const bodyText = await res.text()
      if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + bodyText.slice(0, 180))
      const json = JSON.parse(bodyText)
      const data = Array.isArray(json?.data) ? json.data : null
      if (!data || data.length !== texts.length) throw new Error('返回条数不符：期望 ' + texts.length + '，实得 ' + (data ? data.length : 0))
      // 按 index 排序（接口不保证顺序）
      const indexed = data.some(d => d?.index != null)
      const ordered = indexed ? data.slice().sort((a, b) => a?.index - b?.index) : data
      const vecs = ordered.map((d, i) => {
        if (indexed && d?.index !== i) throw new Error('向量响应 index 重复、缺失或越界')
        const unit = unitVector(d?.embedding, d?.embedding?.length)
        if (!unit) throw new Error('向量无效：空、零或含非有限分量')
        return unit
      })
      // 同一批里维度必须一致；记录实际维度供"待补"判定（而不是拿配置值硬比）
      const dim0 = vecs[0] ? vecs[0].length : 0
      if (vecs.some((v) => v.length !== dim0)) throw new Error('同一批返回的向量维度不一致')
      if (dim0 !== dimensions) log?.('embedding 实际维度 ' + dim0 + ' 与配置 ' + dimensions + ' 不同，已按实际维度记账')
      actualDim = dim0
      counters.calls += 1
      counters.texts += texts.length
      counters.lastMs = Date.now() - t0
      counters.lastAt = Date.now()
      return vecs
    } finally { clearTimeout(timer) }
  }

  // 学到的"一次能塞多少条"：自建服务（尤其 4B 模型）常常 10 条要 10s+ 甚至超时，
  // 二分成功后把上限降下来，后续批次就不会再撞超时。
  let learnedBatch = batchSize

  /** 单批请求 + 失败二分重试（1 条还失败才真抛） */
  async function requestAdaptive(chunk, depth = 0) {
    try {
      const out = await request(chunk)
      if (chunk.length > 1 && chunk.length < learnedBatch) learnedBatch = chunk.length
      return out
    } catch (err) {
      const msg = String(err?.name ?? '') + ' ' + String(err?.message ?? err)
      const retriable = /abort|timeout|timed out|ECONNRESET|socket|502|503|504|500/i.test(msg)
      if (chunk.length > 1 && retriable && depth < 12) {
        const half = Math.ceil(chunk.length / 2)
        const left = await requestAdaptive(chunk.slice(0, half), depth + 1)
        const right = await requestAdaptive(chunk.slice(half), depth + 1)
        learnedBatch = Math.max(1, Math.min(learnedBatch, half))
        return [...left, ...right]
      }
      throw err
    }
  }

  /** 批量向量化；失败抛错（上层决定是否降级） */
  async function embed(texts) {
    const list = (texts || []).map((t) => String(t ?? '').slice(0, 8000))
    if (!list.length) return []
    if (!enabled) throw new Error('embedding 未启用：检查 API 地址、密钥和 fetch')
    const out = []
    for (let i = 0; i < list.length;) {
      const take = Math.max(1, Math.min(learnedBatch, list.length - i))
      const chunk = list.slice(i, i + take)
      try {
        const batch = await requestAdaptive(chunk)
        const expected = out[0]?.length ?? batch[0]?.length
        if (batch.some(v => v.length !== expected)) throw new Error('跨批次向量维度不一致')
        out.push(...batch)
        i += chunk.length
      } catch (err) {
        counters.errors += 1
        // 脱敏：上游错误体里可能回显 key（虽然罕见），统一抹掉 sk- 开头的串
        counters.lastError = String(err?.message ?? err)
          .replace(/sk-[A-Za-z0-9_-]{12,}/g, 'sk-***')
          .slice(0, 240)
        throw err
      }
    }
    return out
  }

  async function embedOne(text) {
    const [v] = await embed([text])
    return v || null
  }

  return {
    enabled, model, dimensions, baseUrl,
    embed, embedOne,
    /** 实际向量维度：还没调用过就返回配置值 */
    effectiveDimensions() { return actualDim || dimensions },
    /** 归一后的 API 根（/embeddings 与 /models 都拼在它后面） */
    apiRoot() { return baseUrl },
    stats() { return { ...counters, enabled, model, dimensions, actualDimensions: actualDim || dimensions } },
    describe() { return { enabled, baseUrl, model, dimensions, batch: batchSize, timeoutMs } },
  }
}
