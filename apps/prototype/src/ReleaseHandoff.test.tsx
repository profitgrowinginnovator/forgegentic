// @vitest-environment jsdom
import {cleanup, render, screen} from '@testing-library/react'
import {afterEach, expect, test, vi} from 'vitest'
import ReleaseHandoff, {ApprovalNotice} from './ReleaseHandoff'

afterEach(cleanup)
test('review announces the separate GitHub gate and waiting links to the run', async () => {
  const runUrl = 'https://github.com/example/app/actions/runs/12'
  render(<ApprovalNotice plan={{mode:'patch',token:'key',reviewEnvironments:['release']}} />)
  expect(screen.getByText(/reviewer approval for release/)).toBeTruthy()
  render(<ReleaseHandoff pr="pr" ideaId="id" busy={false} onPlan={vi.fn()} request={async () => ({
    releaseHandoff:{status:'waiting-approval',prUrl:'pr',environments:['release'],runUrl}
  })} />)
  expect((await screen.findByText('Review deployment on GitHub')).getAttribute('href')).toBe(runUrl)
  expect(screen.getByText('Waiting for GitHub approval')).toBeTruthy()
})
