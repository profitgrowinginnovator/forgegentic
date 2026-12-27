// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import StudioUpdates from './StudioUpdates'

const info = { version:'1.0.0', running:'1.0.0', installed:'1.0.0', mode:'Cargo home' }
const offer = { ...info, latest:'1.1.0', next:'1.1.0', approval:'exact', available:true,
  source:'https://github.com/profitgrowinginnovator/forgegentic/releases/tag/v1.1.0' }
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

test('FG3-A/C shows actual version and source, cancel does not approve', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(info)).mockResolvedValueOnce(Response.json(offer))
  vi.stubGlobal('fetch',fetcher)
  render(<StudioUpdates />)
  await screen.findByText('v1.0.0')
  fireEvent.click(screen.getByRole('button',{ name:'Check for updates' }))
  await screen.findByText('Update available')
  expect(screen.getByRole('link').getAttribute('href')).toBe(offer.source)
  expect(screen.getByRole('button',{ name:'Update and restart' })).toBeTruthy()
  fireEvent.click(screen.getByText('Cancel'))
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(fetcher.mock.calls[1][1].headers['X-Studio-Update']).toBe('check')
})

test('FG3-E defer, recheck and require a new click before healthy reconnection', async () => {
  vi.useFakeTimers()
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(info))
    .mockResolvedValueOnce(Response.json({ ...offer, approval:undefined, jobs:['Mission · build'] }))
    .mockResolvedValueOnce(Response.json({ jobs:[] }))
    .mockResolvedValueOnce(Response.json({ ...offer, installed:'1.1.0', restartOnly:true }))
    .mockResolvedValueOnce(Response.json({busy:true}))
    .mockResolvedValueOnce(Response.json({ version:'1.1.0', running:'1.1.0', outcome:'implemented' }))
  vi.stubGlobal('fetch',fetcher)
  await act(async () => { render(<StudioUpdates />) })
  await act(async () => { fireEvent.click(screen.getByRole('button',{ name:'Check for updates' })) })
  expect(screen.getByText('Mission · build')).toBeTruthy()
  fireEvent.click(screen.getByText('Defer'))
  await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
  expect(fetcher).toHaveBeenCalledTimes(4)
  await act(async () => { fireEvent.click(screen.getByText('Restart to update')) })
  expect(fetcher.mock.calls[4][1].headers['X-Studio-Approval']).toBe('exact')
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  expect(screen.getByText(/Restart verified/)).toBeTruthy()
  expect(screen.getByText('v1.1.0')).toBeTruthy()
})

test('a staging failure retains the known release version and expires the offer', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(Response.json(info))
    .mockResolvedValueOnce(Response.json(offer))
    .mockResolvedValueOnce(Response.json({busy:true}))
    .mockResolvedValueOnce(Response.json({...info,outcome:'failed',error:'Installer mismatch'})))
  await act(async () => { render(<StudioUpdates />) })
  await act(async () => { fireEvent.click(screen.getByRole('button',{name:'Check for updates'})) })
  await act(async () => { fireEvent.click(screen.getByText('Update and restart')) })
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  expect(screen.getByText('Installer mismatch')).toBeTruthy()
  expect(screen.getByText('1.1.0')).toBeTruthy()
  expect(screen.queryByText('Update and restart')).toBeNull()
})
