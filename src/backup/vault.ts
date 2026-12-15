import { isCurrency } from '../currencies'
import type { Category, Rule } from '../contracts'
import type { FollowUp } from '../followup/ledger'

export type BackupData = { rules?: Rule[], followups?: FollowUp[] }

type RuleFingerprint = { patternHash: string, patternLength: number }
type BackupRule = Rule & RuleFingerprint
type EncodedFollowUp = Omit<FollowUp, 'potential' | 'reported'> & {
  potential: string
  reported: string | null
}
type VaultHeader = {
  app: 'SpendSift'
  version: 1
  kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: string }
  cipher: { name: 'AES-GCM', length: 256, iv: string, tagLength: 128 }
}
type VaultEnvelope = VaultHeader & { ciphertext: string }

type BackupErrorCode = 'app' | 'version' | 'invalid' | 'password' | 'crypto'

export class BackupError extends Error {
  readonly code: BackupErrorCode

  constructor(code: BackupErrorCode, message: string) {
    super(message)
    this.name = 'BackupError'
    this.code = code
  }
}

const APP = 'SpendSift'
const VERSION = 1
const ITERATIONS = 600000
const SALT_BYTES = 16
const IV_BYTES = 12
const TAG_BITS = 128
const TAG_BYTES = TAG_BITS / 8
const RULE_CATEGORIES = new Set<Category>(['subscription', 'delivery', 'fee', 'small', 'other'])
const FOLLOWUP_ACTIONS = new Set<FollowUp['action']>(['review', 'change'])
const FOLLOWUP_PERIODS = new Set<FollowUp['period']>(['once', 'week', 'month', 'year'])
const FOLLOWUP_OUTCOMES = new Set<NonNullable<FollowUp['outcome']>>(['cancelled', 'reduced', 'kept'])
const HASH_PATTERN = /^[a-f0-9]{64}$/
const CANONICAL_INTEGER = /^(?:0|[1-9]\d*)$/
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const encoder = new TextEncoder()

const INVALID_MESSAGE = 'El respaldo no tiene un formato válido.'
const PASSWORD_MESSAGE = 'No se pudo autenticar el respaldo. Verifica la contraseña o el archivo.'

function fail(code: BackupErrorCode, message: string): never {
  throw new BackupError(code, message)
}

function ownKeysAre(value: unknown, allowed: readonly string[], required: readonly string[] = allowed): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  const keys = Reflect.ownKeys(value)
  if (keys.some((key) => typeof key !== 'string' || !allowed.includes(key))) return false
  return required.every((key) => Object.hasOwn(value, key))
}

function hasOnlyDataProperties(value: Record<string, unknown>): boolean {
  return Reflect.ownKeys(value).every((key) => {
    if (typeof key !== 'string') return false
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    return descriptor !== undefined && 'value' in descriptor && descriptor.enumerable
  })
}

function validIsoDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1 || month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31
  return day <= days
}

function arrayIsPlain(value: unknown): value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false
  const keys = Reflect.ownKeys(value)
  if (keys.some((key) => typeof key === 'symbol' || (key !== 'length' && !/^(?:0|[1-9]\d*)$/.test(key)))) return false
  if (keys.length !== value.length + 1) return false
  return Array.from({ length: value.length }, (_, index) => Object.hasOwn(value, index)).every(Boolean)
}

function validateRule(value: unknown): value is BackupRule {
  if (!ownKeysAre(value, ['match', 'merchant', 'category', 'patternHash', 'patternLength'])) return false
  if (!hasOnlyDataProperties(value)) return false
  return value.match === '' && typeof value.merchant === 'string' &&
    typeof value.category === 'string' && RULE_CATEGORIES.has(value.category as Category) &&
    typeof value.patternHash === 'string' && HASH_PATTERN.test(value.patternHash) &&
    typeof value.patternLength === 'number' && Number.isSafeInteger(value.patternLength) && value.patternLength > 0
}

function validateFollowUp(value: unknown): value is EncodedFollowUp {
  if (!ownKeysAre(value, ['key', 'action', 'date', 'estimated', 'potential', 'reported', 'period', 'currency', 'outcome'])) return false
  if (!hasOnlyDataProperties(value)) return false
  if (typeof value.key !== 'string' || !HASH_PATTERN.test(value.key)) return false
  if (typeof value.action !== 'string' || !FOLLOWUP_ACTIONS.has(value.action as FollowUp['action'])) return false
  if (typeof value.date !== 'string' || (value.date !== '' && !validIsoDate(value.date))) return false
  if (typeof value.estimated !== 'boolean') return false
  if (typeof value.potential !== 'string' || !CANONICAL_INTEGER.test(value.potential)) return false
  if (value.reported !== null && (typeof value.reported !== 'string' || !CANONICAL_INTEGER.test(value.reported))) return false
  if (typeof value.period !== 'string' || !FOLLOWUP_PERIODS.has(value.period as FollowUp['period'])) return false
  if (typeof value.currency !== 'string' || !isCurrency(value.currency)) return false
  if (value.outcome !== null && (typeof value.outcome !== 'string' || !FOLLOWUP_OUTCOMES.has(value.outcome as NonNullable<FollowUp['outcome']>))) return false

  const potential = BigInt(value.potential)
  const reported = value.reported === null ? null : BigInt(value.reported)
  if (value.outcome === null) return reported === null
  if (value.outcome === 'kept') return reported === 0n
  return reported !== null && reported > 0n && potential >= 0n
}

function validateFollowUpInput(value: unknown): value is FollowUp {
  if (!ownKeysAre(value, ['key', 'action', 'date', 'estimated', 'potential', 'reported', 'period', 'currency', 'outcome'])) return false
  if (!hasOnlyDataProperties(value)) return false
  if (typeof value.key !== 'string' || !HASH_PATTERN.test(value.key)) return false
  if (typeof value.action !== 'string' || !FOLLOWUP_ACTIONS.has(value.action as FollowUp['action'])) return false
  if (typeof value.date !== 'string' || (value.date !== '' && !validIsoDate(value.date))) return false
  if (typeof value.estimated !== 'boolean') return false
  if (typeof value.potential !== 'bigint' || value.potential < 0n) return false
  if (value.reported !== null && (typeof value.reported !== 'bigint' || value.reported < 0n)) return false
  if (typeof value.period !== 'string' || !FOLLOWUP_PERIODS.has(value.period as FollowUp['period'])) return false
  if (typeof value.currency !== 'string' || !isCurrency(value.currency)) return false
  if (value.outcome !== null && (typeof value.outcome !== 'string' || !FOLLOWUP_OUTCOMES.has(value.outcome as NonNullable<FollowUp['outcome']>))) return false
  if (value.outcome === null) return value.reported === null
  if (value.outcome === 'kept') return value.reported === 0n
  return value.reported !== null && value.reported > 0n
}

function validateEncodedData(value: unknown): value is { rules?: BackupRule[], followups?: EncodedFollowUp[] } {
  if (!ownKeysAre(value, ['rules', 'followups'], [])) return false
  if (!hasOnlyDataProperties(value)) return false
  const keys = Object.keys(value)
  if (keys.length === 0) return false
  if (Object.hasOwn(value, 'rules')) {
    if (!arrayIsPlain(value.rules) || value.rules.length === 0 || !value.rules.every(validateRule)) return false
  }
  if (Object.hasOwn(value, 'followups')) {
    if (!arrayIsPlain(value.followups) || value.followups.length === 0 || !value.followups.every(validateFollowUp)) return false
    const seen = new Set<string>()
    for (const record of value.followups) {
      if (seen.has(record.key)) return false
      seen.add(record.key)
    }
  }
  return true
}

function encodeFollowUp(record: FollowUp): EncodedFollowUp {
  return {
    key: record.key,
    action: record.action,
    date: record.date,
    estimated: record.estimated,
    potential: record.potential.toString(),
    reported: record.reported?.toString() ?? null,
    period: record.period,
    currency: record.currency,
    outcome: record.outcome,
  }
}

function encodeData(data: BackupData): { rules?: BackupRule[], followups?: EncodedFollowUp[] } {
  if (!ownKeysAre(data, ['rules', 'followups'], [])) fail('invalid', INVALID_MESSAGE)
  if (!hasOnlyDataProperties(data)) fail('invalid', INVALID_MESSAGE)
  const encoded: { rules?: BackupRule[], followups?: EncodedFollowUp[] } = {}
  if (Object.hasOwn(data, 'rules')) {
    if (!arrayIsPlain(data.rules) || data.rules.length === 0) fail('invalid', INVALID_MESSAGE)
    encoded.rules = data.rules.map((rule) => {
      if (!validateRule(rule)) fail('invalid', INVALID_MESSAGE)
      return {
        match: '',
        merchant: rule.merchant,
        category: rule.category,
        patternHash: rule.patternHash,
        patternLength: rule.patternLength,
      }
    })
  }
  if (Object.hasOwn(data, 'followups')) {
    if (!arrayIsPlain(data.followups) || data.followups.length === 0 || !data.followups.every(validateFollowUpInput)) {
      fail('invalid', INVALID_MESSAGE)
    }
    encoded.followups = data.followups.map(encodeFollowUp)
  }
  if (!validateEncodedData(encoded)) fail('invalid', INVALID_MESSAGE)
  return encoded
}

function decodeData(value: unknown): BackupData {
  if (!validateEncodedData(value)) fail('invalid', INVALID_MESSAGE)
  const result: BackupData = {}
  if (value.rules) {
    result.rules = value.rules.map((rule) => ({
      match: '',
      merchant: rule.merchant,
      category: rule.category,
      patternHash: rule.patternHash,
      patternLength: rule.patternLength,
    } as BackupRule))
  }
  if (value.followups) {
    result.followups = value.followups.map((record) => ({
      key: record.key,
      action: record.action,
      date: record.date,
      estimated: record.estimated,
      potential: BigInt(record.potential),
      reported: record.reported === null ? null : BigInt(record.reported),
      period: record.period,
      currency: record.currency,
      outcome: record.outcome,
    }))
  }
  return result
}

function cryptoApi(): Crypto {
  if (!globalThis.crypto?.subtle || typeof globalThis.crypto.getRandomValues !== 'function') {
    fail('crypto', 'Web Crypto no está disponible en este entorno.')
  }
  return globalThis.crypto
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length)
  try {
    cryptoApi().getRandomValues(bytes)
  } catch {
    fail('crypto', 'No se pudieron generar parámetros criptográficos seguros.')
  }
  return bytes
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    const chunk = bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length))
    for (const byte of chunk) binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

function fromBase64(value: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof value !== 'string' || value.length % 4 !== 0) return null
  try {
    const binary = atob(value)
    const result = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) result[index] = binary.charCodeAt(index)
    return toBase64(result) === value ? result : null
  } catch {
    return null
  }
}

function makeHeader(salt: Uint8Array<ArrayBuffer>, iv: Uint8Array<ArrayBuffer>): VaultHeader {
  return {
    app: APP,
    version: VERSION,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: toBase64(salt) },
    cipher: { name: 'AES-GCM', length: 256, iv: toBase64(iv), tagLength: TAG_BITS },
  }
}

function aadFor(header: VaultHeader): Uint8Array<ArrayBuffer> {
  return encoder.encode(JSON.stringify(header))
}

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, usages: KeyUsage[]): Promise<CryptoKey> {
  const crypto = cryptoApi()
  try {
    const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
    return await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      usages,
    )
  } catch {
    fail('crypto', 'No se pudo derivar la clave del respaldo.')
  }
}

function validateEnvelope(value: unknown): { header: VaultHeader, ciphertext: Uint8Array<ArrayBuffer> } {
  if (!ownKeysAre(value, ['app', 'version', 'kdf', 'cipher', 'ciphertext'])) fail('invalid', INVALID_MESSAGE)
  if (!hasOnlyDataProperties(value)) fail('invalid', INVALID_MESSAGE)
  if (value.app !== APP) fail('app', 'El archivo no pertenece a SpendSift.')
  if (value.version !== VERSION) fail('version', 'La versión del respaldo no es compatible.')
  if (!ownKeysAre(value.kdf, ['name', 'hash', 'iterations', 'salt']) || !hasOnlyDataProperties(value.kdf)) fail('invalid', INVALID_MESSAGE)
  if (!ownKeysAre(value.cipher, ['name', 'length', 'iv', 'tagLength']) || !hasOnlyDataProperties(value.cipher)) fail('invalid', INVALID_MESSAGE)
  if (value.kdf.name !== 'PBKDF2' || value.kdf.hash !== 'SHA-256' || value.kdf.iterations !== ITERATIONS) fail('invalid', INVALID_MESSAGE)
  if (value.cipher.name !== 'AES-GCM' || value.cipher.length !== 256 || value.cipher.tagLength !== TAG_BITS) fail('invalid', INVALID_MESSAGE)
  const salt = fromBase64(value.kdf.salt)
  const iv = fromBase64(value.cipher.iv)
  const ciphertext = fromBase64(value.ciphertext)
  if (!salt || salt.length !== SALT_BYTES || !iv || iv.length !== IV_BYTES || !ciphertext || ciphertext.length < TAG_BYTES) {
    fail('invalid', INVALID_MESSAGE)
  }
  const header: VaultHeader = {
    app: APP,
    version: VERSION,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: toBase64(salt) },
    cipher: { name: 'AES-GCM', length: 256, iv: toBase64(iv), tagLength: TAG_BITS },
  }
  return { header, ciphertext }
}

function decodeUtf8(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    fail('invalid', INVALID_MESSAGE)
  }
}

export async function encryptBackup(data: BackupData, password: string): Promise<string> {
  if (typeof password !== 'string' || !password) fail('invalid', INVALID_MESSAGE)
  const payload = encoder.encode(JSON.stringify(encodeData(data)))
  const salt = randomBytes(SALT_BYTES)
  const iv = randomBytes(IV_BYTES)
  const header = makeHeader(salt, iv)
  const key = await deriveKey(password, salt, ['encrypt'])
  let encrypted: ArrayBuffer
  try {
    encrypted = await cryptoApi().subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aadFor(header), tagLength: TAG_BITS },
      key,
      payload,
    )
  } catch {
    fail('crypto', 'No se pudo cifrar el respaldo.')
  }
  const envelope: VaultEnvelope = { ...header, ciphertext: toBase64(new Uint8Array(encrypted)) }
  return JSON.stringify(envelope)
}

export async function decryptBackup(raw: string, password: string): Promise<BackupData> {
  if (typeof raw !== 'string' || typeof password !== 'string' || !password) fail('invalid', INVALID_MESSAGE)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    fail('invalid', INVALID_MESSAGE)
  }
  const { header, ciphertext } = validateEnvelope(parsed)
  const salt = fromBase64(header.kdf.salt)
  const iv = fromBase64(header.cipher.iv)
  if (!salt || !iv) fail('invalid', INVALID_MESSAGE)
  const key = await deriveKey(password, salt, ['decrypt'])
  let cleartext: ArrayBuffer
  try {
    cleartext = await cryptoApi().subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aadFor(header), tagLength: TAG_BITS },
      key,
      ciphertext,
    )
  } catch {
    fail('password', PASSWORD_MESSAGE)
  }
  let decoded: unknown
  try {
    decoded = JSON.parse(decodeUtf8(cleartext))
  } catch (error) {
    if (error instanceof BackupError) throw error
    fail('invalid', INVALID_MESSAGE)
  }
  return decodeData(decoded)
}
