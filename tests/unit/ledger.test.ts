import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Row } from '../../src/contracts'
import { analyze } from '../../src/engine'
import {
  chargeKeys,
  inferredDate,
  readSaved,
  totalsByPeriod,
  validFollowUp,
  writeSaved,
  type FollowUp,
} from '../../src/followup/ledger'

function row(overrides: Partial<Row> = {}): Row {
  return {
    id: 'row-1',
    date: '2024-01-31',
    description: 'NETFLIX.COM',
    amount: 1299n,
    currency: 'CAD',
    kind: 'expense',
    ...overrides,
  }
}

function monthlyRows(refund: 'none' | 'partial' | 'full' = 'none'): Row[] {
  const charges = [
    row({ id: 'jan', date: '2024-01-31' }),
    row({ id: 'feb', date: '2024-02-29' }),
    row({ id: 'mar', date: '2024-03-31' }),
  ]
  if (refund === 'none') return charges
  return [
    ...charges,
    row({
      id: 'refund',
      date: '2024-02-01',
      description: 'Netflix refund',
      amount: refund === 'full' ? 1299n : 500n,
      kind: 'refund',
    }),
  ]
}

function followUp(overrides: Partial<FollowUp> = {}): FollowUp {
  return {
    key: 'opaque:review',
    action: 'review',
    date: '',
    estimated: true,
    potential: 1000n,
    reported: null,
    period: 'month',
    currency: 'CAD',
    outcome: null,
    ...overrides,
  }
}

function makeStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size },
    clear() { values.clear() },
    getItem(key) { return values.get(key) ?? null },
    key(index) { return [...values.keys()][index] ?? null },
    removeItem(key) { values.delete(key) },
    setItem(key, value) { values.set(key, String(value)) },
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('follow-up ledger', () => {
  it('leaves an uncertain renewal date empty', () => {
    const analysis = analyze([
      row({ id: 'one', date: '2024-01-10' }),
      row({ id: 'two', date: '2024-03-14' }),
      row({ id: 'three', date: '2024-05-29' }),
    ])
    expect(analysis.findings.find((finding) => finding.category === 'recurring')?.frequency).toBe('irregular')
    expect(inferredDate(analysis, 'three')).toBe('')
  })

  it('projects a high-confidence monthly renewal while preserving month end', () => {
    const analysis = analyze(monthlyRows())
    expect(inferredDate(analysis, 'mar')).toBe('2024-04-30')
  })

  it('projects weekly renewals only from the engine recurring finding', () => {
    const analysis = analyze([
      row({ id: 'one', date: '2024-01-29' }),
      row({ id: 'two', date: '2024-02-05' }),
      row({ id: 'three', date: '2024-02-12' }),
    ])
    expect(inferredDate(analysis, 'three')).toBe('2024-02-19')
  })

  it('uses the non-refunded amount to validate partial and full refunds', () => {
    const partial = analyze(monthlyRows('partial'))
    const partiallyRefunded = partial.entries.find((entry) => entry.id === 'jan')
    expect(partiallyRefunded?.net).toBe(799n)
    expect(validFollowUp(followUp({ potential: 799n, reported: 799n, outcome: 'reduced' }), partiallyRefunded!.net)).toBe(true)
    expect(validFollowUp(followUp({ potential: 800n, reported: 799n, outcome: 'reduced' }), partiallyRefunded!.net)).toBe(false)
    expect(validFollowUp(followUp({ potential: 0n, reported: 0n, outcome: 'kept' }), partiallyRefunded!.net)).toBe(true)

    const full = analyze(monthlyRows('full'))
    const fullyRefunded = full.entries.find((entry) => entry.id === 'jan')
    expect(fullyRefunded?.net).toBe(0n)
    expect(validFollowUp(followUp({ potential: 0n, reported: 0n, outcome: 'kept' }), fullyRefunded!.net)).toBe(false)
    expect(inferredDate(full, 'jan')).toBe('')
  })

  it('counts two actions from different findings only once for the same charge, even after a period change', () => {
    const records = [
      followUp({ key: 'same-charge', potential: 500n, reported: null }),
      followUp({ key: 'same-charge', action: 'change', potential: 300n, reported: 250n, outcome: 'reduced' }),
    ]
    expect(totalsByPeriod(records)).toEqual([
      { currency: 'CAD', period: 'month', potential: 300n, reported: 250n },
    ])
    records.push(followUp({ key: 'same-charge', potential: 100n, period: 'once', reported: 0n, outcome: 'kept' }))
    expect(totalsByPeriod(records)).toEqual([
      { currency: 'CAD', period: 'once', potential: 100n, reported: 0n },
    ])
  })

  it('creates deterministic SHA-256 keys without IDs and distinguishes identical rows', async () => {
    const original = [row({ id: 'transient-1' }), row({ id: 'transient-2' })]
    const importedAgain = [row({ id: 'new-id-1' }), row({ id: 'new-id-2' })]
    const first = await chargeKeys(original)
    const second = await chargeKeys(importedAgain)

    expect(first.get('transient-1')).toMatch(/^[a-f0-9]{64}$/)
    expect(first.get('transient-1')).not.toBe(first.get('transient-2'))
    expect(first.get('transient-1')).toBe(second.get('new-id-1'))
    expect(first.get('transient-2')).toBe(second.get('new-id-2'))
  })

  it('persists only follow-up fields and clears only its own storage key', () => {
    const storage = makeStorage()
    vi.stubGlobal('localStorage', storage)
    storage.setItem('spendsift.rules.v1', '[{"match":"keep"}]')
    storage.setItem('unrelated', 'keep')

    const rowWithPrivateFields = Object.assign(followUp(), { merchant: 'Secret shop', description: 'Private transaction' }) as FollowUp
    writeSaved([rowWithPrivateFields])
    expect(storage.getItem('spendsift.followups.v1')).not.toContain('Secret shop')
    expect(storage.getItem('spendsift.followups.v1')).not.toContain('Private transaction')
    expect(readSaved()).toEqual([followUp()])

    writeSaved([])
    expect(storage.getItem('spendsift.followups.v1')).toBeNull()
    expect(storage.getItem('spendsift.rules.v1')).toBe('[{"match":"keep"}]')
    expect(storage.getItem('unrelated')).toBe('keep')
  })

  it('filters malformed saved records and propagates storage failures', () => {
    const storage = makeStorage()
    vi.stubGlobal('localStorage', storage)
    storage.setItem('spendsift.followups.v1', JSON.stringify([
      { ...followUp(), potential: '1000', reported: null },
      { ...followUp(), potential: '-1', reported: null },
      { ...followUp(), potential: '1000', reported: '0', outcome: null },
    ]))
    expect(readSaved()).toEqual([followUp()])

    vi.stubGlobal('localStorage', {
      getItem() { throw new Error('blocked') },
      removeItem() { throw new Error('blocked') },
      setItem() { throw new Error('blocked') },
    })
    expect(() => readSaved()).toThrow('blocked')
    expect(() => writeSaved([followUp()])).toThrow('blocked')
  })

  it('does not combine currencies or periods and retains null when no result exists', () => {
    expect(totalsByPeriod([
      followUp({ key: 'a', potential: 200n, reported: null }),
      followUp({ key: 'b', potential: 300n, reported: null, currency: 'USD' }),
      followUp({ key: 'c', potential: 400n, reported: 50n, period: 'once', outcome: 'reduced' }),
    ])).toEqual([
      { currency: 'CAD', period: 'month', potential: 200n, reported: null },
      { currency: 'USD', period: 'month', potential: 300n, reported: null },
      { currency: 'CAD', period: 'once', potential: 400n, reported: 50n },
    ])
  })
})
