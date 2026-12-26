import { expect, it } from 'vitest'

it.each(['first', 'second'])('provides independent browser storage to the %s case', (value) => {
  const key = 'ui-storage-check'
  expect(localStorage).toBe(window.localStorage)
  expect(sessionStorage).toBe(window.sessionStorage)
  expect(localStorage).toBeInstanceOf(Storage)
  expect(sessionStorage).toBeInstanceOf(Storage)
  expect(localStorage.getItem(key)).toBeNull()
  expect(sessionStorage.getItem(key)).toBeNull()

  localStorage.setItem(key, value)
  sessionStorage.setItem(key, 'tab')
  expect(localStorage.getItem(key)).toBe(value)
  expect(sessionStorage.getItem(key)).toBe('tab')
})
