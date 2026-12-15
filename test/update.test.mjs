import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { latestTag, createUpdater, installFiles, localUpdateRequest, managed } from '../lib/update.js'

const target={version:'1.2.0',tag:'Fathom-V1.2.0',sha:'b'.repeat(40)}
const hash=b=>createHash('sha256').update(b.toString().replaceAll('\r\n','\n')).digest('hex')
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'fathom-test-')), root=join(dir,'plugin')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const original=new Map(), payload=new Map()
  for (const [files,version] of [[original,'1.1.0'],[payload,'1.2.0']]) {
    const meta={name:'dsh-mind',version,files:{}}
    for (const key of ['package.json','index.js','lib/update.js','lib/memory.js','panel/index.html','panel/universe.js','panel/vendor/three.module.min.js','CHANGELOG.md']) {
      const bytes=Buffer.from(key==='package.json'?JSON.stringify({name:meta.name,version,main:'index.js'}):key+version)
      files.set(key,bytes);meta.files[key]=hash(bytes)
    }
    files.set('release-manifest.json',Buffer.from(JSON.stringify(meta)))
  }
  for(const [key,bytes] of original){mkdirSync(dirname(join(root,key)),{recursive:true});writeFileSync(join(root,key),bytes)}
  writeFileSync(join(root,'settings.json'),'mine')
  return {root,payload,original}
}

test('升级：按版本号而不是字典顺序选正式版本，支持附注标签',()=>{
  const line=(tag,id)=>`${id.repeat(40)}\trefs/tags/${tag}`
  assert.deepEqual(latestTag([line('v2.0.0-beta.2','f'),line('Fathom-V1.10.0','a'),line('Fathom-V1.10.0^{}','c'),line('v1.9.9','b')].join('\n')),
    {version:'1.10.0',tag:'Fathom-V1.10.0',sha:'c'.repeat(40)})
  assert.throws(()=>latestTag(''))
})
test('升级：仅本机同源控制，清单不包含数据目录',()=>{
  const req={headers:{host:'127.0.0.1:3080',origin:'http://127.0.0.1:3080','x-dsh-mind':'1'},socket:{remoteAddress:'127.0.0.1'}}
  assert.equal(localUpdateRequest(req),true)
  assert.equal(localUpdateRequest({...req,socket:{remoteAddress:'192.0.2.1'}}),false)
  assert.equal(localUpdateRequest({...req,headers:{...req.headers,origin:'https://example.org'}}),false)
  for(const p of ['settings.json','data/memory.db','../index.js','lib/../index.js','panel/src/app.js.bak','state.json']) assert.ok(!managed(p))
})
test('升级：锁定检查时的提交，备份、保留数据并提示重启',async t=>{
  const {root,payload,original}=fixture(t)
  const api=createUpdater(root,{check:async()=>target,download:async()=>payload})
  await assert.rejects(api.action('install',target),/重新检查/)
  assert.equal((await api.action('check')).available,true)
  await assert.rejects(api.action('install',{...target,sha:'a'.repeat(40)}),/重新检查/)
  const result=await api.action('install',target)
  assert.ok(result.restart);assert.equal(result.installed,'1.2.0');assert.equal(result.running,'1.1.0')
  assert.deepEqual(readFileSync(join(result.lastInstall.backup,'index.js')),original.get('index.js'))
  assert.equal(readFileSync(join(root,'settings.json'),'utf8'),'mine')
  assert.equal(createUpdater(root).status().restart,false)
  await assert.rejects(api.action('install',target),/重启/)
})
test('升级：修改、文件缺失和错误摘要均在写入前拦截',t=>{
  const {root,payload,original}=fixture(t)
  const f=join(root,'lib/memory.js')
  writeFileSync(f,'custom')
  assert.throws(()=>installFiles(root,'1.1.0',target,payload),/本地修改/)
  assert.equal(readFileSync(f,'utf8'),'custom');rmSync(f)
  assert.throws(()=>installFiles(root,'1.1.0',target,payload),/本地修改/)
  writeFileSync(f,original.get('lib/memory.js'))
  payload.set('CHANGELOG.md',Buffer.from('broken'))
  assert.throws(()=>installFiles(root,'1.1.0',target,payload),/校验失败/)
  assert.deepEqual(readFileSync(join(root,'package.json')),original.get('package.json'))
})
test('升级：旧版无清单时按官方标签基线检查并保留未修改程序',t=>{
  const {root,payload,original}=fixture(t)
  rmSync(join(root,'release-manifest.json'))
  rmSync(join(root,'lib/update.js'))
  const baseline=new Map([...original].filter(([name])=>name!=='release-manifest.json'&&name!=='lib/update.js'))
  const result=installFiles(root,'1.1.0',target,payload,undefined,baseline)
  assert.equal(result.changed,8)
  assert.equal(readFileSync(join(root,'settings.json'),'utf8'),'mine')
  assert.ok(existsSync(join(root,'release-manifest.json')))
})
test('升级：旧版无清单且程序有本地修改时不覆盖',t=>{
  const {root,payload,original}=fixture(t)
  rmSync(join(root,'release-manifest.json'))
  rmSync(join(root,'lib/update.js'))
  const baseline=new Map([...original].filter(([name])=>name!=='release-manifest.json'&&name!=='lib/update.js'))
  writeFileSync(join(root,'lib/memory.js'),'local edit')
  assert.throws(()=>installFiles(root,'1.1.0',target,payload,undefined,baseline),/本地修改/)
  assert.equal(readFileSync(join(root,'lib/memory.js'),'utf8'),'local edit')
})
test('升级：模拟写入中断后恢复旧文件与清单',t=>{
  const {root,payload,original}=fixture(t)
  assert.throws(()=>installFiles(root,'1.1.0',target,payload,(dir,name,bytes)=>{
    if(name==='lib/memory.js')throw new Error('simulated')
    writeFileSync(join(dir,name),bytes)
  }),/已撤销/)
  for(const [name,bytes] of original)assert.deepEqual(readFileSync(join(root,name)),bytes)
})
test('升级：拒绝并发请求，不允许降级',async t=>{
  const {root,payload}=fixture(t)
  let done
  const api=createUpdater(root,{check:()=>new Promise(resolve=>{done=resolve})})
  const pending=api.action('check')
  await assert.rejects(api.action('check'),/正在运行/)
  done({...target,version:'1.0.0'});assert.equal((await pending).available,false)
  assert.throws(()=>installFiles(root,'1.1.0',{version:'1.1.0'},new Map([['release-manifest.json',readFileSync(join(root,'release-manifest.json'))]])),/更高版本/)
})
test('发布：清单与当前程序和构建产物一致',()=>{
  const root=join(import.meta.dirname,'..')
  const meta=JSON.parse(readFileSync(join(root,'release-manifest.json')))
  assert.equal(meta.version,JSON.parse(readFileSync(join(root,'package.json'))).version)
  for (const [name,sum] of Object.entries(meta.files)) {
    assert.ok(managed(name)&&existsSync(join(root,name)),name)
    assert.equal(hash(readFileSync(join(root,name))),sum,name)
  }
})
