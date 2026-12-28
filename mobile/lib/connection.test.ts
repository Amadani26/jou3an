import { describe, expect, it } from 'vitest'
import { COULD_NOT_REACH, dailyFailureMessage, loginFailureMessage, statusOf } from './connection'

const answered = (status: number, error?: unknown) => ({ response: { status, data: { error } } })

describe('loginFailureMessage', () => {
  it('blames the password only when the server rejected it', () => {
    expect(loginFailureMessage(answered(401))).toMatch(/email and password/)
    expect(loginFailureMessage(new Error('Network Error'))).toBe(COULD_NOT_REACH)
    expect(loginFailureMessage({ code: 'ECONNABORTED' })).toBe(COULD_NOT_REACH)
    expect(loginFailureMessage(answered(500))).toMatch(/our side/)
  })

  it('passes on the wait-a-few-minutes message', () => {
    expect(loginFailureMessage(answered(429, 'Please wait.'))).toBe('Please wait.')
    expect(loginFailureMessage(answered(429))).toMatch(/our side/)
  })
})

it('dailyFailureMessage blames the connection only when there was no list to load', () => {
  expect(dailyFailureMessage(new Error('Network Error'))).toMatch(/connection/)
  expect(dailyFailureMessage(answered(500))).toMatch(/connection/)
  expect(dailyFailureMessage(answered(404))).toMatch(/isn't ready/)
  expect(dailyFailureMessage(null)).toMatch(/isn't ready/)
})

it('statusOf is null when no answer arrived', () => {
  expect(statusOf(answered(404))).toBe(404)
  expect(statusOf(new Error('timeout of 15000ms exceeded'))).toBeNull()
  expect(statusOf(null)).toBeNull()
})
