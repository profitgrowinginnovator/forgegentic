// The worker recommends product choices. Only the owner can submit answers.
export const audiences = {
  owner: 'Product owner. Ask only about visible behaviour, priorities, cost or material risk. Use everyday language.',
  technical: 'Technical product owner. Also explain significant architecture trade-offs in terms of their impact.',
  developer: 'Developer. Include consequential implementation choices and relevant technical constraints.',
  expert: 'Expert. Include unresolved technical configuration decisions when needed.'
}

export function decisionInstructions(level, operation) {
  return [
    audiences[level] ?? audiences.owner,
    operation === 'update' ? 'Update the existing discovery using the feedback. Return the full revised lists. Preserve all unaffected requirements, acceptance criteria, decisions and assumptions. Only ask about changes or genuinely unresolved decisions.' :
      operation === 'restart' ? 'Reassess the entire brief. Reuse confirmed decisions unless superseded by the new brief.' : '',
    'First inspect the repository, documentation, existing UI, configuration, supplied sources and prior answers. Resolve engineering details yourself using evidence or established safe defaults. Never invent evidence or permissions.',
    'For each possible question, check whether it is already answered, whether engineering can resolve it, whether a safe default exists, whether the choice materially changes outcomes, and whether this user owns it. Ask only if necessary. Return questions: [] when nothing needs a decision.',
    'Write concise plain-language questions. For each question supply a matching entry in suggestions, in order: {"options":["first option","second option"],"why":"reason and consequence of the recommended first option"}. Use 2–4 distinct options, each up to 160 characters, and reasons up to 300 characters. Never imply that an answer grants authorization.',
    'List unresolved engineering problems separately in blockers as short strings with the impact and a safe next step. Do not ask the owner for commit hashes, runner deadlines, SDK settings or internal policy records. Do not assume consent for costs, access, security exceptions or irreversible changes.',
  ].join('\n')
}

export function checkDecisions(result) {
  const text = (v,n) => typeof v === 'string' && v.trim() && v.length <= n
  if (result.suggestions !== undefined && (!Array.isArray(result.suggestions) ||
      result.suggestions.length !== result.questions.length || result.suggestions.some(item =>
        !item || Object.keys(item).sort().join() !== 'options,why' || !text(item.why,300) ||
        !Array.isArray(item.options) || item.options.length < 2 || item.options.length > 4 ||
        !item.options.every(v => text(v,160)) || new Set(item.options).size !== item.options.length))) {
    throw Error('Discovery suggestions must correspond to the questions and include distinct options and a reason.')
  }
  if (result.blockers !== undefined && (!Array.isArray(result.blockers) ||
      result.blockers.length > 48 || !result.blockers.every(v => text(v,500)))) {
    throw Error('Discovery blockers must be short descriptions of technical issues.')
  }
}

const technical = /\b(?:runner (?:deadlines?|timeouts?|profiles?)|qualified runners?|commit (?:sha|hash|tree)|pinned revision|sdk (?:version|configuration)|branch protection rules?|verifier profiles?|CI timeouts?)\b/i
const sensitive = /\b(?:consent|authori[sz]\w*|permissions?|approve|spending|costs?|budget|privacy|security|delete|access rights?)\b/i
const normalize = text => text.trim().toLowerCase().replace(/[?.!\s]+$/,'')
export function productDecisions(result, level, rounds) {
  const answered = new Set(rounds.flatMap(round => round.clarifications.map(item => normalize(item.question))))
  const questions = [], suggestions = [], blockers = [...(result.blockers ?? [])]
  for (const [i,question] of result.questions.entries()) {
    const key = normalize(question)
    if (answered.has(key)) continue
    answered.add(key)
    if (level === 'owner' && technical.test(question) && !sensitive.test(question)) {
      blockers.push('Engineering follow-up · ' + question)
      continue
    }
    questions.push(question)
    if (result.suggestions) suggestions.push(result.suggestions[i])
  }
  return {...result, questions, ...(result.suggestions && {suggestions}), ...(blockers.length && {blockers})}
}
