// Discovery supplies data, never HTML, code, URLs or executable handlers.
export function checkScreens(screens) {
  const text = (s, max) => typeof s === 'string' && s.length <= max && s.trim().length > 0
  const exact = (object, keys) => !!object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).every(k => keys.includes(k))
  if (!Array.isArray(screens) || screens.length < 2 || screens.length > 8 || !screens.every(screen =>
    exact(screen, ['title', 'detail', 'fields', 'actions']) && text(screen.title, 100) && text(screen.detail, 400) &&
    (screen.fields === undefined || (Array.isArray(screen.fields) && screen.fields.length <= 5 &&
      screen.fields.every(label => text(label, 60)))) &&
    Array.isArray(screen.actions) && screen.actions.length <= 4 && screen.actions.every(action =>
      exact(action, ['label', 'next']) && text(action.label, 60) && Number.isInteger(action.next) &&
      action.next >= 0 && action.next < screens.length))) throw Error('Invalid prototype screens.')
  const reachable = new Set([0])
  for (const index of reachable) for (const action of screens[index].actions) reachable.add(action.next)
  if (reachable.size !== screens.length) throw Error('Unreachable prototype screen.')
  return screens
}

export const maxItems = 48
export const discoveryBytes = 64 * 1024

// A requested walkthrough must not silently become a requirements report.
export function wantsPreview(idea) {
  return [idea.title, idea.description, idea.additionalInstructions, idea.reason, ...(idea.answers ?? [])]
    .some(text => {
      if (typeof text !== 'string') return false
      // Remove only the declined mention. Another request may follow in the same answer.
      const remaining = text
        .replace(/\b(?:no|without|skip|(?:do not|don['’]t|never)\s+(?:need|want|create|build|generate|make|show|request|require|produce|design))\s+(?:(?:an?|another|the|new|additional|further|connected|interactive|visual)\s+)*(?:prototype|mock[- ]?up|preview)\b/gi, '')
        .replace(/\b(?:prototype|mock[- ]?up|preview)\s+(?:(?:is|will be)\s+not|isn['’]t|not)\s+(?:required|needed|necessary)\b/gi, '')
      // In a defect report the prototype can itself be the broken component.
      if (idea.workType === 'bug-fix') {
        const preview = /\b(?:prototype|mock[- ]?up|preview)\b/i
        return remaining.split(/[.!?;\n]/).some(part => preview.test(part) && (
          /\b(?:show|see|want|need|require|create|generate|provide|make|build|review|test|request|include|prepare)\s+(?:me\s+)?(?:(?:an?|the|another|new|working|connected|interactive|visual)\s+)*(?:prototype|mock[- ]?up|preview)\b/i.test(part) ||
          /\b(?:prototype|mock[- ]?up|preview)\s+(?:(?:is|will be)\s+)?(?:required|requested|needed|first|before|please|mandatory)\b/i.test(part) ||
          /^\s*(?:interactive |visual )?(?:prototype|mock[- ]?up|preview)\s*$/i.test(part)
        ))
      }
      return /\b(prototype|mock[- ]?up|(?:see|show|review|test|interactive|visual|want|need) (?:me )?(?:a |the )?preview)\b/i.test(remaining)
    })
}

export function requirePreview(idea) {
  if (!wantsPreview(idea)) return
  const draft = idea.prototype
  if (draft?.design || draft?.artifact?.html) return
  if (!draft?.screens) throw Error('An interactive prototype was requested. Repeat discovery to generate it before approving this build.')
  checkScreens(draft.screens)
}
