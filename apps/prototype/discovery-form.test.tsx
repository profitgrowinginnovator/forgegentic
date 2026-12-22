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
  const click = () => fireEvent.click(view.getByText('Refine Discovery'))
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
})
