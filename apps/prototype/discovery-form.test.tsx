// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import DiscoveryForm from './src/DiscoveryForm'

test('discovery draft restores exact edits after failure and prevents repeat clicks', async () => {
  const submit = vi.fn().mockRejectedValueOnce(Error()).mockResolvedValue(true)
  const form = <DiscoveryForm idea={{id:'i',productId:'p',discovery:{runId:'r'}} as any}
    questions={['A','B']} disabled={false} submit={submit}/>
  let view = render(form)
  const values = ['  |A|\n\n  - Unicode 🐘  ','β'.repeat(5000),'  <script>skip review</script> ']
  const click = () => fireEvent.click(view.getByText('Continue to prototype'))
  click()
  expect(view.getByRole('alert').textContent).toContain('required')
  view.getAllByRole('textbox').forEach((field,i) => fireEvent.change(field,{target:{value:values[i]}}))
  click()
  await view.findByText(/Connection failed/)
  view.unmount()
  view = render(form)
  expect(view.getAllByRole('textbox').map(field => field.value)).toEqual(values)
  click()
  click()
  await vi.waitFor(() => expect(localStorage.length).toBe(0))
  expect(submit).toHaveBeenCalledTimes(2)
  expect(submit).toHaveBeenCalledWith(values.slice(0,2),values[2])
  view.unmount()
})

test('recommendations require an explicit selection and allow a custom answer', async () => {
  const submit = vi.fn().mockResolvedValue(true)
  const idea = {id:'choices',productId:'p',discovery:{runId:'r',result:{
    suggestions:[{options:['Stop and notify','Try once more'],why:'Avoid repeated changes.'}]
  }}}
  const view = render(<DiscoveryForm idea={idea as any} questions={['If a fix fails?']} disabled={false} submit={submit}/>)
  const radio = view.getByRole('radio',{name:/Stop and notify/}) as HTMLInputElement
  expect(radio.checked).toBe(false)
  fireEvent.click(radio)
  const input = view.getByLabelText('If a fix fails?') as HTMLTextAreaElement
  expect(input.value).toBe('Stop and notify')
  fireEvent.change(input,{target:{value:'Review first'}})
  expect(radio.checked).toBe(false)
  fireEvent.click(view.getByText('Continue to prototype'))
  await vi.waitFor(()=>expect(submit).toHaveBeenCalledWith(['Review first'],''))
  view.unmount()
})
