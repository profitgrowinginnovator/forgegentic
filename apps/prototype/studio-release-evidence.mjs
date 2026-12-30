import {createHash} from 'node:crypto'
import {readFile,mkdir,mkdtemp,rm,writeFile,lstat,link,unlink} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'

const pins={
  forgegentic:'e968de58061fd260c7abcac3224b9c63fbf3bd3699091f6ea0404911696bd6e6',
  regentic:'b862885f410576e3a5d8ed97bb4d56dd27f8c091f5119eb87bf8dc26b12a53c3'
}
export const fgSubject='4cbd695fb5afe91b906b0ef11b6c94b54bba2a0ab76b1be9a8c802f1357b1a36'
const review='cdf6a7e16f0d1937db04e61d74f147aa9c5cb466d119bf346b68bb8034ae92b2'

export async function releaseFiles(project,url=new URL('./'+project+'.evidence',import.meta.url)) {
  const bytes=await readFile(url)
  if (createHash('sha256').update(bytes).digest('hex')!==pins[project]) throw Error('Release evidence digest mismatch')
  return JSON.parse(bytes)
}

export async function restoreFG(root,importFG) {
  const files=await releaseFiles('forgegentic')
  const temp=await mkdtemp(join(tmpdir(),'fg-acceptance-'))
  try {
    for (const [name,data] of Object.entries(files)) {
      if (!/^fg\/[a-z0-9.-]+$/.test(name) || name.includes('..')) throw Error('Invalid FG evidence name')
      await writeFile(join(temp,name.slice(3)),Buffer.from(data,'base64'),{flag:'wx',mode:0o600})
    }
    if (await importFG(root,temp,review)!==fgSubject) throw Error('Unexpected FG acceptance')
  } finally {await rm(temp,{recursive:true,force:true})}
}

export async function restoreRegentic(root,repository) {
  if (!/^(https:\/\/github\.com\/)?profitgrowinginnovator\/regentic(\.git)?$/i.test(repository??'')) return
  const base=join(root,'acceptance')
  const marker=join(base,'regentic-'+pins.regentic)
  const exists=path=>lstat(path).catch(error=>{if(error.code!=='ENOENT') throw error})
  if (await exists(marker)) return
  const files=await releaseFiles('regentic')
  for (const [name,data] of Object.entries(files)) {
    if (!/^(merges|subjects)\/[a-f0-9]{64}\/[a-zA-Z0-9._/-]+$/.test(name) || name.includes('..'))
      throw Error('Invalid project evidence name')
    const path=join(base,name)
    // Preserve local observations, newer submissions and decisions.
    if (await exists(path)) continue
    await mkdir(dirname(path),{recursive:true,mode:0o700})
    const temp=path+'.'+crypto.randomUUID()
    await writeFile(temp,Buffer.from(data,'base64'),{flag:'wx',mode:0o600})
    try {await link(temp,path)}
    catch(error) {if(error.code!=='EEXIST') throw error}
    finally {await unlink(temp)}
  }
  await writeFile(marker,'complete',{mode:0o600})
}
