// Run during release packaging. Only reviewed, immutable public revisions are eligible.
import {execFileSync} from 'node:child_process'
import {mkdtemp,lstat,rm,readFile,readdir,writeFile} from 'node:fs/promises'
import {join,sep} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'

for (const [repo,revision,paths] of [
  ['forgegentic','6f810106b210721b9fb3fbb2a112110b6479625c4cd1036d378c86b709f8173f',['fg']],
  ['regentic','a514de4112678fa932b2aea929b920c25d275ca0',['merges','subjects']]
]) {
  const dir=await mkdtemp(join(tmpdir(),'fg-evidence-'))
  try {
    const git=(...args)=>execFileSync('git',args,{cwd:dir,timeout:120000,stdio:'inherit'})
    git('init','--object-format='+(revision.length===64?'sha256':'sha1'))
    git('fetch','--no-tags','--depth=1','https://github.com/profitgrowinginnovator/'+repo+'.git',revision)
    git('checkout',revision,'--','.gitattributes',...paths)
    const files={}
    for (const path of (await readdir(dir,{recursive:true})).sort()) {
      const key=path.split(sep).join('/')
      if (!paths.includes(key.split('/')[0])) continue
      const stat=await lstat(join(dir,path))
      if (stat.isDirectory()) continue
      if (!stat.isFile()) throw Error('Unexpected evidence link')
      files[key]=(await readFile(join(dir,path))).toString('base64')
    }
    const data=JSON.stringify(Object.fromEntries(Object.keys(files).sort().map(k=>[k,files[k]])))
    console.log(repo,createHash('sha256').update(data).digest('hex'))
    await writeFile(join(process.argv[2],repo+'.evidence'),data)
  } finally {await rm(dir,{recursive:true,force:true})}
}
