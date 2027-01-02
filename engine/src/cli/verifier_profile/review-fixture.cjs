const { closeSync, constants, fstatSync, openSync, readSync } = require('node:fs')

// Read only bounded regular files under fixed names in the disposable review container.
// Never hand a candidate path to Playwright or consume credentials from the host.
function fixture(path, limit) {
  let fd
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stat = fstatSync(fd)
    if (!stat.isFile() || !stat.size || stat.size > limit) throw Error('Invalid offline review fixture.')
    const data = Buffer.alloc(stat.size)
    if (readSync(fd,data) !== data.length) throw Error('Incomplete offline review fixture.')
    return data
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

async function signedDecision(app, step, number, plan, root = '/work') {
  const label = plan[number]
  if (label === undefined) return
  if (typeof label !== 'string' || !label.trim() || label.length > 120)
    throw Error('Invalid signed decision field for “'+step.action+'”.')
  const field = app.getByLabel(label,{exact:true}).and(app.locator('input[type=file]')).filter({visible:true})
  await field.waitFor({state:'visible',timeout:4000})
  const deadline = Date.now()+5000
  do {
    const buffer = fixture(root+'/review-'+number+'.sig',64)
    if (buffer) {
      if (buffer.length !== 64) throw Error('Expected a 64-byte test signature for “'+step.action+'”.')
      await field.setInputFiles({name:'review.sig',mimeType:'application/octet-stream',buffer})
      return
    }
    await require('node:timers/promises').setTimeout(100)
  } while (Date.now()<deadline)
  throw Error('Missing offline reviewer signature for “'+step.action+'”.')
}

module.exports = { fixture, signedDecision }
