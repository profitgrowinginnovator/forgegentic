// @vitest-environment jsdom
import { act } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App'
import { evaluate } from './evaluate'
import type { EvaluationRequest, EvaluationResponse } from './evaluate'

afterEach(cleanup)

it('keeps the last snapshot, disables mutations in flight and distinguishes transport failures', async () => {
  const adapter = vi.fn(evaluate)
  render(<App adapter={adapter} />)
  const approve = await screen.findByRole<HTMLButtonElement>('button', { name: 'Approve gate' })
  const reset = screen.getByRole<HTMLButtonElement>('button', { name: 'Reset' })
  await waitFor(() => expect(approve.disabled).toBe(false))

  let finish!: (result: EvaluationResponse) => void
  adapter.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  fireEvent.click(approve)
  expect(approve.disabled).toBe(true)
  expect(reset.disabled).toBe(true)
  expect(screen.queryByRole('alert')).toBeNull()
  await act(async () => finish({ version: 1, error: { code: 'INVALID_DECISION' } }))
  expect(screen.getByRole('alert').textContent).toContain('INVALID_DECISION')
  expect(approve.disabled).toBe(false)

  adapter.mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(approve)
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Transport failure'))
  expect(screen.getByRole('button', { name: 'Reject gate' })).toBeTruthy()
  fireEvent.click(approve)
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve gate' })).toBeNull())
  expect(screen.queryByRole('alert')).toBeNull()
})

it('accumulates decisions for sequential gates after applying a workflow', async () => {
  const adapter = vi.fn((request: EvaluationRequest) => evaluate(request))
  render(<App adapter={adapter} />)
  await screen.findByRole('button', { name: 'Approve gate' })
  fireEvent.click(screen.getByRole('button', { name: 'Workflow JSON' }))
  const editor = screen.getByRole('textbox', { name: 'Workflow JSON' })
  fireEvent.change(editor, { target: { value: '{"steps":[],"steps":[]}' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply workflow' }))
  expect(screen.getByRole('alert').textContent).toContain('INVALID_REQUEST')
  expect(adapter).toHaveBeenCalledTimes(1)
  fireEvent.change(editor, { target: { value: JSON.stringify({ steps: [
    { id: 'first', kind: 'approval', dependsOn: [] },
    { id: 'second', kind: 'approval', dependsOn: ['first'] },
  ] }) } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply workflow' }))
  const first = await screen.findByRole('button', { name: 'Approve first' })
  expect(screen.queryByRole('button', { name: 'Reject second' })).toBeNull()
  fireEvent.click(first)
  fireEvent.click(await screen.findByRole('button', { name: 'Reject second' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve second' })).toBeNull())
  expect(adapter.mock.lastCall?.[0].decisions).toEqual({ first: 'approve', second: 'reject' })
})

it('shows the candidate and evidence, captures rejection feedback without requiring the reviewer to resubmit', async () => {
  render(<App reviewMode />)
  await screen.findByText('Inspect candidate workflow')
  expect(screen.getByText('See prerequisite evidence')).toBeTruthy()
  expect(screen.getByText(/"id": "prepare"/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Request changes' }))
  const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Send change request' })
  expect(send.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('What needs to change?'), { target: { value: 'Add a smoke check before review.' } })
  fireEvent.click(send)
  await screen.findByRole('region', { name: 'Changes requested for gate' })
  expect(screen.getByText('Add a smoke check before review.')).toBeTruthy()
  expect(screen.getByText('Waiting for a revised candidate.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Approve candidate' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Send revised candidate' })).toBeNull()
})
