// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import PrototypeReview from './PrototypeReview'
import type { Prototype } from './studio-types'

afterEach(cleanup)
const draft: Prototype = {
  id:'idea', revision:1, digest:'frozen', title:'Version check, update and restart',
  brief:'Read the attached zip', steps:['Show the installed version in the header'], acceptance:['Restart'],
}
test('an approved legacy updater gets a simulation without changing its revision', () => {
  const approved = Object.freeze({...draft, decision:{status:'approved' as const}})
  render(<PrototypeReview draft={approved} url="/expand"/>)
  const app = within(screen.getByRole('region',{name:'Interactive prototype'}))
  fireEvent.click(app.getByText('Check for updates'))
  fireEvent.click(app.getByText('Update and restart'))
  expect(app.getByText('Studio is up to date')).toBeTruthy()
  fireEvent.click(app.getByText('Reset preview'))
  expect(app.getByText('Check for updates')).toBeTruthy()
  fireEvent.click(screen.getByText('Work report'))
  expect(screen.getByRole('heading',{name:'Implementation report'})).toBeTruthy()
  expect(approved.digest).toBe('frozen')
})
test('discovery supplies an arbitrary interactive form and result without executing markup', () => {
  const screens = [
    {title:'New order',detail:'Sample order',fields:['Customer'],actions:[{label:'Create order',next:1}]},
    {title:'Order created',detail:'<script>bad()</script>',actions:[]},
  ]
  render(<PrototypeReview draft={{...draft,screens}} url="/expand"/>)
  fireEvent.change(screen.getByLabelText('Customer'),{target:{value:'Alex'}})
  fireEvent.click(screen.getByText('Create order'))
  expect(screen.getByText('Customer · Alex')).toBeTruthy()
  expect(screen.getByText('<script>bad()</script>')).toBeTruthy()
  expect(document.querySelector('script')).toBeNull()
})
test('nonvisual work keeps the report', () => {
  render(<PrototypeReview draft={{...draft,title:'Backend only',brief:'API only'}} url="/expand"/>)
  expect(screen.queryByText('Test prototype')).toBeNull()
  expect(screen.getByRole('heading',{name:'Implementation report'})).toBeTruthy()
})

import BrowserReview from './BrowserReview'
test('browser comparison shows viewport-specific findings and screenshots', () => {
  const sample = {actions:['Try demo'],difference:4,reference:'/9j/',actual:'/9j/'}
  render(<BrowserReview evidence={{commit:'example',passed:false,findings:['390px: Content overflows.'],
    views:[{...sample,width:1440,result:'/9j/'},{...sample,width:390}]}}/>)
  expect(screen.getByText('390px: Content overflows.')).toBeTruthy()
  expect(screen.getAllByRole('img')).toHaveLength(2)
  fireEvent.click(screen.getByText('Desktop'))
  expect(screen.queryByText('390px: Content overflows.')).toBeNull()
  expect(screen.getByAltText('After walkthrough at 1440 pixels')).toBeTruthy()
})
