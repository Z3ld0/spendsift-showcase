import { describe, expect, it } from 'vitest'
import type { Rule } from '../../src/contracts'
import {
  BackupError,
  decryptBackup,
  encryptBackup,
  type BackupData,
} from '../../src/backup/vault'
import type { FollowUp } from '../../src/followup/ledger'

const password = 'correct horse battery staple'
const rule = {
  match: '',
  merchant: 'Alias tienda',
  category: 'subscription',
  patternHash: 'a'.repeat(64),
  patternLength: 8,
} as Rule

function followup(overrides: Partial<FollowUp> = {}): FollowUp {
  return {
    key: 'b'.repeat(64),
    action: 'change',
    date: '2026-09-30',
    estimated: false,
    potential: 125000n,
    reported: 30000n,
    period: 'month',
    currency: 'MXN',
    outcome: 'reduced',
    ...overrides,
  }
}

function data(): BackupData {
  return { rules: [rule], followups: [followup()] }
}

async function expectBackupError(promise: Promise<unknown>, code?: BackupError['code']): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(BackupError)
  if (code) await expect(promise).rejects.toMatchObject({ code })
}

describe('offline encrypted backup vault', () => {
  it('round-trips rules and follow-ups while keeping the raw pattern out of the backup', async () => {
    const source = data()
    const raw = await encryptBackup(source, password)
    const restored = await decryptBackup(raw, password)

    expect(restored.rules).toEqual([rule])
    expect(restored.rules?.[0].match).toBe('')
    expect(restored.followups).toEqual([followup()])
    expect(raw).not.toContain('Alias tienda')
    expect(raw).not.toContain('2026-09-30')
    expect(raw).not.toContain('125000')
    expect(raw).not.toContain(password)
    expect(raw).not.toContain('merchant-original-pattern')
  })

  it('uses fresh random salt and IV with the fixed versioned parameters', async () => {
    const first = JSON.parse(await encryptBackup(data(), password)) as Record<string, unknown>
    const second = JSON.parse(await encryptBackup(data(), password)) as Record<string, unknown>
    const firstKdf = first.kdf as Record<string, unknown>
    const secondKdf = second.kdf as Record<string, unknown>
    const firstCipher = first.cipher as Record<string, unknown>
    const secondCipher = second.cipher as Record<string, unknown>

    expect(first.app).toBe('SpendSift')
    expect(first.version).toBe(1)
    expect(firstKdf).toMatchObject({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000 })
    expect(firstCipher).toMatchObject({ name: 'AES-GCM', length: 256, tagLength: 128 })
    expect(firstKdf.salt).not.toBe(secondKdf.salt)
    expect(firstCipher.iv).not.toBe(secondCipher.iv)
    expect(first.ciphertext).not.toBe(second.ciphertext)
  })

  it('rejects a changed password and accepts a freshly encrypted backup with the new password', async () => {
    const original = await encryptBackup(data(), password)
    await expectBackupError(decryptBackup(original, 'new password'), 'password')

    const replaced = await encryptBackup(data(), 'new password')
    expect(await decryptBackup(replaced, 'new password')).toEqual(data())
  })

  it('rejects corrupted ciphertext and authenticates the salt in the header', async () => {
    const envelope = JSON.parse(await encryptBackup(data(), password)) as {
      kdf: { salt: string }
      ciphertext: string
    }
    const corruptedCipher = { ...envelope, ciphertext: `${envelope.ciphertext.slice(0, 8)}${envelope.ciphertext[8] === 'A' ? 'B' : 'A'}${envelope.ciphertext.slice(9)}` }
    const corruptedHeader = { ...envelope, kdf: { ...envelope.kdf, salt: `${envelope.kdf.salt[0] === 'A' ? 'B' : 'A'}${envelope.kdf.salt.slice(1)}` } }

    await expectBackupError(decryptBackup(JSON.stringify(corruptedCipher), password), 'password')
    await expectBackupError(decryptBackup(JSON.stringify(corruptedHeader), password), 'password')
  })

  it('reports app and version mismatches before attempting decryption', async () => {
    const original = JSON.parse(await encryptBackup(data(), password)) as Record<string, unknown>
    await expectBackupError(decryptBackup(JSON.stringify({ ...original, app: 'OtherApp' }), password), 'app')
    await expectBackupError(decryptBackup(JSON.stringify({ ...original, version: 2 }), password), 'version')
  })

  it('rejects extra fields and invalid rule shapes before encryption', async () => {
    await expectBackupError(encryptBackup({ rules: [{ ...rule, originalPattern: 'private' }] as unknown as Rule[] }, password), 'invalid')
    await expectBackupError(encryptBackup({ rules: [{ ...rule, match: 'merchant-original-pattern' }] as Rule[] }, password), 'invalid')
    await expectBackupError(encryptBackup({ rules: [{ ...rule, patternLength: 0 }] as Rule[] }, password), 'invalid')
    await expectBackupError(encryptBackup({ rules: [{ ...rule, patternHash: 'ABC'.repeat(21) }] as Rule[] }, password), 'invalid')
    await expectBackupError(encryptBackup({ rules: [{ ...rule, unexpected: true }] as unknown as Rule[] }, password), 'invalid')
    await expectBackupError(encryptBackup({ rules: [] }, password), 'invalid')
    await expectBackupError(encryptBackup({} as BackupData, password), 'invalid')
  })

  it('rejects invalid follow-up dates, currencies, duplicate keys, and extra content', async () => {
    await expectBackupError(encryptBackup({ followups: [followup({ date: '2026-02-30' })] }, password), 'invalid')
    await expectBackupError(encryptBackup({ followups: [followup({ currency: 'ZZZ' })] }, password), 'invalid')
    await expectBackupError(encryptBackup({ followups: [followup(), followup()] }, password), 'invalid')
    await expectBackupError(encryptBackup({ followups: [Object.assign(followup(), { merchant: 'Private shop' })] }, password), 'invalid')
    await expectBackupError(encryptBackup({ followups: [followup({ key: 'demo' })] }, password), 'invalid')
    await expectBackupError(encryptBackup({ followups: [followup({ potential: -1n })] }, password), 'invalid')
    await expectBackupError(encryptBackup({ followups: [followup({ outcome: 'kept', reported: 1n })] }, password), 'invalid')
    await expectBackupError(encryptBackup({ followups: [] }, password), 'invalid')
  })

  it('rejects malformed containers, unsupported algorithm parameters, and extra container fields', async () => {
    const original = JSON.parse(await encryptBackup(data(), password)) as {
      kdf: { iterations: number }
    } & Record<string, unknown>

    await expectBackupError(decryptBackup('{', password), 'invalid')
    await expectBackupError(decryptBackup(JSON.stringify({ ...original, extra: true }), password), 'invalid')
    await expectBackupError(decryptBackup(JSON.stringify({ ...original, kdf: { ...original.kdf, iterations: 1 } }), password), 'invalid')
  })
})
