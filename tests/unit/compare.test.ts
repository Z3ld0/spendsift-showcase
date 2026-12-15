import { describe, expect, it } from 'vitest'
import type { Analysis, Entry, Row } from '../../src/contracts'
import { analyze } from '../../src/engine'
import { compare, nextWindow, periodWindow, type Check, type Window } from '../../src/statement/compare'
import type { Period } from '../../src/followup/ledger'

function row(overrides: Partial<Row> = {}): Row {
  return {
    id: 'base',
    date: '2024-01-15',
    description: 'CloudBox',
    amount: 1000n,
    currency: 'CAD',
    kind: 'expense',
    ...overrides,
  }
}

function entry(overrides: Partial<Row> = {}): Entry {
  return analyze([row(overrides)]).entries[0]
}

function analysis(rows: Row[]): Analysis {
  return analyze(rows)
}

function check(base: Entry = entry(), overrides: Partial<Check> = {}): Check {
  return {
    key: 'cloudbox-alert',
    base,
    period: 'month',
    target: '2024-02-10',
    match: 'new-charge',
    ...overrides,
  }
}

const february: Window = { start: '2024-02-01', end: '2024-02-29' }

describe('statement comparison periods', () => {
  it('returns calendar month, year, and ISO week windows inclusively', () => {
    expect(periodWindow('2024-02-15', 'month')).toEqual({ start: '2024-02-01', end: '2024-02-29' })
    expect(periodWindow('2024-07-08', 'year')).toEqual({ start: '2024-01-01', end: '2024-12-31' })
    expect(periodWindow('2021-01-01', 'week')).toEqual({ start: '2020-12-28', end: '2021-01-03' })
    expect(periodWindow('2024-02-29', 'once')).toBeNull()
  })

  it('returns the next equivalent period and rejects invalid or out-of-range dates', () => {
    expect(nextWindow('2024-01-31', 'month')).toEqual({ start: '2024-02-01', end: '2024-02-29' })
    expect(nextWindow('2021-01-01', 'week')).toEqual({ start: '2021-01-04', end: '2021-01-10' })
    expect(nextWindow('2024-06-20', 'year')).toEqual({ start: '2025-01-01', end: '2025-12-31' })
    expect(nextWindow('2024-06-20', 'once')).toBeNull()
    expect(nextWindow('9999-12-31', 'year')).toBeNull()
    expect(periodWindow('2024-02-30', 'month')).toBeNull()
    expect(periodWindow('2024-01-01', 'invalid' as Period)).toBeNull()
  })
})

describe('statement comparison', () => {
  it('requires the entire month and a complete import', () => {
    const result = compare(
      [check()],
      analysis([row({ id: 'new-charge', date: '2024-02-04' })]),
      { start: '2024-02-01', end: '2024-02-28' },
      true,
    )[0]
    expect(result).toMatchObject({ status: 'insufficient', reason: 'incomplete', difference: null })

    const incomplete = compare([check()], analysis([]), february, false)[0]
    expect(incomplete.reason).toBe('incomplete')
  })

  it('compares complete ISO weeks and calendar years after the base charge', () => {
    const weeklyBase = entry({ id: 'weekly-base', date: '2024-01-01' })
    const weeklyResult = compare(
      [check(weeklyBase, { period: 'week', target: '2024-01-10', match: 'weekly-charge' })],
      analysis([row({ id: 'weekly-charge', date: '2024-01-08', amount: 800n })]),
      { start: '2024-01-08', end: '2024-01-14' },
      true,
    )[0]
    expect(weeklyResult).toMatchObject({ status: 'lower', difference: 200n })

    const yearlyBase = entry({ id: 'yearly-base', date: '2023-08-01' })
    const yearlyResult = compare(
      [check(yearlyBase, { period: 'year', target: '2024-03-10', match: 'yearly-charge' })],
      analysis([row({ id: 'yearly-charge', date: '2024-06-01', amount: 700n })]),
      { start: '2024-01-01', end: '2024-12-31' },
      true,
    )[0]
    expect(yearlyResult).toMatchObject({ status: 'lower', difference: 300n })
  })

  it('only counts a user-selected charge in the base currency, including a renamed merchant', () => {
    const renamed = row({ id: 'new-charge', date: '2024-02-04', description: 'Streamline Media', amount: 800n })
    const result = compare([check()], analysis([renamed]), february, true)[0]
    expect(result).toMatchObject({ status: 'lower', reason: null, difference: 200n })
    expect(result.evidence.map(({ id }) => id)).toEqual(['new-charge'])

    const wrongCurrency = analysis([
      renamed,
      row({ id: 'other-cad', date: '2024-02-05', description: 'Groceries', currency: 'CAD' }),
      row({ id: 'foreign', date: '2024-02-06', description: 'CloudBox', currency: 'USD' }),
    ])
    const currencyResult = compare([check(entry(), { match: 'foreign' })], wrongCurrency, february, true)[0]
    expect(currencyResult).toMatchObject({ status: 'insufficient', reason: 'currency', difference: null })
  })

  it('reports an equal or higher new gross charge as returned and does not accumulate on reimport', () => {
    const next = analysis([row({ id: 'new-charge', date: '2024-02-04', amount: 1200n })])
    const checks = [check()]
    const first = compare(checks, next, february, true)
    const second = compare(checks, next, february, true)
    expect(first[0]).toMatchObject({ status: 'returned', difference: -200n })
    expect(second).toEqual(first)
  })

  it('marks overlapping alert selections as conflicts and does not count the shared charge', () => {
    const next = analysis([row({ id: 'shared', date: '2024-02-04', amount: 500n })])
    const results = compare([
      check(entry(), { key: 'first', match: 'shared' }),
      check(entry({ id: 'second-base', description: 'Paperbox' }), { key: 'second', match: 'shared' }),
    ], next, february, true)
    expect(results).toHaveLength(2)
    expect(results.map(({ reason, status, difference }) => ({ reason, status, difference }))).toEqual([
      { status: 'insufficient', reason: 'conflict', difference: null },
      { status: 'insufficient', reason: 'conflict', difference: null },
    ])
  })

  it('uses the base net and new gross amount while exposing linked refunds', () => {
    const partial = analysis([
      row({ id: 'new-charge', date: '2024-02-04', amount: 900n }),
      row({ id: 'partial-refund', date: '2024-02-20', description: 'CloudBox refund', amount: 100n, kind: 'refund' }),
    ])
    const lower = compare([check()], partial, february, true)[0]
    expect(lower).toMatchObject({ status: 'lower', difference: 100n })
    expect(lower.evidence.map(({ id }) => id)).toEqual(['new-charge', 'partial-refund'])
    expect(partial.entries.find(({ id }) => id === 'new-charge')?.net).toBe(800n)

    const full = analysis([
      row({ id: 'new-charge', date: '2024-02-04', amount: 1000n }),
      row({ id: 'full-refund', date: '2024-02-20', description: 'CloudBox refund', amount: 1000n, kind: 'refund' }),
    ])
    const refunded = compare([check()], full, february, true)[0]
    expect(refunded).toMatchObject({ status: 'insufficient', reason: 'refund', difference: null })
    expect(refunded.evidence.map(({ id }) => id)).toEqual(['new-charge', 'full-refund'])
  })

  it('does not guess when a same-merchant refund cannot be linked to one of two charges', () => {
    const next = analysis([
      row({ id: 'first-charge', date: '2024-02-04' }),
      row({ id: 'second-charge', date: '2024-02-05' }),
      row({ id: 'unlinked-refund', date: '2024-02-20', description: 'CloudBox refund', amount: 100n, kind: 'refund' }),
    ])
    const result = compare([check(entry(), { match: 'first-charge' })], next, february, true)[0]
    expect(result).toMatchObject({ status: 'insufficient', reason: 'refund', difference: null })
    expect(result.evidence.map(({ id }) => id)).toContain('unlinked-refund')
  })

  it('accepts explicit absence only when the base currency is present and no same merchant is unresolved', () => {
    const next = analysis([row({ id: 'other', date: '2024-02-04', description: 'Groceries' })])
    expect(compare([check(entry(), { match: '' })], next, february, true)[0])
      .toMatchObject({ status: 'absent', reason: null, difference: null, evidence: [] })

    const foreignOnly = analysis([
      row({ id: 'other', date: '2024-02-04', description: 'Groceries' }),
      row({ id: 'foreign-cloudbox', date: '2024-02-05', description: 'CloudBox', currency: 'USD' }),
    ])
    const foreign = compare([check(entry(), { match: '' })], foreignOnly, february, true)[0]
    expect(foreign).toMatchObject({ status: 'insufficient', reason: 'currency' })
    expect(foreign.evidence.map(({ id }) => id)).toContain('foreign-cloudbox')

    const sameCurrencyCandidate = analysis([row({ id: 'same-merchant', date: '2024-02-04' })])
    const unresolved = compare([check(entry(), { match: '' })], sameCurrencyCandidate, february, true)[0]
    expect(unresolved).toMatchObject({ status: 'insufficient', reason: 'confirm' })
  })

  it('requires confirmation and a period after the original charge', () => {
    const noConfirmation = compare([check(entry(), { match: null })], analysis([]), february, true)[0]
    expect(noConfirmation).toMatchObject({ status: 'insufficient', reason: 'confirm' })

    const sameMonth = compare(
      [check(entry({ date: '2024-02-02' }), { target: '2024-02-10' })],
      analysis([]),
      february,
      true,
    )[0]
    expect(sameMonth).toMatchObject({ status: 'insufficient', reason: 'period' })
  })
})
