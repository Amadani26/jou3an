import { describe, expect, it } from 'vitest'
import type { Request } from 'express'
import { clientKey } from './clientIp'

const req = (headers: Record<string, string>, ip?: string) =>
  ({ headers, ip }) as unknown as Request

describe('clientKey', () => {
  it('uses X-Real-IP, not the Railway edge address in req.ip', () => {
    expect(clientKey(req({ 'x-real-ip': '94.200.1.2' }, '79.127.228.17'))).toBe('94.200.1.2')
  })

  it('ignores X-Forwarded-For entirely', () => {
    const headers = { 'x-real-ip': '94.200.1.2', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }
    expect(clientKey(req(headers, '2.2.2.2'))).toBe('94.200.1.2')
  })

  it('falls back to req.ip when the header is missing or not an IP', () => {
    expect(clientKey(req({}, '10.0.0.9'))).toBe('10.0.0.9')
    expect(clientKey(req({ 'x-real-ip': 'nonsense' }, '10.0.0.9'))).toBe('10.0.0.9')
    expect(clientKey(req({}))).toBe('unknown')
  })

  it('treats one IPv6 /64 as one caller and different /64s as different', () => {
    const key = (ip: string) => clientKey(req({ 'x-real-ip': ip }))
    expect(key('2001:8f8:1:2::1')).toBe(key('2001:8f8:1:2:aaaa:bbbb:cccc:dddd'))
    expect(key('2001:8f8:1:2::1')).not.toBe(key('2001:8f8:1:3::1'))
    expect(key('2001:8f8::1')).toBe('2001:8f8:0:0::/64')
    expect(key('::1')).toBe('0:0:0:0::/64')
  })

  it('reads an IPv4-mapped IPv6 address as the IPv4 it is', () => {
    expect(clientKey(req({ 'x-real-ip': '::ffff:94.200.1.2' }))).toBe('94.200.1.2')
  })
})
