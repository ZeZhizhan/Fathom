// dsh-mind / memory.js —— 记忆操作层：写入 / 检索 / 纠错 / 合并 / 三级遗忘 / 星图数据
//
// 写入原则（PRD 5.3 / 手册）：只存"以后用得上的"；推断不得无确认转事实；
// 纠正 = 旧版本归档或只降权 + 版本链 + audit_log；删除 = status 标记 + FTS 清理，物理行保留可审计。

import { ftsIndex, ftsDelete } from './db.js'
import { toIndexText, docBigrams, bigrams, coverRatio, toFtsQuery } from './bigram.js'
import { createVectorStore, semScore } from './embed.js'

const KINDS = ['episode', 'fact', 'reflection', 'skill', 'lesson', 'procedural', 'emotion_event', 'media',
  'preference', 'relationship', 'promise', 'plan', 'profile', 'conflict', 'insight', 'milestone']
const HALF_LIFE_DAYS = 14          // 新鲜度半衰期（手册 §2.4）
const MAX_TEXT = 400               // 单条记忆正文上限（省 token：写入时就压短）

function now() { return Date.now() }
function uid() { return 'm' + now().toString(36) + Math.random().toString(36).slice(2, 7) }
function j(o) { return JSON.stringify(o ?? []) }
function clamp01(v) { v = Number(v); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5 }

function freshness(ts) {
  const days = Math.max(0, (now() - ts) / 86400000)
  return Math.exp(-days * Math.log(2) / HALF_LIFE_DAYS)
}

// 高重叠只能用于标记冲突，不能据此吞掉不同的数字、否定词、主体或新增细节。
// 自动归档只接受相同文本或少数明确等义的写法，其他相近记忆保持独立。
function duplicateKey(text) {
  return text.normalize('NFKC').trim().replace(/。+$/u, '').replace(/\s+/gu, ' ')
    .replace(/喜欢吃/g, '爱吃').replace(/([周期][一二三四五六日天])晚上/g, '$1晚')
    .replace(/,记得提醒$/, '')
}

function simText(a, b) {
  const A = new Set(bigrams(a)), B = new Set(bigrams(b))
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const x of A) if (B.has(x)) inter++
  return inter / Math.min(A.size, B.size)
}

export function createMemoryStore(db, { log = () => {} } = {}) {
  const get = db.prepare('SELECT * FROM memories WHERE id = ?')
  // 向量存储（懒建：只在传了 queryVec 时才查它）
  let _vec = null
  function vecStore() { if (!_vec) _vec = createVectorStore(db, { log }); return _vec }

  function upsertEntity(name, type = 'thing', t = now()) {
    name = String(name || '').trim().slice(0, 40)
    if (!name) return null
    const row = db.prepare('SELECT id, mention_count FROM entities WHERE name = ?').get(name)
    if (row) {
      db.prepare('UPDATE entities SET mention_count = mention_count + 1, last_seen = ? WHERE id = ?').run(t, row.id)
      return row.id
    }
    const r = db.prepare('INSERT INTO entities(name, type, first_seen, last_seen) VALUES (?,?,?,?)').run(name, type, t, t)
    return Number(r.lastInsertRowid)
  }

  function linkEntities(memoryId, names) {
    for (const n of names) {
      const eid = upsertEntity(n)
      if (eid == null) continue
      db.prepare('INSERT OR IGNORE INTO relations(src_id, dst_id, kind, weight, created_at) VALUES (?,?,?,?,?)')
        .run(memoryId, 'e' + eid, 'entity', 1, now())
    }
  }

  function audit(action, target, before = '', after = '', actor = 'system') {
    db.prepare('INSERT INTO audit_log(t, actor, action, target, before, after) VALUES (?,?,?,?,?,?)')
      .run(now(), actor, action, target, String(before).slice(0, 2000), String(after).slice(0, 2000))
  }

  /** 写入。仅对同一范围、同一确认状态的等义事实或经验去重，保留合并链。 */
  function note(input = {}) {
    const text = String(input.text || '').trim().slice(0, MAX_TEXT)
    if (!text) throw new Error('memory text 不能为空')
    const kind = KINDS.includes(input.kind) ? input.kind : 'episode'
    const t = input.created_at ?? now()
    const entities = Array.isArray(input.entities) ? input.entities.map(String).slice(0, 8) : []

    // 相似合并检查：只对 fact/lesson 这类会被"长期重复"的类型去重
    if (['fact', 'lesson'].includes(kind)) {
      const key = duplicateKey(text)
      const rows = db.prepare(`SELECT id, text FROM memories WHERE status='active' AND kind=?
        AND visibility=? AND confirmed=? AND is_inference=? AND expires_at IS ? AND entities=?
        AND (expires_at IS NULL OR expires_at > ?)`).iterate(kind, input.visibility || 'private',
          input.confirmed ? 1 : 0, input.is_inference ? 1 : 0, input.expires_at ?? null, j(entities), now())
      for (const r of rows) {
        if (key && duplicateKey(r.text) === key) {
          const id = uid()
          db.prepare(`INSERT INTO memories(id,kind,text,importance,valence,emotion_tags,entities,source,source_refs,
            confirmed,is_inference,visibility,created_at,status,decay,merge_into)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'archived',1,?)`)
            .run(id, kind, text, clamp01(input.importance), clamp01(input.valence), j(input.emotion_tags),
              j(entities), String(input.source || 'agent-note'), j(input.source_refs),
              input.confirmed ? 1 : 0, input.is_inference ? 1 : 0, input.visibility || 'private', t, r.id)
          audit('merge-duplicate', id, r.id, text)
          return { id, duplicateOf: r.id }
        }
      }
    }

    const id = uid()
    db.prepare(`INSERT INTO memories(id,kind,text,importance,valence,arousal,emotion_tags,entities,source,source_refs,
      confirmed,is_inference,visibility,created_at,last_access,expires_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, kind, text, clamp01(input.importance), clamp01(input.valence), clamp01(input.arousal),
        j(input.emotion_tags), j(entities), String(input.source || 'agent-note'), j(input.source_refs),
        input.confirmed ? 1 : 0, input.is_inference ? 1 : 0, input.visibility || 'private',
        t, t, input.expires_at ?? null)
    ftsIndex(db, id, toIndexText(text))
    if (entities.length) linkEntities(id, entities)
    // 冲突检测：同实体 + 高相似 + 反义词对（简化版：喜欢/讨厌、能/不能、要/不要）
    if (kind === 'fact') detectConflicts(id, text, entities, input.visibility || 'private')
    audit('note', id, '', text)
    return { id }
  }

  const ANTONYMS = [['喜欢', '讨厌'], ['喜欢', '不喜欢'], ['爱吃', '不爱吃'], ['能', '不能'], ['要', '不要'], ['是', '不是']]
  function detectConflicts(id, text, entities, visibility) {
    if (!entities.length) return
    const like = db.prepare("SELECT id, text, entities FROM memories WHERE status='active' AND kind='fact' AND id != ? AND visibility=? AND created_at > ? AND (expires_at IS NULL OR expires_at>?)").all(id, visibility, now() - 90 * 86400000, now())
    for (const r of like) {
      if (simText(r.text, text) < 0.4) continue
      let entsOverlap = false
      try { if (JSON.parse(r.entities || '[]').some((e) => entities.includes(e))) entsOverlap = true } catch {}
      if (!entsOverlap) continue
      for (const [x, y] of ANTONYMS) {
        const polarity = value => value.includes(y) ? -1 : value.includes(x) ? 1 : 0
        if (polarity(r.text) * polarity(text) === -1) {
          db.prepare('INSERT INTO conflicts(a_id, b_id, reason, created_at) VALUES (?,?,?,?)').run(r.id, id, `反义对:${x}/${y}`, now())
          audit('conflict-flag', `${r.id}|${id}`, r.text, text)
          break
        }
      }
    }
  }

  /** FTS 与语义检索汇合。未建向量或模型不可用时，关键词结果和门槛保持独立。 */
  function search(query, { k = 5, minScore = 0.3, visibility = 'private', kinds, queryVec = null,
    semMinScore = null, semGate = 0.22, vecModel = '', trackAccess = true } = {}) {
    const raw = String(query ?? '').trim()
    k = Math.trunc(Number(k))
    if (!raw || !Number.isSafeInteger(k) || k < 1) return []
    const qBigrams = bigrams(raw)
    const substrMode = raw.length === 1 || !qBigrams.length
    const t = now()
    const filter = `m.status='active' AND (m.expires_at IS NULL OR m.expires_at>?)
      AND m.visibility IN (?, 'public')${kinds?.length ? ` AND m.kind IN (${kinds.map(() => '?').join(',')})` : ''}`
    const args = [t, visibility, ...(kinds || [])]
    let rows
    if (substrMode) {
      rows = db.prepare(`SELECT m.* FROM memories m WHERE ${filter} AND instr(lower(m.text),lower(?))>0`).all(...args, raw)
    } else if (db._ftsAvailable) {
      try {
        rows = db.prepare(`SELECT m.* FROM memories_fts f JOIN memories m ON m.id=f.memory_id
          WHERE f.bigram_text MATCH ? AND ${filter}`).all(toFtsQuery(raw), ...args)
      } catch (e) { log?.(`FTS 查询异常，降级 JS 扫描：${e?.message ?? e}`) }
    }
    rows ??= db.prepare(`SELECT m.* FROM memories m WHERE ${filter}`).all(...args)
    const candidates = new Map(rows.map(m => [m.id, m]))
    const semBy = new Map()
    if (queryVec?.length) {
      try {
        for (const id of candidates.keys()) semBy.set(id, null)
        const near = vecStore().neighbors(queryVec, { limit: Math.max(40, k * 8), minCos: 0.4,
          model: vecModel, dim: queryVec.length, visibility, kinds, keywordScores: semBy })
        const find = db.prepare(`SELECT m.* FROM memories m WHERE m.id=? AND ${filter}`)
        for (const n of near) {
          if (!candidates.has(n.id)) {
            const m = find.get(n.id, ...args)
            if (!m) continue
            candidates.set(n.id, m)
          }
          semBy.set(n.id, n.cos)
        }
      } catch (e) { semBy.clear(); log?.('语义近邻失败（降级关键词）：' + (e?.message ?? e)) }
    }
    const scored = []
    for (const m of candidates.values()) {
      const kw = substrMode ? Number(m.text.toLowerCase().includes(raw.toLowerCase())) : coverRatio(docBigrams(m.text), qBigrams)
      const cos = semBy.get(m.id) ?? 0
      const sem = semScore(cos)
      if (!kw && (!sem || sem < semGate)) continue
      const ents = safeParse(m.entities)
      const graph = Array.isArray(ents) && ents.some(e => e && (raw.includes(e) || bigrams(e).some(b => raw.includes(b)))) ? 1 : 0
      const fresh = freshness(m.created_at), imp = clamp01(m.importance), decay = m.decay ?? 1
      const lexical = kw ? (0.56 * kw + 0.14 * graph + 0.19 * imp + 0.11 * fresh) * decay : 0
      const hybrid = sem ? (0.52 * sem + 0.22 * kw + 0.08 * graph + 0.10 * imp + 0.08 * fresh) * decay : 0
      // 让精确命中保底，弱语义信号不能把原本可命中的专有名词挤出门槛。
      const score = Math.max(lexical, hybrid)
      if (!(kw && lexical >= minScore) && !(sem && hybrid >= (semMinScore ?? minScore))) continue
      scored.push({
        id: m.id, kind: m.kind, text: m.text, importance: m.importance,
        source: m.source, mood_tags: safeParse(m.emotion_tags), created_at: m.created_at,
        score: Number(score.toFixed(4)),
        why: { keyword: Number(kw.toFixed(2)), semantic: Number(sem.toFixed(2)), cos: Number(cos.toFixed(3)),
          graph, freshness: Number(fresh.toFixed(2)), decay },
      })
    }
    scored.sort((a, b) => b.score - a.score || b.created_at - a.created_at || a.id.localeCompare(b.id))
    const out = scored.slice(0, k)
    if (trackAccess && out.length) {
      const update = db.prepare('UPDATE memories SET access_count = access_count + 1, last_access = ? WHERE id = ?')
      for (const r of out) update.run(t, r.id)
      _vec?.recordAccessUpdates(out.length)
    }
    return out
  }

  function safeParse(s) { try { return JSON.parse(s || '[]') } catch { return [] } }

  /** 新版本替换时旧行转历史，来源和审计仍可追溯。仅反馈时沿用降权行为。 */
  function correct(id, { newText, reason = '', actor = 'agent' } = {}) {
    const text = String(newText ?? '').trim().slice(0, MAX_TEXT)
    db.exec('SAVEPOINT mind_correction')
    try {
      const m = get.get(id)
      if (!m || m.status !== 'active') throw new Error(`记忆 ${id} 不存在或已归档`)
      const newId = text ? uid() : null
      db.prepare(`UPDATE memories SET decay=decay*0.85, version=version+1, status=? WHERE id=?`)
        .run(text ? 'archived' : 'active', id)
      if (newId) {
        const t = now()
        db.prepare(`INSERT INTO memories(id,kind,text,importance,valence,arousal,emotion_tags,entities,source,source_refs,
          confirmed,is_inference,visibility,created_at,last_access,expires_at,status,prev_id,version)
          VALUES (?,?,?,?,?,?,?,?,'user-correction',?,1,0,?,?,?,?,'active',?,?)`)
          .run(newId, m.kind, text, m.importance, m.valence, m.arousal, m.emotion_tags, m.entities,
            m.source_refs, m.visibility, t, t, m.expires_at, id, m.version + 1)
        ftsDelete(db, id)
        ftsIndex(db, newId, toIndexText(text))
        vecDelete(id)
        linkEntities(newId, safeParse(m.entities))
      }
      // 避免把被纠正的旧断言再次作为 lesson 注入，详细前后文仅在版本链和审计中保留。
      note({ kind: 'lesson', text: '用户纠正过我，请以修订后的记录为准。', importance: 0.5,
        source: 'user-correction', confirmed: 1, visibility: m.visibility, expires_at: m.expires_at })
      audit('correct', id, m.text, text, actor)
      if (reason) audit('correct-reason', id, '', reason, actor)
      const decayAfter = get.get(id).decay
      db.exec('RELEASE mind_correction')
      return { oldId: id, newId, decayAfter }
    } catch (error) {
      db.exec('ROLLBACK TO mind_correction; RELEASE mind_correction')
      _vec?.invalidate()
      throw error
    }
  }

  /** 合并：b 并入 a（b archived，关系迁移） */
  function merge(keepId, foldId) {
    const a = get.get(keepId), b = get.get(foldId)
    if (!a || !b) throw new Error('merge: 记忆不存在')
    db.prepare("UPDATE memories SET status='archived', merge_into=? WHERE id=?").run(keepId, foldId)
    const rels = db.prepare("SELECT * FROM relations WHERE src_id=?").all(foldId)
    for (const r of rels) {
      db.prepare('INSERT OR IGNORE INTO relations(src_id,dst_id,kind,weight,created_at) VALUES (?,?,?,?,?)')
        .run(keepId, r.dst_id, r.kind, r.weight, now())
    }
    ftsDelete(db, foldId)
    vecDelete(foldId)
    audit('merge', foldId, b.text, `→ ${keepId}`)
    return { kept: keepId, folded: foldId }
  }

  /** 三级遗忘：tier1 降权（可逆） / tier2 压缩归档（保留来源） / tier3 删除（status+FTS+审计） */
  function forget(id, { tier = 1, reason = '' } = {}) {
    const m = get.get(id)
    if (!m) throw new Error(`记忆 ${id} 不存在`)
    if (tier === 1) {
      db.prepare('UPDATE memories SET decay = decay * 0.5 WHERE id = ?').run(id)
      audit('forget-deprioritize', id, m.text.slice(0, 100), reason)
      return { tier, effect: 'decay×0.5' }
    }
    if (tier === 2) {
      db.prepare("UPDATE memories SET status='archived' WHERE id = ?").run(id)
      ftsDelete(db, id)
      vecDelete(id)
      audit('forget-archive', id, m.text.slice(0, 100), reason)
      return { tier, effect: 'archived（原文保留在行内，可恢复）' }
    }
    if (tier === 3) {
      db.prepare("UPDATE memories SET status='deleted' WHERE id = ?").run(id)
      ftsDelete(db, id)
      vecDelete(id)
      audit('forget-delete', id, m.text.slice(0, 100), reason)
      return { tier, effect: 'deleted（行保留仅作审计；FTS 已清）' }
    }
    throw new Error('tier 必须是 1/2/3')
  }

  /**
   * 物理删除一条记忆（用户明确要求"真的把这段记忆忘掉"）。
   *
   * 与 forget 的区别：forget 是三级软遗忘（降权/归档/软删除，行保留可审计），
   * purge 是**从数据库里整行删掉**，并清 FTS 索引，不可恢复（审计日志留痕）。
   *
   * 安全：仍写一条 audit_log（记下删了什么、谁删的），
   *      但正文只在日志里留前 100 字，其余随行一起消失。
   */
  function purge(id, { reason = '' } = {}) {
    const m = get.get(id)
    if (!m) throw new Error('记忆 ' + id + ' 不存在')
    const snap = String(m.text || '').slice(0, 100)

    // 关联边也一起清掉（否则星图会留下悬空连线）
    let relCleared = 0
    try {
      const r1 = db.prepare('DELETE FROM relations WHERE src_id = ? OR dst_id = ?').run(id, id)
      relCleared = Number(r1.changes || 0)
    } catch { /* 表可能不存在 */ }

    db.prepare('DELETE FROM memories WHERE id = ?').run(id)
    try { ftsDelete(db, id) } catch { /* FTS 不可用时忽略 */ }
    vecDelete(id)

    audit('purge', id, snap, reason || '用户手动删除（不可恢复）')
    return { purged: true, id, relationsCleared: relCleared, textPreview: snap }
  }

  /** 星图数据：节点=记忆+实体，边=关系。全部实时出库 */
  // 从正文里挑一个能当标签看的片段。
  //   ⚠️ 线上真实数据暴露出：mood 归档里存的是**整段系统提示词**
  //   （"【当前时间】…【当前角色】…"），直接 slice(0,60) 会让每个节点标签
  //   都是一模一样的「【当前时间】2026/10/28」，星图看着像一堆重复的球。
  //   所以这里跳过成段的【】小标题，取第一句像人话的正文。
  function cleanLabel(text, max = 34) {
    let t = String(text || '')
    // 去掉所有「【xxx】」标题行与它们后面的冒号内容
    t = t.replace(/【[^】]*】/g, ' ')
    // 去掉桥接注入的系统提示词句式（这些都是"设定"，不是"发生了什么"）
    t = t.replace(/你的身份[^。]*。/g, ' ')
    t = t.replace(/消息里出现[^。]*。/g, ' ')
    t = t.replace(/会话令牌[^。]*。/g, ' ')
    t = t.replace(/完整角色卡[^）)]*[）)]?/g, ' ')
    t = t.replace(/（Asia\/Shanghai）/g, ' ')
    t = t.replace(/[（(][^）)]*[）)]/g, ' ')
    // 提示词里常见的指令性短语
    t = t.replace(/你不是客服[^。]*。/g, ' ')
    t = t.replace(/不用有求必应[^。]*。/g, ' ')
    // 开头的日期时间戳 → 只在标签里保留日期（时间靠 ts 字段，不占标签宽度）
    t = t.replace(/\s+/g, ' ').trim()
    // 去掉残留的纯时间戳（如 "2026/10/28 02:17:08"）——它对"这是哪件事"没有信息量
    t = t.replace(/^\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}\s*\d{1,2}:\d{2}(:\d{2})?\s*/,'').trim()
    t = t.replace(/\d{1,2}:\{2}:\{2}/g,'').trim()
    const m = t.match(/^[^。！？!?]{4,}/)
    if (m) t = m[0]
    t = t.trim()
    if (!t) t = '（提示词片段）'
    return t.length > max ? t.slice(0, max) : t
  }

  /** 清洗后还剩多少"人话"——判断这条记忆是不是提示词噪声（桥接曾把系统提示词当用户消息归档） */
  function humanRemainder(text) {
    let t = String(text || '')
    // 先把他提示词的骨架整段挖掉：所有【】标题行 + 已知的注入句式 + 令牌 + 时间
    t = t.replace(/【[^】]*】[^\n]*\n?/g, ' ')
    t = t.replace(/你的身份[^。]*。/g, ' ')
    t = t.replace(/消息里出现[^。]*。/g, ' ')
    t = t.replace(/会话令牌[^。]*。/g, ' ')
    t = t.replace(/你(不是客服|不用有求必应)[^。]*。/g, ' ')
    t = t.replace(/[0-9a-f]{24,}/gi, ' ')          // 会话令牌那种长十六进制串
    t = t.replace(/\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}/g, ' ')
    t = t.replace(/\d{1,2}:\d{2}(:\d{2})?/g, ' ')
    t = t.replace(/（Asia\/Shanghai）/g, ' ')
    t = t.replace(/[（(][^）)]*[）)]/g, ' ')
    t = t.replace(/[「」“”"'—\-·、，。：；]/g, ' ')
    t = t.replace(/\s+/g, '')
    return t.length
  }

  /** 这条正文是不是"系统提示词/设定"而不是一次真实对话 */
  function looksLikePrompt(text) {
    const t = String(text || '')
    const hasHeaderBlocks = (t.match(/【[^】]*】/g) || []).length >= 2
    const hasPersonaCue = /你的身份|完整角色卡|会话令牌|反AI味|积极性|表情包策略/.test(t)
    return hasHeaderBlocks || hasPersonaCue
  }

  function graphData({ scope = 'private', limit = 200, kinds, since, until } = {}) {
    const kindSql = kinds?.length ? ` AND kind IN (${kinds.map(() => '?').join(',')})` : ''
    // 时间过滤只作用于 created_at（记忆写入时间）。
    // ⚠️ 本表没有独立的"事件发生时间"字段——不编造一个出来充数，
    //    面板会明确说明时间轴筛选的是 createdAt。
    const timeSql = `${since ? ' AND created_at >= ?' : ''}${until ? ' AND created_at <= ?' : ''}`
    const args = [scope, ...(kinds?.length ? kinds : []), ...(since ? [since] : []), ...(until ? [until] : []), limit]
    const mems = db.prepare(`SELECT id,kind,text,importance,access_count,status,decay,emotion_tags,entities,source,created_at,last_access,confirmed,is_inference
      FROM memories WHERE status IN ('active','archived') AND visibility IN (?, 'public')${kindSql}${timeSql}
      ORDER BY importance DESC, created_at DESC LIMIT ?`).all(...args)
    const nodes = mems.map((m) => {
      const isPrompt = looksLikePrompt(m.text)
      const human = humanRemainder(m.text)
      const d = new Date(m.created_at)
      const stamp = isPrompt
        ? `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} 提示词残留`
        : cleanLabel(m.text)
      return {
        id: m.id, group: 'memory', kind: m.kind, label: stamp,
        size: Math.round((m.importance * 0.7 + Math.min(1, m.access_count / 10) * 0.3) * 100) / 100,
        status: m.status, decay: m.decay, mood_tags: safeParse(m.emotion_tags), ts: m.created_at,
        // noise=1：这行正文几乎全是系统提示词，不是真实对话。
        // 面板据此把节点画成暗淡的虚线轮廓，避免把提示词残留当成记忆。
        noise: (isPrompt && human < 80) ? 1 : 0,
        // ── 详情面板要用的真实字段（全部直接来自库，缺就留 null 让前端显示"未记录"）──
        importance: m.importance,
        accessCount: m.access_count,
        lastAccess: m.last_access || null,
        source: m.source || null,
        confirmed: !!m.confirmed,
        isInference: !!m.is_inference,
        emotionTags: safeParse(m.emotion_tags),
      }
    })
    const edges = []
    const entIds = new Set()
    // 关系依据：把 relations 表里能读到的 kind 原样带出去（前端据此显示"关联依据"）
    for (const m of mems) {
      for (const r of db.prepare("SELECT dst_id, kind, weight FROM relations WHERE src_id=?").all(m.id)) {
        edges.push({ src: m.id, dst: r.dst_id, kind: r.kind, weight: r.weight, basis: 'relations' })
        if (r.dst_id.startsWith('e')) entIds.add(r.dst_id)
      }
    }
    const entQ = db.prepare('SELECT id, name, type, mention_count FROM entities WHERE id = ?')
    const entName = new Map()
    for (const eid of entIds) {
      const e = entQ.get(Number(eid.slice(1)))
      if (e) {
        entName.set(eid, e.name)
        nodes.push({ id: eid, group: 'entity', kind: e.type, label: e.name, size: Math.min(1, e.mention_count / 10), ts: e.last_seen })
      }
    }

    // ── 共现边：实体抽取还没跑起来时，图谱不能是一片孤岛 ──
    //   神经脉络的本质是"联系"。有三路可用来造边，按可信度排：
    //   ① 同一记忆里出现相同实体（entities 字段，JSON 数组）
    //   ② 相邻时间窗内的记忆（同一段对话里发生的事天然相关）
    //   ③ 相同 kind + 相近情绪标签
    //   这里只补 ① 和 ②：两者都是真实数据推得的，不是编造的。
    if (!edges.length && mems.length > 1) {
      const byEnt = new Map()
      for (const m of mems) {
        let ents = []
        try { ents = JSON.parse(m.entities || '[]') } catch { ents = [] }
        if (!Array.isArray(ents)) ents = []
        for (const name of ents) {
          const k = String(name)
          if (!byEnt.has(k)) byEnt.set(k, [])
          byEnt.get(k).push(m.id)
        }
      }
      for (const [, ids] of byEnt) {
        if (ids.length < 2) continue
        for (let i = 0; i < ids.length - 1; i++) {
          edges.push({ src: ids[i], dst: ids[i + 1], kind: 'entity', weight: 1 })
        }
      }
      // 时间邻近：按 created_at 排序后把 20 分钟内的相邻记忆串起来
      if (!edges.length) {
        const sorted = mems.slice().sort((a, b) => a.created_at - b.created_at)
        const WIN = 20 * 60 * 1000
        for (let i = 0; i < sorted.length - 1; i++) {
          const gap = sorted[i + 1].created_at - sorted[i].created_at
          if (gap >= 0 && gap <= WIN) {
            edges.push({
              src: sorted[i].id, dst: sorted[i + 1].id, kind: 'cooccur',
              weight: 1 - gap / WIN * 0.6,
              // 依据要说清楚：这是"时间相邻"推得的推测关联，不是库里的显式关系
              basis: 'time-proximity',
              basisNote: `${Math.round(gap / 60000)} 分钟内相邻`,
            })
          }
        }
      }
    }
    // 实体边补上实体名，前端详情面板才能说清"因为共同提到 X 而相关"
    for (const e of edges) {
      if (e.dst && String(e.dst).startsWith('e') && entName.has(e.dst)) {
        e.dstLabel = entName.get(e.dst)
        if (!e.basisNote) e.basisNote = `共同实体「${entName.get(e.dst)}」`
      }
    }
    return { nodes, edges, generated_at: now() }
  }

  /** 时间轴元信息：库里真实的时间跨度与按类型计数（供面板滑块用，不编造区间） */
  function timeRange() {
    const r = db.prepare(`SELECT
        MIN(created_at) AS minT, MAX(created_at) AS maxT, COUNT(*) AS total
      FROM memories WHERE status IN ('active','archived') AND visibility IN ('private','public')`).get()
    const byKind = db.prepare(`SELECT kind, COUNT(*) n, MIN(created_at) mn, MAX(created_at) mx
      FROM memories WHERE status IN ('active','archived') AND visibility IN ('private','public')
      GROUP BY kind ORDER BY n DESC`).all()
    return {
      minT: r?.minT || null,
      maxT: r?.maxT || null,
      total: r?.total || 0,
      byKind: byKind || [],
      serverNow: now(),
    }
  }

  function stats() {
    const one = (sql, ...p) => db.prepare(sql).get(...p)
    return {
      total: one("SELECT COUNT(*) n FROM memories WHERE status='active' AND (expires_at IS NULL OR expires_at > ?)", now()).n,
      archived: one("SELECT COUNT(*) n FROM memories WHERE status='archived'").n,
      byKind: db.prepare("SELECT kind, COUNT(*) n FROM memories WHERE status='active' AND (expires_at IS NULL OR expires_at > ?) GROUP BY kind").all(now()),
      entities: one('SELECT COUNT(*) n FROM entities').n,
      conflictsOpen: one('SELECT COUNT(*) n FROM conflicts WHERE resolved=0').n,
      dbBytes: one("SELECT page_count*page_size AS b FROM pragma_page_count(), pragma_page_size()").b,
    }
  }

  /** 管理页按全文筛选和分页，独立于星图的数量限制。 */
  function list({ q = '', kind = '', sort = 'time', offset = 0, limit = 40 } = {}) {
    const order = new Map([['importance', 'importance DESC, created_at DESC'], ['access', 'access_count DESC, created_at DESC'],
      ['time-asc', 'created_at ASC']]).get(sort) || 'created_at DESC'
    limit = Math.min(100, Math.max(1, Math.trunc(Number(limit)) || 40))
    offset = Math.max(0, Math.trunc(Number(offset)) || 0)
    const base = `FROM memories WHERE status='active' AND visibility IN ('private','public')
      AND (expires_at IS NULL OR expires_at>?)`
    const t = now(), term = String(q).trim()
    const where = base + (kind ? ' AND kind=?' : '') + (term ? ' AND instr(lower(text),lower(?))>0' : '')
    const args = [t, ...(kind ? [kind] : []), ...(term ? [term] : [])]
    const kinds = db.prepare(`SELECT DISTINCT kind ${base} ORDER BY kind`).all(t).map(row => row.kind)
    const total = db.prepare(`SELECT count(*) AS n ${where}`).get(...args).n
    const items = db.prepare(`SELECT id,kind,text AS label,importance,access_count AS accessCount,source,
      created_at AS ts,confirmed,is_inference AS isInference ${where} ORDER BY ${order}, id LIMIT ? OFFSET ?`)
      .all(...args, limit, offset)
    return { items, total, offset, limit, kinds }
  }

  function recent(limit = 20) {
    // 只列 active：面板里出现 deleted/archived 的条目会造成
    // "面板看得见、搜不到"的错觉（那也是污染源之一）
    return db.prepare(`SELECT id,kind,text,importance,status,source,created_at FROM memories
      WHERE status='active' AND (expires_at IS NULL OR expires_at>?) ORDER BY created_at DESC LIMIT ?`).all(now(), limit)
  }

  function auditList(limit = 50) {
    return db.prepare('SELECT * FROM audit_log ORDER BY t DESC LIMIT ?').all(limit)
  }

  function getById(id) { return get.get(id) }
  /** 向量索引状态（面板 / 自检用） */
  function vecStats(opts = {}) { try { return vecStore().stats(opts) } catch (e) { return { error: String(e?.message ?? e) } } }
  /** 待建向量的记忆（回填脚本 / 后台同步用）；model/dim 给定时，换模型/维度也算待补 */
  function vecPending(limit = 64, opts = {}) { try { return vecStore().pending(limit, opts) } catch { return [] } }
  /** 写入一条向量 */
  function vecUpsert(o) { try { return vecStore().upsert(o) } catch (e) { log?.('向量写入失败：' + (e?.message ?? e)); return false } }
  /** 删除一条向量（遗忘/合并时调用）——函数声明，提升后可在 merge/forget/purge 里先用 */
  function vecDelete(id) { try { return vecStore().del(id) } catch { return false } }
  /** 清理孤儿向量 */
  function vecPrune() { try { return vecStore().prune() } catch { return 0 } }

  return { note, search, get: getById, correct, merge, forget, purge, graphData, timeRange, stats, list, recent, auditList, linkEntities, vecStats, vecPending, vecUpsert, vecDelete, vecPrune }
}
