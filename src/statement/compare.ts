import type { Analysis, Entry } from '../contracts'
import type { Period } from '../followup/ledger'
import { normalize } from '../backup/rules'

export type Window = { start: string; end: string }
export type Check = { key: string; base: Entry; period: Period; target: string; match: string | null }
export type Result = {
  key: string
  status: 'lower' | 'returned' | 'absent' | 'insufficient'
  reason: 'period' | 'incomplete' | 'currency' | 'confirm' | 'conflict' | 'refund' | null
  difference: bigint | null
  evidence: Entry[]
}

const DAY_MS = 86_400_000
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

function validDate(value: string): boolean {
  const match = ISO_DATE.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

function formatDate(value: Date): string | null {
  const year = value.getUTCFullYear()
  if (year < 1 || year > 9999) return null
  return `${String(year).padStart(4, '0')}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`
}

function shiftDate(value: string, days: number): string | null {
  const timestamp = Date.parse(`${value}T00:00:00.000Z`)
  if (!Number.isFinite(timestamp)) return null
  return formatDate(new Date(timestamp + days * DAY_MS))
}

function validWindow(value: Window): boolean {
  return !!value && validDate(value.start) && validDate(value.end) && value.start <= value.end
}

/** Return the inclusive calendar window containing date for the selected period. */
export function periodWindow(date: string, period: Period): Window | null {
  if (!validDate(date)) return null

  if (period === 'once') return null
  if (period === 'month') {
    const year = Number(date.slice(0, 4))
    const month = Number(date.slice(5, 7))
    return {
      start: `${date.slice(0, 7)}-01`,
      end: `${date.slice(0, 7)}-${String(daysInMonth(year, month)).padStart(2, '0')}`,
    }
  }
  if (period === 'year') {
    const year = date.slice(0, 4)
    return { start: `${year}-01-01`, end: `${year}-12-31` }
  }
  if (period === 'week') {
    const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay()
    const mondayOffset = (weekday + 6) % 7
    const start = shiftDate(date, -mondayOffset)
    const end = start ? shiftDate(start, 6) : null
    return start && end ? { start, end } : null
  }
  return null
}

/** Return the next equivalent calendar period after the one containing date. */
export function nextWindow(date: string, period: Period): Window | null {
  const current = periodWindow(date, period)
  if (!current || period === 'once') return null

  if (period === 'week') {
    const start = shiftDate(current.start, 7)
    return start ? periodWindow(start, 'week') : null
  }
  if (period === 'month') {
    const [yearText, monthText] = current.start.split('-')
    let year = Number(yearText)
    let month = Number(monthText) + 1
    if (month === 13) {
      year += 1
      month = 1
    }
    if (year > 9999) return null
    return periodWindow(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`, 'month')
  }
  if (period === 'year') {
    const year = Number(current.start.slice(0, 4)) + 1
    return year > 9999 ? null : periodWindow(`${String(year).padStart(4, '0')}-01-01`, 'year')
  }
  return null
}

function insufficient(key: string, reason: NonNullable<Result['reason']>, evidence: Entry[] = []): Result {
  return { key, status: 'insufficient', reason, difference: null, evidence }
}

function evidenceWithLinkedRefunds(charges: Entry[], entries: Entry[], additional: Entry[] = []): Entry[] {
  const ids = new Set(charges.flatMap((charge) => [charge.id, ...charge.links]))
  const additionalEntries = new Set(additional)
  const included = new Set<string>()
  const evidence = entries.filter((entry) => {
    const linkedToCharge = entry.kind === 'refund' && (
      ids.has(entry.id) || entry.links.some((id) => charges.some((charge) => charge.id === id))
    )
    const isCharge = charges.includes(entry)
    if (!isCharge && !linkedToCharge && !additionalEntries.has(entry)) return false
    if (included.has(entry.id)) return false
    included.add(entry.id)
    return true
  })
  return evidence.sort((left, right) => left.date.localeCompare(right.date) || left.id.localeCompare(right.id))
}

function linkedRefunds(charge: Entry, entries: Entry[]): Entry[] {
  const linkedIds = new Set(charge.links)
  return entries.filter((entry) => entry.kind === 'refund' && (
    linkedIds.has(entry.id) || entry.links.includes(charge.id)
  ))
}

function uncertainRefunds(charge: Entry, entries: Entry[], knownRefunds: Entry[]): Entry[] {
  const knownIds = new Set(knownRefunds.map((entry) => entry.id))
  const merchant = normalize(charge.merchant)
  if (!merchant) return []
  return entries.filter((entry) =>
    entry.kind === 'refund' &&
    entry.currency === charge.currency &&
    entry.date >= charge.date &&
    normalize(entry.merchant) === merchant &&
    !knownIds.has(entry.id) &&
    entry.links.length === 0,
  )
}

function groupChecksByKey(checks: Check[]): Check[] {
  const latestByKey = new Map<string, Check>()
  for (const check of checks) latestByKey.set(check.key, check)
  return [...latestByKey.values()]
}

/** Compare confirmed follow-up selections against one imported statement, without storing state. */
export function compare(checks: Check[], next: Analysis, coverage: Window, complete: boolean): Result[] {
  const uniqueChecks = groupChecksByKey(checks)
  const entriesById = new Map<string, Entry[]>()
  for (const entry of next.entries) {
    const group = entriesById.get(entry.id) ?? []
    group.push(entry)
    entriesById.set(entry.id, group)
  }

  const checksByMatch = new Map<string, Check[]>()
  for (const check of uniqueChecks) {
    if (!check.match) continue
    const group = checksByMatch.get(check.match) ?? []
    group.push(check)
    checksByMatch.set(check.match, group)
  }
  const conflictingMatches = new Set([...checksByMatch.entries()]
    .filter(([id, group]) => group.length > 1 && entriesById.has(id))
    .map(([id]) => id))

  return uniqueChecks.map((check) => {
    const window = periodWindow(check.target, check.period)
    if (!window || !validDate(check.base.date) || check.base.kind !== 'expense' || window.start <= check.base.date) {
      return insufficient(check.key, 'period')
    }

    if (!complete || !validWindow(coverage) || coverage.start > window.start || coverage.end < window.end) {
      return insufficient(check.key, 'incomplete')
    }

    if (check.base.net <= 0n) return insufficient(check.key, 'refund')

    const periodEntries = next.entries.filter((entry) => validDate(entry.date) && entry.date >= window.start && entry.date <= window.end)
    const possibleCharges = periodEntries.filter((entry) => entry.kind === 'expense' && normalize(entry.merchant) === normalize(check.base.merchant))
    const sameCurrencyCharges = possibleCharges.filter((entry) => entry.currency === check.base.currency)
    const foreignCurrencyCharges = possibleCharges.filter((entry) => entry.currency !== check.base.currency)
    const evidenceForPossible = evidenceWithLinkedRefunds(possibleCharges, next.entries)

    if (check.match !== null && check.match !== '' && conflictingMatches.has(check.match)) {
      const conflicts = entriesById.get(check.match) ?? []
      return insufficient(check.key, 'conflict', evidenceWithLinkedRefunds(conflicts.filter((entry) => entry.kind === 'expense'), next.entries))
    }

    if (check.match === null) return insufficient(check.key, 'confirm', evidenceForPossible)

    if (check.match === '') {
      const hasCurrency = periodEntries.some((entry) => entry.currency === check.base.currency)
      if (!hasCurrency || (sameCurrencyCharges.length === 0 && foreignCurrencyCharges.length > 0)) {
        return insufficient(check.key, 'currency', evidenceWithLinkedRefunds(foreignCurrencyCharges, next.entries))
      }
      if (sameCurrencyCharges.length > 0) return insufficient(check.key, 'confirm', evidenceWithLinkedRefunds(sameCurrencyCharges, next.entries))
      if (foreignCurrencyCharges.length > 0) return insufficient(check.key, 'currency', evidenceWithLinkedRefunds(foreignCurrencyCharges, next.entries))
      return { key: check.key, status: 'absent', reason: null, difference: null, evidence: [] }
    }

    const selected = entriesById.get(check.match) ?? []
    if (selected.length !== 1 || selected[0].kind !== 'expense' || selected[0].date < window.start || selected[0].date > window.end) {
      return insufficient(check.key, selected.length > 1 ? 'conflict' : 'confirm', evidenceForPossible)
    }
    const charge = selected[0]
    const evidence = evidenceWithLinkedRefunds([charge], next.entries)
    if (charge.currency !== check.base.currency) return insufficient(check.key, 'currency', evidence)

    const refunds = linkedRefunds(charge, next.entries)
    const unclearRefunds = uncertainRefunds(charge, next.entries, refunds)
    if (charge.net <= 0n || refunds.reduce((total, refund) => total + refund.amount, 0n) >= charge.amount || unclearRefunds.length > 0) {
      return insufficient(check.key, 'refund', evidenceWithLinkedRefunds([charge], next.entries, unclearRefunds))
    }

    const difference = check.base.net - charge.amount
    return {
      key: check.key,
      status: difference > 0n ? 'lower' : 'returned',
      reason: null,
      difference,
      evidence,
    }
  })
}
