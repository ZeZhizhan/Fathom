// dsh-mind / lib/tts.js —— 语音合成与发送
//
// 职责：
//   ① BreezeBlue 克隆音色合成（需要 HTTP 代理，Node 的 fetch 不读系统代理）
//   ② 直连 SnowLuma 的 OneBot v11 接口，用 base64:// 发语音条（**不落盘**）
//   ③ 限流（防刷屏）
//
// 为什么不再用纯 base64 发语音：
//   SnowLuma 的 record 段能吃 base64://，但 base64 里**没有扩展名**，
//   网关只能猜格式。猜错/猜不出时它会转出一段很短的 SILK，QQ 上就是
//   「话说一半就断了」（短句尤其明显）。桥接自己的 qq_send_voice 是按
//   **带扩展名的文件路径**发的 —— 这里改成同样的方式：写一个临时 .mp3，
//   发完立刻删除。网关靠后缀正确转 SILK，长度就完整了。

import { execFileSync } from 'node:child_process'
import http from 'node:http'
import https from 'node:https'
import { existsSync, readFileSync } from 'node:fs'
import { writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { URL } from 'node:url'

/* ═══════════════════════════════════════════════════════════════════
   HTTP 请求（支持代理）
   ───────────────────────────────────────────────────────────────────
   api.breeze.blue 在国内网络下不直连可达，而 **Node 的 fetch 不读系统代理**
   （curl / PowerShell 会读，Node 不会）。所以这里用原生 http CONNECT 建隧道，
   不引入 undici 等依赖。代理不可用时自动降级直连。
   ═══════════════════════════════════════════════════════════════════ */
function requestWithProxy(urlStr, { method = 'GET', headers = {}, body = null, proxy = null, timeoutMs = 60000 } = {}) {
  const target = new URL(urlStr)
  const host = target.hostname
  // 端口必须取自 URL（中转站常用 https://host:8788），不能写死 443/80
  const defaultPort = target.protocol === 'https:' ? 443 : 80
  const port = Number(target.port || defaultPort)
  // Host 头要带端口，否则不少中转站/反代会 404 或 421
  const hostHeader = target.port ? host + ':' + target.port : host
  const path = target.pathname + target.search

  return new Promise((resolve, reject) => {
    const doRequest = (socket) => {
      const mod = target.protocol === 'https:' ? https : http
      const req = mod.request({
        host, port, path, method,
        headers: { ...headers, host: headers.host || hostHeader },
        ...(socket ? { socket, agent: false } : {}),
        servername: target.protocol === 'https:' ? host : undefined,
        timeout: timeoutMs,
      }, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({
          status: res.statusCode || 0,
          headers: res.headers || {},
          buffer: Buffer.concat(chunks),
        }))
      })
      req.on('error', reject)
      req.on('timeout', () => req.destroy(new Error('请求超时（' + timeoutMs + 'ms）')))
      if (body) req.write(body)
      req.end()
    }

    if (!proxy) return doRequest(null)

    let pUrl
    try { pUrl = new URL(proxy) } catch { return doRequest(null) }

    const connectReq = http.request({
      host: pUrl.hostname,
      port: Number(pUrl.port || 7890),
      method: 'CONNECT',
      path: host + ':' + port,
      headers: { host: host + ':' + port },
      timeout: 20000,
    })
    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) return reject(new Error('代理 CONNECT 失败（HTTP ' + res.statusCode + '）'))
      doRequest(socket)
    })
    connectReq.on('error', reject)
    connectReq.on('timeout', () => connectReq.destroy(new Error('代理连接超时')))
    connectReq.end()
  })
}

/* ═══════════════════════════════════════════════════════════════════
   BreezeBlue TTS
   ═══════════════════════════════════════════════════════════════════ */
export async function synthesize(text, cfg = {}) {
  const apiKey = String(cfg.apiKey || '').trim()
  if (!apiKey) throw new Error('缺少 BreezeBlue API key')
  const voiceId = String(cfg.voiceId || '').trim()
  if (!voiceId) throw new Error('缺少 voiceId')

  const baseUrl = String(cfg.baseUrl || 'https://api.breeze.blue').replace(/\/+$/, '')

  const payload = {
    text: String(text),
    model_id: cfg.modelId || 'breeze-tts-2',
    language_code: cfg.languageCode || 'zh',
  }

  // ⚠️ use_speaker_boost 是解决"气声多"的关键：默认 false 时不像克隆原声。
  //    官方文档：Improve similarity to the reference voice. Default: false.
  //    注意：instructions 非空且 guidance_scale > 1 时它会被忽略，所以默认不传 instructions。
  const vs = {}
  if (cfg.useSpeakerBoost === true) vs.use_speaker_boost = true
  if (cfg.speed != null) vs.speed = Number(cfg.speed)
  if (cfg.guidanceScale != null) vs.guidance_scale = Number(cfg.guidanceScale)
  if (Object.keys(vs).length) payload.voice_settings = vs

  const bodyStr = JSON.stringify(payload)
  const res = await requestWithProxy(`${baseUrl}/v1/text-to-speech/${voiceId}`, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(bodyStr),
    },
    body: bodyStr,
    proxy: cfg.proxy || null,
    timeoutMs: Number(cfg.timeoutMs) || 60000,
  })

  if (res.status !== 200) {
    throw new Error('BreezeBlue 合成失败（HTTP ' + res.status + '）：' + res.buffer.toString('utf8').slice(0, 300))
  }
  if (!res.buffer.length) throw new Error('BreezeBlue 返回空音频')

  return { buffer: res.buffer, contentType: String(res.headers['content-type'] || 'audio/mpeg') }
}

/** 查账户余额（诊断用） */
export async function breezeBalance(cfg = {}) {
  const res = await requestWithProxy(`${String(cfg.baseUrl || 'https://api.breeze.blue').replace(/\/+$/, '')}/v1/account/balance`, {
    headers: { 'xi-api-key': String(cfg.apiKey || '') },
    proxy: cfg.proxy || null,
    timeoutMs: 20000,
  })
  if (res.status !== 200) return null
  try { return JSON.parse(res.buffer.toString('utf8')) } catch { return null }
}

/**
 * 余额查询：不同服务商用不同接口，挨个试。
 *   1) BreezeBlue        GET /v1/account/balance        （xi-api-key）
 *   2) one-api / new-api GET /api/user/self             （Bearer，国内中转站常见）
 *   3) OpenAI 风格        GET /v1/dashboard/billing/subscription + /usage
 * 全都不支持时返回 supported:false，面板据此显示"该地址未提供余额接口"。
 */
export async function breezeQuota(cfg = {}) {
  const base = String(cfg.baseUrl || 'https://api.breeze.blue').replace(/\/+$/, '')
  const apiKey = String(cfg.apiKey || '')
  const proxy = cfg.proxy || null
  const tried = []
  let lastError = ''

  const getJson = async (path, headers) => {
    try {
      const res = await requestWithProxy(base + path, { headers, proxy, timeoutMs: 15000 })
      tried.push({ path, status: res.status })
      if (res.status !== 200) {
        const txt = res.buffer.toString('utf8').slice(0, 200)
        tried.push({ path, status: res.status, body: txt })
        lastError = txt
        return null
      }
      return JSON.parse(res.buffer.toString('utf8'))
    } catch (e) {
      tried.push({ path, status: 0, error: e?.message || String(e) })
      lastError = e?.message || String(e)
      return null
    }
  }

  const money = (v) => (typeof v === 'number' ? Number(v.toFixed(2)) : null)

  // 0) 自建中转站的 /balance（FastAPI 小站常见；鉴权头部各家不同，逐个试）
  //    返回体常见形态：{credits} / {balance} / {remaining} / {data:{quota|credits|balance}}
  let relayError = ''
  for (const [label, hdrs] of [
    ['/balance(Bearer)', { authorization: 'Bearer ' + apiKey }],
    ['/balance(raw)', { authorization: apiKey }],
    ['/balance(xi)', { 'xi-api-key': apiKey }],
  ]) {
    const j = await getJson('/balance', hdrs)
    if (!j) {
      const hit = tried.filter((t) => t.path === '/balance' && t.body).pop()
      if (hit && hit.status === 401) relayError = hit.body
    }
    if (j && typeof j === 'object') {
      const d = (j.data && typeof j.data === 'object') ? j.data : j
      const raw = d.credits ?? d.balance ?? d.remaining ?? d.amount ?? d.quota
      const unit = (typeof d.unit === 'string' && d.unit) ? ' ' + d.unit : ' credits'
      const num = typeof raw === 'number' ? raw : (typeof raw === 'string' && raw.trim() !== '' ? raw : null)
      if (num !== null) {
        return {
          supported: true, source: 'relay',
          display: String(num) + (typeof raw === 'number' ? unit : ''),
          raw: j, tried,
        }
      }
    }
  }

  // 1) BreezeBlue
  const breeze = await getJson('/v1/account/balance', { 'xi-api-key': apiKey })
  if (breeze) {
    const credits = money(breeze.credits ?? breeze.balance ?? breeze.credit)
    return {
      supported: true, source: 'breeze',
      display: credits != null ? (credits + ' credits') : JSON.stringify(breeze).slice(0, 120),
      raw: breeze, tried,
    }
  }

  // 2) one-api / new-api
  const self = await getJson('/api/user/self', { authorization: 'Bearer ' + apiKey })
  if (self && self.data) {
    const d = self.data
    const quota = typeof d.quota === 'number' ? d.quota : null
    // new-api 默认 500000 quota = 1 美元
    const usd = quota != null ? money(quota / 500000) : null
    const used = typeof d.used_quota === 'number' ? money(d.used_quota / 500000) : null
    return {
      supported: true, source: 'one-api',
      display: (usd != null ? '$' + usd : '—') + (used != null ? '（已用 $' + used + '）' : ''),
      raw: self, tried,
    }
  }

  // 3) OpenAI 风格：订阅额度 - 已用
  const sub = await getJson('/v1/dashboard/billing/subscription', { authorization: 'Bearer ' + apiKey })
  if (sub && typeof sub.hard_limit_usd === 'number') {
    const usage = await getJson('/v1/dashboard/billing/usage?start_date=2024-01-01&end_date=2099-12-31',
      { authorization: 'Bearer ' + apiKey })
    const usedUsd = usage && typeof usage.total_usage === 'number' ? usage.total_usage / 100 : null
    const left = usedUsd != null ? money(sub.hard_limit_usd - usedUsd) : money(sub.hard_limit_usd)
    return {
      supported: true, source: 'openai-billing',
      display: (left != null ? '$' + left : '—') + (usedUsd != null ? '（已用 $' + money(usedUsd) + '）' : ''),
      raw: { subscription: sub, usage }, tried,
    }
  }

  return {
    supported: false, source: null, display: '', raw: null, tried,
    reason: relayError || lastError,
    hint: relayError ? '中转站 /balance 要求的是它自己的 relay token，不是 TTS 用的 sk- 密钥' : '',
  }
}

/* 从 API 地址拉模型列表：面板的"模型"下拉用它填充，拉不到就用调用方给的兜底。 */
export async function breezeModels(cfg = {}) {
  const base = String(cfg.baseUrl || 'https://api.breeze.blue').replace(/\/+$/, '')
  const apiKey = String(cfg.apiKey || '')
  for (const p of ['/v1/models', '/models']) {
    try {
      const res = await requestWithProxy(base + p, {
        headers: apiKey ? { 'xi-api-key': apiKey, authorization: 'Bearer ' + apiKey } : {},
        proxy: cfg.proxy || null,
        timeoutMs: 12000,
      })
      if (res.status !== 200) continue
      const body = JSON.parse(res.buffer.toString('utf8'))
      const rows = Array.isArray(body) ? body : (body.data || body.models || [])
      const ids = rows
        .map((m) => (typeof m === 'string' ? m : (m.id || m.model_id || m.name)))
        .filter((x) => typeof x === 'string' && x)
      if (ids.length) return [...new Set(ids)]
    } catch { /* 换下一个路径 */ }
  }
  return []
}

/* ═══════════════════════════════════════════════════════════════════
   SnowLuma（OneBot v11）
   ───────────────────────────────────────────────────────────────────
   只读 qq-bridge 的 config.json 拿地址与 token，凭据不重复保存。
   ═══════════════════════════════════════════════════════════════════ */
function findBridgeConfig() {
  const candidates = [
    process.env.QQ_BRIDGE_CONFIG,
    process.env.QQ_BRIDGE_DIR ? join(process.env.QQ_BRIDGE_DIR, 'config.json') : null,
    join(homedir(), 'qq-bridge', 'config.json'),
    join(homedir(), 'Documents', 'qq-bridge', 'config.json'),
    process.env.DSH_HOME ? join(process.env.DSH_HOME, '..', 'qq-bridge', 'config.json') : null,
  ].filter(Boolean)
  for (const p of candidates) {
    try { if (existsSync(p)) return JSON.parse(readFileSync(p, 'utf8')) } catch { /* next */ }
  }
  return null
}

export function resolveSnowLuma(override = {}) {
  const br = findBridgeConfig() || {}
  const sn = br.snowluma || {}
  return {
    httpUrl: String(override.httpUrl || process.env.SNOWLUMA_HTTP || sn.httpUrl || 'http://127.0.0.1:3000').replace(/\/+$/, ''),
    token: String(override.token || process.env.SNOWLUMA_TOKEN || sn.accessToken || ''),
    ownerQQ: Number(override.ownerQQ || process.env.QQ_OWNER || br.ownerQQ || 0),
  }
}

async function callOneBot(sl, action, params) {
  const res = await fetch(`${sl.httpUrl}/${action}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(sl.token ? { authorization: `Bearer ${sl.token}` } : {}),
    },
    body: JSON.stringify(params || {}),
    signal: AbortSignal.timeout(60000),
  })
  let body = {}
  try { body = await res.json() } catch { /* 空响应 */ }
  if (!res.ok) throw new Error('OneBot ' + action + ' HTTP ' + res.status + '：' + JSON.stringify(body).slice(0, 200))
  if (typeof body.retcode === 'number' && body.retcode !== 0) {
    throw new Error('OneBot ' + action + ' retcode=' + body.retcode + '：' + (body.message || body.wording || '').slice(0, 200))
  }
  return body
}

/** 找 ffmpeg：环境变量 → qq-bridge 配置 → PATH */
let __ffmpegPath = null
let __ffmpegChecked = false
function findFfmpeg() {
  if (__ffmpegChecked) return __ffmpegPath
  __ffmpegChecked = true
  const cands = [process.env.FFMPEG_PATH, process.env.FFMPEG_BIN]
  try {
    const br = findBridgeConfig() || {}
    const p = br.socialV2 && br.socialV2.voice && br.socialV2.voice.ffmpegPath
    if (p) cands.push(p)
  } catch { /* 忽略 */ }
  cands.push('ffmpeg')
  for (const c of cands) {
    if (!c) continue
    try {
      execFileSync(c, ['-version'], { stdio: 'ignore', timeout: 8000 })
      __ffmpegPath = c
      return c
    } catch { /* 试下一个 */ }
  }
  __ffmpegPath = null
  return null
}

/**
 * 给合成结果补一点头尾静音。
 * 为什么要补：TTS 是「贴着字尾就结束」，网关再把时长取整（round 到秒），
 * 末尾半个字很容易被切掉——听感就是「最后一个字念到一半没了」。
 * 补 80ms 头 + 650ms 尾，既修掉截断，又像真人按完语音键的收尾。
 * 没有 ffmpeg 时原样返回（宁可不补，也不能让语音发不出去）。
 */
export async function padVoice(buffer, { leadMs = 80, tailMs = 650 } = {}) {
  const bin = findFfmpeg()
  if (!bin) return { buffer, padded: false }
  const inFile = join(tmpdir(), 'dsh-mind-in-' + randomUUID() + '.mp3')
  const outFile = join(tmpdir(), 'dsh-mind-out-' + randomUUID() + '.mp3')
  try {
    await writeFile(inFile, buffer)
    const af = 'adelay=' + leadMs + '|' + leadMs + ',apad=pad_dur=' + (tailMs / 1000).toFixed(3)
    execFileSync(bin, ['-v', 'error', '-y', '-i', inFile, '-af', af,
      '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '24000', '-ac', '1', outFile],
      { stdio: 'ignore', timeout: 20000 })
    const out = readFileSync(outFile)
    return { buffer: out.length ? out : buffer, padded: out.length > 0 }
  } catch {
    return { buffer, padded: false }
  } finally {
    unlink(inFile).catch(() => {})
    unlink(outFile).catch(() => {})
  }
}

/** 把内存里的音频作为 QQ 语音条发出去
 *  走「临时文件 + 带扩展名的路径」而不是 base64：
 *  网关要靠后缀识别格式再转 SILK，base64 没有后缀会导致语音被截短。
 *  发送结束后立即删除临时文件；失败则回退到 base64（旧行为，至少能出声）。
 */
export async function sendVoiceBase64(sl, userId, buffer, ext = '.mp3') {
  const { buffer: audio, padded } = await padVoice(buffer)
  const tmp = join(tmpdir(), 'dsh-mind-voice-' + randomUUID() + ext)
  try {
    await writeFile(tmp, audio)
    const fileUri = 'file:///' + tmp.replace(/\\/g, '/')
    const body = await callOneBot(sl, 'send_private_msg', {
      user_id: Number(userId),
      message: [{ type: 'record', data: { file: fileUri } }],
    })
    return { messageId: body.data?.message_id ?? null, bytes: audio.length, via: 'file', padded }
  } catch (e) {
    // 回退：有些网关不允许本地路径，那就退回 base64
    const body = await callOneBot(sl, 'send_private_msg', {
      user_id: Number(userId),
      message: [{ type: 'record', data: { file: 'base64://' + audio.toString('base64') } }],
    })
    return { messageId: body.data?.message_id ?? null, bytes: audio.length, via: 'base64', padded, fileError: e?.message || String(e) }
  } finally {
    unlink(tmp).catch(() => {})
  }
}

/** SnowLuma 健康检查 */
export async function snowLumaHealth(sl) {
  try {
    const body = await callOneBot(sl, 'get_login_info', {})
    return { ok: true, userId: body.data?.user_id ?? null, nickname: body.data?.nickname ?? '', httpUrl: sl.httpUrl }
  } catch (e) {
    return { ok: false, httpUrl: sl.httpUrl, error: (e?.message ?? String(e)).slice(0, 200) }
  }
}

/* ═══════════════════════════════════════════════════════════════════
   限流
   ═══════════════════════════════════════════════════════════════════ */
export function createRateLimiter({ maxPerMinute = 2, maxPerHour = 10 } = {}) {
  const stamps = []
  const prune = (now) => {
    const hourAgo = now - 3600000
    while (stamps.length && stamps[0] < hourAgo) stamps.shift()
  }
  return {
    check(nowMs) {
      const now = nowMs || Date.now()
      prune(now)
      const minuteAgo = now - 60000
      const inMinute = stamps.filter((t) => t >= minuteAgo).length
      if (inMinute >= maxPerMinute) {
        return { ok: false, reason: '每分钟最多 ' + maxPerMinute + ' 条语音，稍等一下', inMinute, inHour: stamps.length }
      }
      if (stamps.length >= maxPerHour) {
        return { ok: false, reason: '每小时最多 ' + maxPerHour + ' 条语音', inMinute, inHour: stamps.length }
      }
      return { ok: true, inMinute, inHour: stamps.length }
    },
    commit(nowMs) { stamps.push(nowMs || Date.now()) },
    usage(nowMs) {
      const now = nowMs || Date.now()
      prune(now)
      const minuteAgo = now - 60000
      return { inMinute: stamps.filter((t) => t >= minuteAgo).length, inHour: stamps.length, maxPerMinute, maxPerHour }
    },
  }
}
