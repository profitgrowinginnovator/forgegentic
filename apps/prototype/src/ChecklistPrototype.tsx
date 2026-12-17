import { useState, type FormEvent } from 'react'
import { Check, ListChecks, Plus, Power } from 'lucide-react'

type Item = { id: string; text: string; done: boolean }

export default function ChecklistPrototype({ digest }: { digest: string }) {
  const storageKey = `forgegentic.prototype.checklist.${digest}`
  const readItems = (): Item[] => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) ?? '[]') }
    catch { return [] }
  }
  const [items, setItems] = useState(readItems)
  const [text, setText] = useState('')
  const [open, setOpen] = useState(true)
  const completed = items.filter(item => item.done).length

  function save(next: Item[]) {
    sessionStorage.setItem(storageKey, JSON.stringify(next))
    setItems(next)
  }

  function add(event: FormEvent) {
    event.preventDefault()
    if (!text.trim()) return
    save([...items, { id: crypto.randomUUID(), text: text.trim(), done: false }])
    setText('')
  }

  return <section className="checklist-preview" aria-label="Interactive checklist preview">
    <div className="checklist-window">
      <div className="checklist-toolbar">
        <span><ListChecks size={17} /> Daylist</span>
        {open && <button type="button" className="checklist-quit" onClick={() => {
          setItems([])
          setText('')
          setOpen(false)
        }}><Power size={14} /> Quit preview</button>}
      </div>
      {open ? <div className="checklist-content">
        <div className="checklist-heading">
          <div><h2>Today’s checklist</h2><p>Give each task a place and check it off when it’s done.</p></div>
          <span role="status">{completed} of {items.length} complete</span>
        </div>
        <form className="checklist-add" onSubmit={add}>
          <label htmlFor="checklist-task">New task</label>
          <input id="checklist-task" maxLength={160} placeholder="What do you need to do?" value={text} onChange={event => setText(event.target.value)} />
          <button className="checklist-primary" disabled={!text.trim()}><Plus size={17} /> Add task</button>
        </form>
        {items.length ? <ul className="checklist-items">{items.map(item => <li key={item.id}>
          <button type="button" aria-pressed={item.done} onClick={() =>
            save(items.map(candidate => candidate.id === item.id ? { ...candidate, done: !candidate.done } : candidate))
          }><span className="checklist-mark">{item.done && <Check size={15} />}</span>{item.text}</button>
        </li>)}</ul> : <div className="checklist-empty"><ListChecks size={25} /><strong>No tasks yet</strong><p>Add a task to get started.</p></div>}
      </div> : <div className="checklist-empty">
        <strong>Daylist is closed</strong>
        <button className="checklist-primary" onClick={() => { setItems(readItems()); setOpen(true) }}>Reopen preview</button>
      </div>}
    </div>
    <p className="checklist-caption">This browser preview uses temporary data. The Tauri build will exercise the Rust backend and macOS bundle.</p>
  </section>
}
