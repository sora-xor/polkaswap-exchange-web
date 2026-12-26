import { afterEach } from 'vitest'

/** Tests in the same Happy DOM window must not share browser storage. */
afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})
