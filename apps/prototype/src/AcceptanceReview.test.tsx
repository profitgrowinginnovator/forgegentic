// @vitest-environment jsdom
import { fireEvent,render,screen,cleanup } from '@testing-library/react'
import { afterEach,expect,test,vi } from 'vitest'
import AcceptanceReview from './AcceptanceReview'
afterEach(cleanup)

test('approval is unavailable until reviewed and requires an explicit choice and walkthrough',()=>{
  const mutate=vi.fn()
  const props={ideaId:'r1',busy:false,mutate}
  const result={message:'Pending',id:'subject'}
  const view=render(<AcceptanceReview {...props} result={result}/>)
  expect(screen.queryByText('Record owner decision')).toBeNull()
  view.rerender(<AcceptanceReview {...props} result={{...result,independent:'APPROVED'}}/>)
  fireEvent.click(screen.getByText('Record owner decision'))
  expect(mutate).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Owner decision'),{target:{value:'APPROVED'}})
  fireEvent.change(screen.getByLabelText('Walkthrough result'),{target:{value:'Verified'}})
  fireEvent.click(screen.getByText('Record owner decision'))
  expect(mutate).toHaveBeenCalledWith({action:'acceptance-owner',ideaId:'r1',status:'APPROVED',subject:'subject',rationale:'Verified'})
})

test('repair submits only the exact observation and never grants owner acceptance',()=>{
  const mutate=vi.fn()
  render(<AcceptanceReview result={{message:'Failed R1-A04',repair:'frozen'}} ideaId="r1" busy={false} mutate={mutate}/>)
  expect(screen.queryByText('Record owner decision')).toBeNull()
  fireEvent.click(screen.getByText('Build repair for failed checks'))
  expect(mutate).toHaveBeenCalledExactlyOnceWith({action:'acceptance-repair',ideaId:'r1',observation:'frozen'})
})
