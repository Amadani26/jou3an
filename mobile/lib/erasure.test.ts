import { describe, expect, it } from 'vitest'
import { clearFailureMessage, deleteFailureMessage } from './erasure'

const http = (status: number) => ({ response: { status } })

describe('when deleting fails', () => {
  it('never claims an outcome it does not know', () => {
    for (const err of [new Error('Network Error'), { code: 'ECONNABORTED' }, http(502), http(504)]) {
      expect(deleteFailureMessage(err)).toMatch(/couldn't confirm/)
      expect(clearFailureMessage(err)).toMatch(/couldn't confirm/)
    }
  })

  it('says it was not deleted only when the server said so', () => {
    for (const err of [http(500), http(400), http(404)]) {
      expect(deleteFailureMessage(err)).toMatch(/wasn't deleted/)
      expect(clearFailureMessage(err)).toMatch(/wasn't cleared/)
    }
  })

  it('asks for a fresh sign-in when the login has expired', () => {
    expect(deleteFailureMessage(http(401))).toMatch(/sign in again/)
  })
})
