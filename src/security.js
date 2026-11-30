import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs'
import { digest, json } from './store.js'
import { idOk } from './engine.js'

export const providerIdOk = value => typeof value === 'string' && /^\d{1,25}$/.test(value)

export function privateJson(path, label) {
  if (!path) throw new Error(`Set ${label} to a private JSON file.`)
  const fd = openSync(path, 'r')
  try {
    const details = fstatSync(fd)
    if (!details.isFile() || (details.mode & 0o077)) throw new Error(`${label} must be a regular file with private permissions (0600 or 0400).`)
    return JSON.parse(readFileSync(fd, 'utf8'))
  } finally {
    closeSync(fd)
  }
}

export function liveSecurity(env, users) {
  const origin = new URL(env.APP_ORIGIN ?? 'invalid:')
  if (origin.protocol !== 'https:' || env.APP_ORIGIN !== origin.origin || origin.username || origin.password) {
    throw new Error('APP_ORIGIN must be the exact public HTTPS origin.')
  }
  const integrityKey = env.INTEGRITY_KEY
  if (!/^[a-f0-9]{64}$/.test(integrityKey ?? '')) throw new Error('Set INTEGRITY_KEY to 32 random bytes encoded as lowercase hex.')
  const rows = privateJson(env.META_ACCOUNT_BINDINGS_FILE, 'META_ACCOUNT_BINDINGS_FILE')
  const workspaces = new Set([...users.values()].map(user => user.workspace))
  const bindings = new Map()
  if (!Array.isArray(rows)) throw new Error('Meta account bindings must be a JSON array.')
  for (const row of rows) {
    if (!idOk(row?.workspace) || !workspaces.has(row.workspace) || !providerIdOk(row.phoneId) ||
        !providerIdOk(row.businessId) || bindings.has(row.phoneId)) {
      throw new Error('Meta bindings require a known workspace, a unique phone number ID, and a business account ID.')
    }
    bindings.set(row.phoneId, row)
  }
  return { origin: origin.origin, integrityKey: Buffer.from(integrityKey, 'hex'),
    allows(account) {
      const binding = bindings.get(account.phone_id)
      return binding?.workspace === account.workspace && binding.businessId === account.business_id
    } }
}

export function identityFingerprint(user, demo) {
  return digest(json([user.workspace, user.id, user.role, user.accounts ? [...user.accounts].sort() : null,
    demo ? 'demo' : user.hash, user.totp ?? null]))
}
