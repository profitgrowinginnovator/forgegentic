// Local operator policy, never supplied by the incoming report, pins every authority.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify, isDeepStrictEqual } from 'node:util'
import { join, sep } from 'node:path'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { fileStudioStore } from './product-store.mjs'

const exec = promisify(execFile)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const hex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const requirePin = (ok,message) => { if (!ok) throw Error(message) }

async function input(path, trusted = false) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    requirePin(stat.isFile() && stat.size <= 1048576, 'Expected a regular repair input up to 1 MiB.')
    if (trusted) requirePin(stat.nlink === 1 && stat.uid === process.getuid() && !(stat.mode & 0o077),
      'Use private operator-owned repair inputs with mode 0600.')
    return await handle.readFile()
  } finally { await handle.close() }
}

function bytes(array,length) {
  requirePin(Array.isArray(array) && array.length === length &&
    array.every(n=>Number.isInteger(n) && n >= 0 && n <= 255),'Invalid Ed25519 data.')
  return Buffer.from(array)
}

function authenticate(envelope,key,message) {
  const raw = bytes(envelope.publicKey,32)
  requirePin(raw.toString('hex') === key && verify(null,Buffer.from(message),
    createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:raw.toString('base64url')}}),
    bytes(envelope.signature,64)), 'Untrusted or invalid repair signature.')
}

function unpack(envelope,key) {
  const payload = envelope.payload
  requirePin(envelope.algorithm === 'Ed25519' && typeof payload === 'string' &&
    sha(payload) === envelope.sha256, 'Signed payload digest mismatch.')
  authenticate(envelope,key,payload)
  const data = JSON.parse(payload)
  requirePin(JSON.stringify(data) === payload,'Expected canonical Regentic JSON.')
  return data
}

function validate(report,policy,now) {
  const {issuer,reviewer,owner,workspace,checker,scope,workflow} = policy
  requirePin([issuer,reviewer,owner,checker,scope].every(hex) && issuer !== reviewer &&
    policy.schema === 'forgegentic.repair.trust.v1' && typeof workspace === 'string' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(workspace) && report.workspace === workspace &&
    report.phase === 'approved','Invalid repair authority or unapproved workspace.')
  const request = unpack(report.request,issuer)
  const proposal = unpack(report.proposal,issuer)
  const finding = unpack(report.original,issuer)
  const id = report.proposal.sha256
  requirePin(request.schema === 'regentic.repair.request.v1' && request.workspace === workspace &&
    request.owner === owner && request.idempotencyKey === id &&
    isDeepStrictEqual(request.proposal,report.proposal) &&
    isDeepStrictEqual(request.recommendation,report.recommendation) &&
    report.recommendation.proposal === id, 'Repair approval does not match the proposal.')
  authenticate(report.recommendation,reviewer,'regentic.recommend.v1\n'+report.proposal.payload)
  requirePin(proposal.schema === 'regentic.repair.v1' && proposal.version === 1 &&
    proposal.workspace === workspace && proposal.creator === owner &&
    proposal.policy === 'FORGEGENTIC-REPO-PILOT · 1.0' && proposal.budgetGBP === 0 &&
    proposal.checker === checker && proposal.scope === scope &&
    proposal.finding === report.original.sha256 && isDeepStrictEqual(proposal.target,finding) &&
    proposal.correction === 'Set default contents access to read' &&
    proposal.outcome === 'Read-only defaults with reviewed job exceptions' &&
    isDeepStrictEqual(proposal.tests,['FG-RO-WORKFLOW','FG-PROTECTED-RELEASE','FG-COMMIT-TEST','FG-DEPENDENCY-INVENTORY']) &&
    finding.control === 'FG-RO-WORKFLOW' && finding.write === true &&
    typeof workflow === 'string' && /^\.github\/workflows\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,195}\.yml$/.test(workflow) &&
    finding.path === workflow && isDeepStrictEqual(proposal.allowedPaths,[workflow]),
    'Unsupported proposal or changed repair scope.')
  const times = [finding.collected,proposal.created,report.recommendation.at,request.approved,now]
  requirePin(times.every((t,i)=>Number.isSafeInteger(t) && t>0 && (!i || t>=times[i-1])) &&
    proposal.expires === finding.collected+86400 && request.expires === proposal.expires &&
    now < request.expires && Number.isSafeInteger(policy.validUntil) && now < policy.validUntil,
    'Stale or expired repair authority. Collect fresh evidence.')
  return {finding, id, expires: Math.min(request.expires,policy.validUntil)}
}

async function checkTarget(repository,finding) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('GIT_')))
  const git = async (...args) => (await exec('git',['--no-replace-objects','-C',repository,...args],
    {timeout:10000,maxBuffer:4194304,encoding:'buffer',env})).stdout
  const rev = async ref => (await git('rev-parse','--verify',ref)).toString().trim()
  requirePin((await git('rev-parse','--show-toplevel')).toString().trim() === repository &&
    await rev('HEAD^{commit}') === finding.commit && await rev('HEAD^{tree}') === finding.tree &&
    /^100(644|755) blob /.test((await git('ls-tree',finding.commit,'--',finding.path)).toString()) &&
    sha(await git('cat-file','blob',finding.commit+':'+finding.path)) === finding.evidence,
    'Target repository revision or workflow evidence changed.')
}

export async function repairIntake(root,repository,file) {
  requirePin(process.getuid && repository && file,'Use acceptance --workspace CHECKOUT repair-intake REPORT on a local Unix workspace.')
  const repo = await realpath(repository)
  requirePin(!(await realpath(root)).startsWith(repo+sep) && await realpath(root) !== repo,
    'Keep operator state outside the checkout.')
  const report = JSON.parse(await input(file))
  const clock = () => Math.floor(Date.now()/1000)
  return fileStudioStore(root,true).change(async state=>{
    const trust = await input(join(root,'repair-trust.json'),true)
    const policy = JSON.parse(trust)
    requirePin(typeof policy.productId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(policy.productId),'Invalid target product.')
    const product = state.products.filter(p=>p.id === policy.productId)
    requirePin(product.length === 1 && !product[0].archivedAt &&
      product[0].repository === repo && policy.repository === repo,'Inactive or mismatched repair target.')
    const {finding,id,expires} = validate(report,policy,clock())
    await checkTarget(repo,finding)
    const key = createPrivateKey(await input(join(root,'repair-receipt.pem'),true))
    const publicKey = createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32)
    requirePin(key.asymmetricKeyType === 'ed25519' && policy.receiptKey === publicKey.toString('hex') &&
      ![policy.issuer,policy.reviewer].includes(policy.receiptKey),'Untrusted receipt key.')
    const mission = sha('forgegentic.repair.v1\n'+id)
    const idea = 'repair-'+mission
    const link = {mission,idea,proposal:id,request:report.request.sha256,workspace:policy.workspace,
      productId:policy.productId,repository:repo,baseline:finding.commit,tree:finding.tree,
      path:finding.path,evidence:finding.evidence,trust:sha(trust),expires}
    const payload = JSON.stringify({schema:'forgegentic.repair.receipt.v1',phase:'planning',...link})
    const receipt = {payload,algorithm:'Ed25519',publicKey:[...publicKey],sha256:sha(payload),
      signature:[...sign(null,Buffer.from(payload),key)]}
    validate(report,policy,clock())
    requirePin(sha(await input(join(root,'repair-trust.json'),true)) === link.trust,'Repair authority changed.')
    const existing = state.ideas.filter(item=>item.id === idea)
    const ledger = state.repairMissions ??= {}
    if (ledger[mission] || existing.length) {
      requirePin(existing.length === 1 && existing[0].lifecycle !== 'stopped' &&
        isDeepStrictEqual(existing[0].repair,link) && existing[0].productId === policy.productId &&
        isDeepStrictEqual(ledger[mission]?.receipt,receipt),'Conflicting or retired repair mission.')
      return ledger[mission].receipt
    }
    ledger[mission] = {receipt}
    state.ideas.push({id:idea,productId:policy.productId,priority:'Normal',createdAt:new Date().toISOString(),
      title:'Restore read-only workflow permissions in '+finding.path,
      description:'Regentic proposal '+id+' · Forgegentic mission '+mission+' · Revision '+finding.commit+
        '. Set default contents access to read. Preserve reviewed job exceptions. Verify workflow permissions, protected releases, commit checks and dependency inventory.',
      repair:link})
    requirePin(Buffer.byteLength(JSON.stringify(state)) <= 1048576, "Studio state exceeds the local mission size limit.")
    return receipt
  })
}
