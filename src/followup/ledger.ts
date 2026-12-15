import { isCurrency } from '../currencies'
import type { Analysis, Row } from '../contracts'

export type Period = 'once' | 'week' | 'month' | 'year'
export type Outcome = 'cancelled' | 'reduced' | 'kept'
export type FollowUp = {
  key: string
  action: 'review' | 'change'
  date: string
  estimated: boolean
  potential: bigint
  reported: bigint | null
  period: Period
  currency: string
  outcome: Outcome | null
}

const STORAGE_KEY = 'spendsift.followups.v1'
const PERIODS = new Set<Period>(['once', 'week', 'month', 'year'])
const OUTCOMES = new Set<Outcome>(['cancelled', 'reduced', 'kept'])
const ACTIONS = new Set<FollowUp['action']>(['review', 'change'])

function validIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1 || month < 1 || month > 12 || day < 1) return false
  return day <= daysInMonth(year, month)
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

function validShape(record: FollowUp): boolean {
  if (!record || typeof record !== 'object') return false
  if (typeof record.key !== 'string' || record.key.length === 0) return false
  if (!ACTIONS.has(record.action)) return false
  if (record.date !== '' && (typeof record.date !== 'string' || !validIsoDate(record.date))) return false
  if (typeof record.estimated !== 'boolean') return false
  if (typeof record.potential !== 'bigint' || record.potential < 0n) return false
  if (record.reported !== null && (typeof record.reported !== 'bigint' || record.reported < 0n)) return false
  if (!PERIODS.has(record.period)) return false
  if (typeof record.currency !== 'string' || !isCurrency(record.currency)) return false
  if (record.outcome !== null && !OUTCOMES.has(record.outcome)) return false

  if (record.outcome === null) return record.reported === null
  if (record.outcome === 'kept') return record.reported === 0n
  return record.reported !== null && record.reported > 0n
}

/** Validate that amounts fit the charge's remaining, non-refunded amount. */
export function validFollowUp(record: FollowUp, net: bigint): boolean {
  return validShape(record) && net > 0n && record.potential <= net &&
    (record.reported === null || record.reported <= net)
}

function addDays(date: string, amount: number): string {
  const timestamp = Date.parse(`${date}T00:00:00Z`)
  if (!Number.isFinite(timestamp)) return ''
  const result = new Date(timestamp + amount * 86_400_000)
  const year = result.getUTCFullYear()
  if (year < 1 || year > 9999) return ''
  return `${String(year).padStart(4, '0')}-${String(result.getUTCMonth() + 1).padStart(2, '0')}-${String(result.getUTCDate()).padStart(2, '0')}`
}

function addMonth(date: string): string {
  const [yearText, monthText, dayText] = date.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const sourceLastDay = daysInMonth(year, month)
  const nextYear = month === 12 ? year + 1 : year
  const nextMonth = month === 12 ? 1 : month + 1
  if (nextYear > 9999) return ''
  const nextLastDay = daysInMonth(nextYear, nextMonth)
  const nextDay = day === sourceLastDay ? nextLastDay : Math.min(day, nextLastDay)
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-${String(nextDay).padStart(2, '0')}`
}

/** Estimate the next observed renewal only when the engine found a strong recurring pattern. */
export function inferredDate(analysis: Analysis, chargeId: string): string {
  const finding = analysis.findings.find((candidate) =>
    candidate.category === 'recurring' &&
    candidate.confidence === 'high' &&
    (candidate.frequency === 'weekly' || candidate.frequency === 'monthly') &&
    candidate.chargeIds.includes(chargeId),
  )
  if (!finding) return ''

  const entries = new Map(analysis.entries.map((entry) => [entry.id, entry]))
  const observed = [...new Set(finding.chargeIds)]
    .map((id) => entries.get(id))
    .filter(entry => entry !== undefined)
    .filter(entry => entry.kind === 'expense' && entry.currency === finding.currency && validIsoDate(entry.date))
  const dates = [...new Set(observed.map((entry) => entry.date))].sort()
  const months = new Set(dates.map((date) => date.slice(0, 7)))
  const requiredMonths = finding.frequency === 'monthly' ? 3 : 2
  if (dates.length < 3 || months.size < requiredMonths || finding.periods.length < requiredMonths) return ''

  const latest = dates.at(-1)
  if (!latest) return ''
  return finding.frequency === 'weekly' ? addDays(latest, 7) : addMonth(latest)
}

function rowFingerprintInput(row: Row): string {
  return JSON.stringify([row.date, row.description, row.amount.toString(), row.currency, row.kind])
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Build deterministic per-row SHA-256 keys without including transient row IDs. */
export async function chargeKeys(rows: Row[]): Promise<Map<string, string>> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('Web Crypto SHA-256 is unavailable')

  const occurrences = new Map<string, number>()
  const result = new Map<string, string>()
  for (const row of rows) {
    const fingerprint = rowFingerprintInput(row)
    const ordinal = (occurrences.get(fingerprint) ?? 0) + 1
    occurrences.set(fingerprint, ordinal)
    const bytes = new TextEncoder().encode(JSON.stringify([row.date, row.description, row.amount.toString(), row.currency, row.kind, ordinal]))
    const digest = await subtle.digest('SHA-256', bytes)
    result.set(row.id, toHex(digest))
  }
  return result
}

function encodeRecord(record: FollowUp): Record<string, string | boolean | null> {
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

function decodeRecord(value: unknown): FollowUp | null {
  if (!value || typeof value !== 'object') return null
  const source = value as Record<string, unknown>
  if (typeof source.potential !== 'string' || !/^(?:0|[1-9]\d*)$/.test(source.potential)) return null
  if (source.reported !== null && (typeof source.reported !== 'string' || !/^(?:0|[1-9]\d*)$/.test(source.reported))) return null
  let potential: bigint
  let reported: bigint | null
  try {
    potential = BigInt(source.potential)
    reported = source.reported === null ? null : BigInt(source.reported as string)
  } catch {
    return null
  }
  const record: FollowUp = {
    key: source.key as string,
    action: source.action as FollowUp['action'],
    date: source.date as string,
    estimated: source.estimated as boolean,
    potential,
    reported,
    period: source.period as Period,
    currency: source.currency as string,
    outcome: source.outcome as Outcome | null,
  }
  return validShape(record) ? record : null
}

function savedStorage(): Storage {
  const storage = globalThis.localStorage
  if (!storage) throw new Error('Local storage is unavailable')
  return storage
}

/** Read only well-formed follow-ups and return an empty list when no saved value exists. */
export function readSaved(): FollowUp[] {
  const saved = savedStorage().getItem(STORAGE_KEY)
  if (saved === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(saved)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed.map(decodeRecord).filter((record): record is FollowUp => record !== null)
}

/** Save only the declared follow-up fields, or remove this ledger's key when empty. */
export function writeSaved(records: FollowUp[]): void {
  const storage = savedStorage()
  if (records.length === 0) {
    storage.removeItem(STORAGE_KEY)
    return
  }
  if (!Array.isArray(records) || records.some((record) => !validShape(record))) {
    throw new TypeError('Invalid follow-up record')
  }
  storage.setItem(STORAGE_KEY, JSON.stringify(records.map(encodeRecord)))
}

/** Collapse revisions by key, then total within each currency and period. */
export function totalsByPeriod(records: FollowUp[]): Array<{
  currency: string
  period: Period
  potential: bigint
  reported: bigint | null
}> {
  const latestByKey = new Map<string, FollowUp>()
  for (const record of records) latestByKey.set(record.key, record)

  const totals = new Map<string, {
    currency: string
    period: Period
    potential: bigint
    reported: bigint | null
  }>()
  for (const record of latestByKey.values()) {
    const groupKey = JSON.stringify([record.currency, record.period])
    const total = totals.get(groupKey) ?? {
      currency: record.currency,
      period: record.period,
      potential: 0n,
      reported: null,
    }
    total.potential += record.potential
    if (record.reported !== null) total.reported = (total.reported ?? 0n) + record.reported
    totals.set(groupKey, total)
  }
  return [...totals.values()]
}
