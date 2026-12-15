/**
 * 从「会话消息」里取出用户真正的发言 —— 注入协调器拿它当检索词。
 *
 * 为什么需要单独一层提取：
 *   qq-bridge 把每轮唤醒的**任务简报**当成 user/message 投进来，长这样：
 *
 *     【当前时间】…【当前角色】…【你的身份】…【会话令牌】…
 *     【反AI味】…【积极性】…【表情包策略】…
 *     【首回复节奏】…【此刻状态】未读 0 条；最近一条来自 私聊：带上书卡；…
 *     【沉睡前强制等待】…
 *     【本次消息快照】
 *     {"messages":[],"recent":[{"sender":"私聊","text":"下一站去图书馆",…},
 *                              {"sender":"我","text":"好，稍后见","isSelf":true},…]}
 *
 *   整块 2900 多字里，**用户真正说的话只在两处**：
 *     ① `【本次消息快照】` 里 isSelf 不为 true 的 text
 *     ② `【此刻状态】` 的「最近一条来自 X：<文本>」
 *   草率地「把所有【…】段都丢掉」会得到空串 → 检索永久失效（比不修更糟），
 *   所以这里按优先级抽：快照 → 此刻状态 → 非【段的人话。
 */

/** 去掉 DSH 自己塞进来的运行时上下文（英文），它不是用户发言 */
function isRuntimeContext(s) {
  return /^(Current runtime context|Current working directory|Approval prompts)/i.test(s)
}

/** 段落是不是系统简报（【当前时间】这种） */
function isSystemBlock(s) {
  if (!s) return true
  if (s.startsWith('【')) return true
  if (isRuntimeContext(s)) return true
  if (/^[[\]()（）【】\s·•\-—:：,，.。!！?？~～|/\\]+$/.test(s)) return true
  if (/^(原因|reason)\s*[:：]/i.test(s)) return true
  return false
}

/** 从文本里抠出第一个配平的 JSON 对象字面量 */
function sliceJsonObject(text) {
  const start = text.indexOf('{')
  if (start < 0) return ''
  let depth = 0
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return ''
}

/** ① 本次消息快照：只取对方说的话，跳过自己发的（isSelf） */
function fromSnapshot(text) {
  const mark = '【本次消息快照】'
  const at = text.indexOf(mark)
  if (at < 0) return ''
  const json = sliceJsonObject(text.slice(at + mark.length))
  if (!json) return ''
  let obj = null
  try { obj = JSON.parse(json) } catch { return '' }
  const rows = [
    ...(Array.isArray(obj.messages) ? obj.messages : []),
    ...(Array.isArray(obj.recent) ? obj.recent : []),
  ]
  const said = rows
    .filter((m) => m && m.isSelf !== true && String(m.sender || '') !== '我')
    .map((m) => String(m.text || m.plain || '').trim())
    .filter(Boolean)
  return said.join(' ')
}

/** ② 此刻状态里的「最近一条来自 X：<文本>」 */
function fromStatus(text) {
  const m = text.match(/最近一条来自[^：:\n]{0,24}[：:]\s*([^；;\n]+)/)
  if (!m) return ''
  return String(m[1] || '').trim()
}

/**
 * 清洗一段文本，只留用户说的人话。
 * @param {string} raw 原始文本（可能整段都是系统简报）
 * @returns {string} 检索词（可能是空串：定时唤醒、无人在说话）
 */
export function cleanUserText(raw) {
  const text = String(raw == null ? '' : raw).trim()
  if (!text) return ''

  // DSH 自己的运行时上下文（Current runtime context / DSH file policy / Time sampled…）
  // 整段都不是用户发言，直接判空。它的后续段落标题各不相同，逐行匹配会漏。
  if (/^Current runtime context\b/i.test(text)) return ''

  // 优先：快照里别人的发言（最准，逐条、逐人）
  const snap = fromSnapshot(text)
  if (snap) return trimQuery(snap)

  // 次选：此刻状态里的最后一条
  const status = fromStatus(text)
  if (status) return trimQuery(status)

  // 兜底：整段里混着人话（没有【】标记的老格式）
  const blocks = text.split(/\n{2,}/)
  const keep = []
  for (const b of blocks) {
    const s = String(b || '').trim()
    if (isSystemBlock(s)) continue
    keep.push(s)
  }
  return trimQuery(keep.join('\n'))
}

/** 去掉 @提及 / 引用前缀，压掉多余空白 */
function trimQuery(s) {
  let out = String(s || '').trim()
  out = out.replace(/^(\[?(?:@|引用|回复)[^\s]{0,24}\]?\s*[:：]?\s*)+/g, '').trim()
  return out.replace(/\s+/g, ' ').trim()
}

/** 从 DSH 的事件 data 里把用户正文取出来（取完即清洗） */
export function extractUserText(d) {
  if (!d) return ''
  if (typeof d === 'string') return cleanUserText(d)
  if (typeof d.text === 'string') return cleanUserText(d.text)
  if (typeof d.content === 'string') return cleanUserText(d.content)

  const parts = Array.isArray(d.content) ? d.content
    : Array.isArray(d.parts) ? d.parts
    : (d.message && Array.isArray(d.message.content)) ? d.message.content
    : null
  if (!parts) return ''

  const joined = parts
    .filter((p) => p && (p.type === 'text' || typeof p.text === 'string'))
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('\n')
  return cleanUserText(joined)
}