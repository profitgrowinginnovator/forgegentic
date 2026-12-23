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
