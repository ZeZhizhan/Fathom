// 只接收本仓库的正式标签。下载后从 Git 对象读取文件，不检出或运行远端脚本。
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

export const REPOSITORY = 'https://github.com/ZeZhizhan/Fathom'
const remote = REPOSITORY + '.git'
const manifest = 'release-manifest.json'
const tagPattern = /^(?:Fathom-)?v((?:0|[1-9]\d{0,6})\.(?:0|[1-9]\d{0,6})\.(?:0|[1-9]\d{0,6}))$/i
const digest = data => createHash('sha256').update(data.toString('utf8').replaceAll('\r\n','\n')).digest('hex')
export const managed = name => /^(?:package\.json|index\.js|cordis\.patch\.yml|CHANGELOG\.md|lib\/[a-z][a-z0-9-]*\.js|vendor\/mood\/[a-z][a-z0-9-]*\.js|panel\/(?:index\.html|template\.html|universe\.js|vendor\/three\.module\.min\.js|src\/[a-z][a-z0-9-]*\.(?:js|css))|scripts\/(?:build-panel|build-manifest|backfill-embeddings|eval-recall)\.mjs)$/.test(name)
const required = ['package.json','index.js','lib/update.js','lib/memory.js','panel/index.html','panel/universe.js','panel/vendor/three.module.min.js','CHANGELOG.md']
const baselineRequired = ['package.json','index.js','lib/memory.js','panel/index.html','panel/universe.js','panel/vendor/three.module.min.js','CHANGELOG.md']

function compare(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  return x[0]-y[0] || x[1]-y[1] || x[2]-y[2]
}
export function latestTag(text) {
  const tags = new Map()
  for (const line of text.split(/\r?\n/)) {
    const parts = /^([0-9a-f]{40})\s+refs\/tags\/([^\s^]+)(\^\{\})?$/.exec(line)
    if (!parts) continue
    const [,sha,tag,peeled] = parts, version = tagPattern.exec(tag)?.[1]
    if (version && (peeled || !tags.has(tag))) tags.set(tag,{version,tag,sha})
  }
  const [best] = [...tags.values()].sort((a,b)=>compare(b.version,a.version))
  if (!best) throw new Error('仓库暂时没有正式版本标签。')
  return best
}

function run(file, args, cwd, input) {
  return new Promise((resolve,reject) => {
    const child = execFile(file, args, { cwd, windowsHide:true, timeout:60000, maxBuffer:32*1024*1024,
      encoding:'buffer', env:{ ...process.env, GIT_TERMINAL_PROMPT:'0', GCM_INTERACTIVE:'never' } },
    (err,out) => err ? reject(err) : resolve(out))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}
async function proxyArgs() {
  // Git for Windows 默认不会跟随系统代理。只为本次匿名读取采用本机代理。
  if (process.platform !== 'win32' || process.env.HTTPS_PROXY || process.env.https_proxy) return []
  try {
    const res = await run('reg.exe',['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],tmpdir())
    const text = res.toString()
    if (!/ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(text)) return []
    const m = /ProxyServer\s+REG_SZ\s+(?:http:\/\/)?((?:127\.0\.0\.1|localhost):\d{1,5})\s*$/im.exec(text)
    if (m) return ['-c',`http.proxy=http://${m[1]}`]
  } catch { /* 无代理时使用 Git 自身配置 */ }
  return []
}
async function git(args, cwd = tmpdir(), input) {
  try {
    const opts = input ? [] : await proxyArgs()
    return await run('git',['-c','credential.helper=','-c','http.followRedirects=false','-c','protocol.allow=never',
      '-c','protocol.https.allow=always',...opts,...args],cwd,input)
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error('未找到 Git，请安装 Git 后重启 DSH Web。')
    throw new Error('读取 GitHub 失败，请检查网络、系统代理及仓库访问权限后重试。')
  }
}
export async function checkRemote() {
  return latestTag((await git(['ls-remote','--tags',remote])).toString())
}

function validateFiles(meta, version) {
  if (meta.name !== 'dsh-mind' || meta.version !== version || !meta.files || Array.isArray(meta.files)) throw new Error('升级清单版本或插件名称不匹配。')
  const files = Object.keys(meta.files)
  if (files.length>160 || !required.every(f=>files.includes(f)) || files.some(f=>!managed(f) || !/^[a-f0-9]{64}$/.test(meta.files[f]))) throw new Error('升级清单缺少必要文件或包含不支持的路径。')
  return files
}

export async function downloadRelease(candidate) {
  const dir = mkdtempSync(join(tmpdir(),'fathom-fetch-'))
  try {
    await git(['clone','--quiet','--bare','--depth=1','--single-branch','--branch',candidate.tag,remote,dir])
    const head = (await git(['rev-parse','HEAD'],dir)).toString().trim()
    if (head !== candidate.sha) throw new Error('远程标签已变动，请重新检查。')
    const content = await git(['cat-file','blob',`${head}:${manifest}`],dir)
    const names = validateFiles(JSON.parse(content),candidate.version)
    const result = new Map([[manifest,content]])
    const bytes = await git(['cat-file','--batch'],dir,names.map(n=>head+':'+n+'\n').join(''))
    let cursor = 0
    for (const name of names) {
      const end = bytes.indexOf(10,cursor)
      const header = /^\w+ blob (\d+)$/.exec(bytes.toString('ascii',cursor,end))
      if (!header || end<0 || Number(header[1])>8*1024*1024) throw new Error(`文件不可用或超出大小限制：${name}`)
      cursor = end+1
      result.set(name,bytes.subarray(cursor,cursor+Number(header[1])))
      cursor += Number(header[1])+1
    }
    return result
  } finally { rmSync(dir,{recursive:true,force:true}) }
}

export async function downloadBaseline(version) {
  const tag = `Fathom-V${version}`
  const dir = mkdtempSync(join(tmpdir(),'fathom-baseline-'))
  try {
    const refs = (await git(['ls-remote','--tags',remote,`refs/tags/${tag}`])).toString()
    const refLines=refs.trim().split(/\r?\n/).map(line=>/^([0-9a-f]{40})\s+refs\/tags\/[^\s^]+(\^\{\})?$/.exec(line)).filter(Boolean)
    const ref=refLines.find(m=>m[2])||refLines[0]
    if (!ref) throw new Error(`仓库中没有当前版本 ${version} 的安全基线，请手动更新。`)
    await git(['clone','--quiet','--bare','--depth=1','--single-branch','--branch',tag,remote,dir])
    const head = (await git(['rev-parse','HEAD'],dir)).toString().trim()
    if (head !== ref[1]) throw new Error('当前版本标签已变动，请手动更新。')
    const pkg = JSON.parse(await git(['cat-file','blob',`${head}:package.json`],dir))
    if (pkg.name !== 'dsh-mind' || pkg.version !== version) throw new Error('当前版本标签与安装包信息不匹配。')
    const tree = (await git(['ls-tree','-r','--name-only',head],dir)).toString().split(/\r?\n/).filter(n=>managed(n))
    if (!baselineRequired.every(n=>tree.includes(n))) throw new Error('当前版本标签缺少安全基线文件。')
    const bytes = await git(['cat-file','--batch'],dir,tree.map(n=>head+':'+n+'\n').join(''))
    const result = new Map()
    let cursor=0
    for(const name of tree) {
      const end=bytes.indexOf(10,cursor), header=/^\w+ blob (\d+)$/.exec(bytes.toString('ascii',cursor,end))
      if(!header||end<0||Number(header[1])>8*1024*1024) throw new Error(`基线文件不可用：${name}`)
      cursor=end+1; result.set(name,bytes.subarray(cursor,cursor+Number(header[1]))); cursor+=Number(header[1])+1
    }
    return result
  } finally { rmSync(dir,{recursive:true,force:true}) }
}

function readLocal(root,name) {
  let path = root
  for (const part of name.split('/')) {
    path = join(path,part)
    let stat
    try { stat=lstatSync(path) } catch (e) { if (e.code==='ENOENT') return null; throw e }
    if (stat.isSymbolicLink()) throw new Error(`检测到链接，已停止更新：${name}`)
  }
  return readFileSync(path)
}
function replace(root,name,bytes) {
  const dest=join(root,name)
  if (bytes===null) { rmSync(dest,{force:true}); return }
  mkdirSync(dirname(dest),{recursive:true})
  const id=randomUUID(), temp=dest+'.'+id+'.tmp', displaced=dest+'.'+id+'.old'
  let moved=false
  try {
    writeFileSync(temp,bytes,{flag:'wx'})
    if(existsSync(dest)){renameSync(dest,displaced);moved=true}
    try { renameSync(temp,dest) }
    catch(err) { if(moved) renameSync(displaced,dest);moved=false;throw err }
    if(moved){rmSync(displaced,{force:true});moved=false}
  } finally {
    rmSync(temp,{force:true})
    if(moved && !existsSync(dest)) renameSync(displaced,dest)
    else if(moved) rmSync(displaced,{force:true})
  }
}

export function installFiles(root, current, candidate, payload, write=replace, baseline=null) {
  const oldManifest=readLocal(root,manifest)
  const before=oldManifest ? JSON.parse(oldManifest) : null, after=JSON.parse(payload.get(manifest))
  if (!before && !baseline) throw new Error('当前版本缺少原始文件清单，无法验证本地修改。')
  const oldNames=before ? validateFiles(before,current) : [...baseline.keys()], names=validateFiles(after,candidate.version)
  if (compare(candidate.version,current)<=0) throw new Error('只允许升级到更高版本。')
  if (oldNames.some(n=>!names.includes(n))) throw new Error('新版本移除了程序文件，请手动合并升级。')
  const originals=new Map(), changes=[]
  for (const name of names) {
    const bytes=payload.get(name)
    if (!bytes || digest(bytes)!==after.files[name]) throw new Error(`下载校验失败：${name}`)
    const old=readLocal(root,name)
    if (old && digest(old)===after.files[name]) continue
    const oldDigest=before?.files[name] || (baseline?.has(name) ? digest(baseline.get(name)) : undefined)
    if ((old ? digest(old) : undefined)!==oldDigest) throw new Error(`检测到本地修改：${name}。未覆盖，请先手动合并。`)
    originals.set(name,old); changes.push(name)
  }
  const pkg=JSON.parse(payload.get('package.json'))
  if (pkg.name!=='dsh-mind'||pkg.version!==candidate.version||pkg.main!=='index.js') throw new Error('安装包与目标版本不匹配。')
  changes.push(manifest); originals.set(manifest,oldManifest)
  const backup=mkdtempSync(join(dirname(root),`.fathom-backup-${current}-`))
  for (const [name,bytes] of originals) if (bytes) replace(backup,name,bytes)
  replace(backup,'backup.json',JSON.stringify({from:current,to:candidate.version,added:changes.filter(n=>!originals.get(n))},null,2))
  const written=[]
  try {
    for (const name of changes) {
      const now=readLocal(root,name),original=originals.get(name)
      if (now===null ? original!==null : !original?.equals(now)) throw new Error(`写入前文件已变化：${name}`)
      write(root,name,payload.get(name)); written.push(name)
    }
  } catch (err) {
    let failed=false
    for (const name of written.reverse()) {
      try { replace(root,name,originals.get(name)) } catch { failed=true }
    }
    if (failed) throw new Error('回滚不完整，请从备份恢复：'+backup)
    throw new Error('已撤销本次更新。'+err.message)
  }
  return {backup,changed:changes.length-1}
}

export function createUpdater(path,{check=checkRemote,download=downloadRelease,baseline=downloadBaseline}={}) {
  const root=realpathSync(path), running=JSON.parse(readLocal(root,'package.json')).version
  let release=null, checkedAt=null, busy=false, lastInstall=null
  function status() {
    const installed=JSON.parse(readLocal(root,'package.json')).version
    return {running,installed,repository:REPOSITORY,release,checkedAt,busy,lastInstall,
      restart:installed!==running, available:!!release && compare(release.version,installed)>0}
  }
  async function action(type, body) {
    if (busy) throw new Error('已有更新任务正在运行。')
    busy=true
    try {
      if (type==='check') {
        release=null; checkedAt=null
        release=await check();checkedAt=Date.now()
      } else if (type==='install') {
        if (status().restart) throw new Error('请先重启 DSH Web。')
        if (!release || !status().available || body?.sha!==release.sha || body?.version!==release.version || Date.now()-checkedAt>900000) throw new Error('请重新检查版本后再确认安装。')
        const target=release, payload=await download(target)
        const oldManifest=readLocal(root,manifest)
        const prior=oldManifest ? null : await baseline(running)
        lastInstall=installFiles(root,running,target,payload,replace,prior)
      } else throw new Error('未知升级操作。')
    } finally { busy=false }
    return status()
  }
  return {status,action}
}

export function localUpdateRequest(req) {
  const peer=req.socket?.remoteAddress, host=req.headers.host || '', origin=req.headers.origin
  if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(peer) || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return false
  if (req.headers.forwarded || req.headers['x-forwarded-for']) return false
  return req.headers['x-dsh-mind']==='1' && (!origin || origin==='http://'+host || origin==='https://'+host)
}
