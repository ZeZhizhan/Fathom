import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { managed } from '../lib/update.js'

const root=join(import.meta.dirname,'..')
const {name,version}=JSON.parse(readFileSync(join(root,'package.json')))
const files={}
for(const dir of ['', 'lib','vendor/mood','panel','panel/vendor','panel/src','scripts']) {
  for(const entry of readdirSync(join(root,dir),{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)) {
    const rel=(dir ? dir+'/' : '')+entry.name
    if (!entry.isFile() || !managed(rel)) continue
    const text=readFileSync(join(root,rel),'utf8').replaceAll('\r\n','\n')
    files[rel]=createHash('sha256').update(text).digest('hex')
  }
}
writeFileSync(join(root,'release-manifest.json'),JSON.stringify({name,version,files},null,2)+'\n')
console.log('✓ 发布清单',version,Object.keys(files).length,'个程序文件')
