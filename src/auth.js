import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export const roles = ['owner', 'admin', 'operator', 'reviewer', 'auditor']
export const fixedCompare = (a, b) => {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`
}

export function verifyPassword(password, hash) {
  return fixedCompare(hashPassword(password, hash.split(':')[0]), hash)
}

export function totpStep(secret, code, timestamp = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let cursor = 0
  const bytes = []
  for (const char of secret.toUpperCase().replace(/=+$/, '')) {
    const value = alphabet.indexOf(char)
    if (value < 0) return null
    cursor = (cursor << 5) | value
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((cursor >> bits) & 255)
    }
  }
  const current = Math.floor(timestamp / 30000)
  for (const step of [current, current - 1, current + 1]) {
    const counter = Buffer.alloc(8)
    counter.writeBigUInt64BE(BigInt(step))
    const mac = createHmac('sha1', Buffer.from(bytes)).update(counter).digest()
    const token = (mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1000000
    if (fixedCompare(code, String(token).padStart(6, '0'))) return step
  }
  return null
}
