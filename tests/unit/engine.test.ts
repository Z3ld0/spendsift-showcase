import { describe, expect, it } from 'vitest'
import type { Analysis, Category, Mapping, Row } from '../../src/contracts'
import {
  analyze,
  convertAmount,
  csvCell,
  decimalString,
  mapTable,
  parseAmount,
  parseTable,
  savings,
} from '../../src/engine'

const baseMapping: Mapping = {
  date: 0,
  description: 1,
  amount: 2,
  currency: -1,
  type: -1,
  defaultCurrency: 'CAD',
  dateFormat: '',
  decimal: '.',
  sign: 'positive',
}

function row(overrides: Partial<Row> = {}): Row {
  return {
    id: 'r1',
    date: '2024-01-10',
    description: 'NETFLIX.COM',
    amount: 1299n,
    currency: 'CAD',
    kind: 'expense',
    ...overrides,
  }
}

describe('currency precision', () => {
  it('parses decimal points, decimal commas, grouping, and signs exactly', () => {
    expect(parseAmount('1,234.56', 'CAD', '.')).toBe(123456n)
    expect(parseAmount('-1.234,56', 'EUR', ',')).toBe(-123456n)
    expect(parseAmount('1 234,50', 'EUR', ',')).toBe(123450n)
    expect(parseAmount('12.3456', 'USD', '.')).toBeNull()
    expect(parseAmount('12,34,567.00', 'CAD', '.')).toBeNull()
    expect(parseAmount('1.5', 'JPY', '.')).toBeNull()
    expect(parseAmount('15', 'JPY', '.')).toBe(15n)
  })

  it('formats canonical decimals and converts with half-away-from-zero rounding', () => {
    expect(decimalString(-7n, 'CAD')).toBe('-0.07')
    expect(decimalString(15n, 'JPY')).toBe('15')
    expect(convertAmount(10100n, 'CAD', 'JPY', '1.5')).toBe(152n)
    expect(convertAmount(-10100n, 'CAD', 'JPY', '1.5')).toBe(-152n)
    expect(() => convertAmount(100n, 'CAD', 'USD', '1e2')).toThrow(RangeError)
    expect(() => convertAmount(100n, 'CAD', 'USD', '0')).toThrow(RangeError)
  })
})

describe('table import', () => {
  it('detects a semicolon CSV with BOM, quoted delimiters, and quoted newlines', () => {
    const text = '\uFEFFDate;Description;Amount\r\n2024-01-01;"Café; Québec";"1.234,50"\r\n2024-01-02;"Market\r\nNorth";2,00'
    const parsed = parseTable(text)
    expect(parsed.delimiter).toBe(';')
    expect(parsed.issues).toEqual([])
    expect(parsed.rows).toEqual([
      ['Date', 'Description', 'Amount'],
      ['2024-01-01', 'Café; Québec', '1.234,50'],
      ['2024-01-02', 'Market\r\nNorth', '2,00'],
    ])
  })

  it('keeps ISO dates unambiguous and requires a format for ambiguous month dates', () => {
    const ambiguous = mapTable([['03/04/2024', 'Cafe', '12.00']], baseMapping)
    expect(ambiguous.rows).toEqual([])
    expect(ambiguous.issues).toContainEqual({ line: 1, code: 'date' })

    const iso = mapTable([['2024-04-03', 'Cafe', '12.00']], baseMapping)
    expect(iso.rows[0].date).toBe('2024-04-03')

    const dmy = mapTable([['03/04/2024', 'Cafe', '12.00']], { ...baseMapping, dateFormat: 'DMY' })
    expect(dmy.rows[0].date).toBe('2024-04-03')
  })

  it('only accepts a dollar symbol when an explicit matching default currency is set', () => {
    const withDefault = mapTable([['2024-04-03', 'Cafe', '$12.00']], baseMapping)
    expect(withDefault.rows[0]).toMatchObject({ currency: 'CAD', amount: 1200n })

    const withoutDefault = mapTable([['2024-04-03', 'Cafe', '$12.00']], { ...baseMapping, defaultCurrency: '' })
    expect(withoutDefault.rows).toEqual([])
    expect(withoutDefault.issues).toContainEqual({ line: 1, code: 'currency' })

    const explicitColumn = mapTable([['2024-04-03', 'Cafe', '$12.00', 'USD']], {
      ...baseMapping,
      currency: 3,
      defaultCurrency: '',
    })
    expect(explicitColumn.rows[0]).toMatchObject({ currency: 'USD', amount: 1200n })

    const symbolColumn = mapTable([['2024-04-03', 'Cafe', '$12.00', '$']], {
      ...baseMapping,
      currency: 3,
    })
    expect(symbolColumn.rows[0]).toMatchObject({ currency: 'CAD', amount: 1200n })
  })

  it('uses configured sign conventions and requires evidence for refunds without a type column', () => {
    const negative = mapTable([
      ['2024-04-03', 'Cafe purchase', '-12.00'],
      ['2024-04-04', 'Salary deposit', '900.00'],
      ['2024-04-05', 'Refund Cafe', '3.00'],
      ['2024-04-06', 'Transferencia a Juan', '-50.00'],
    ], { ...baseMapping, sign: 'negative' })
    expect(negative.rows.map((item) => item.kind)).toEqual(['expense', 'income', 'refund', 'transfer'])

    const positive = mapTable([
      ['2024-04-03', 'Cafe purchase', '12.00'],
      ['2024-04-05', 'Refund Cafe', '-3.00'],
    ], { ...baseMapping, sign: 'positive' })
    expect(positive.rows.map((item) => item.kind)).toEqual(['expense', 'refund'])

    const unspecified = mapTable([['2024-04-03', 'Mystery', '-1.00']], { ...baseMapping, sign: '' })
    expect(unspecified.rows).toEqual([])
    expect(unspecified.issues).toContainEqual({ line: 1, code: 'sign' })
  })

  it('uses translated transaction types and reports unknown types', () => {
    const mapping = { ...baseMapping, type: 3, sign: 'type' as const }
    const result = mapTable([
      ['2024-04-03', 'Cafe', '12.00', 'Gasto'],
      ['2024-04-04', 'Remboursement café', '2.00', 'Remboursement'],
      ['2024-04-05', 'Other', '1.00', 'Mystery'],
    ], mapping)
    expect(result.rows.map((item) => item.kind)).toEqual(['expense', 'refund'])
    expect(result.issues).toContainEqual({ line: 3, code: 'type' })
  })
})

describe('analysis', () => {
  it('finds an observed monthly subscription across three months without annualizing it', () => {
    const result = analyze([
      row({ id: 'jan', date: '2024-01-10' }),
      row({ id: 'feb', date: '2024-02-10' }),
      row({ id: 'mar', date: '2024-03-10' }),
    ])
    const recurring = result.findings.find((finding) => finding.category === 'recurring')
    expect(recurring).toMatchObject({
      category: 'recurring',
      frequency: 'monthly',
      periods: ['2024-01', '2024-02', '2024-03'],
      amount: 3897n,
      chargeIds: ['jan', 'feb', 'mar'],
    })
    expect(recurring?.id).not.toContain('Netflix')
    expect(result.totals.CAD).toBe(3897n)
  })

  it('does not assign high recurrence confidence from observations in a single month', () => {
    const result = analyze([
      row({ id: 'one', date: '2024-01-01' }),
      row({ id: 'two', date: '2024-01-08' }),
      row({ id: 'three', date: '2024-01-15' }),
    ])
    const recurring = result.findings.find((finding) => finding.category === 'recurring')
    expect(recurring).toMatchObject({ frequency: 'irregular', confidence: 'low', periods: ['2024-01'] })
  })

  it('links a partial refund in both directions and reduces the original charge net', () => {
    const result = analyze([
      row({ id: 'salary', date: '2024-01-01', description: 'Employer salary', amount: 90000n, kind: 'income' }),
      row({ id: 'charge', date: '2024-01-10', amount: 1000n }),
      row({ id: 'refund', date: '2024-01-14', description: 'REFUND NETFLIX.COM', amount: 300n, kind: 'refund' }),
    ])
    const charge = result.entries.find((entry) => entry.id === 'charge')!
    const refund = result.entries.find((entry) => entry.id === 'refund')!
    expect(charge.links).toEqual(['refund'])
    expect(refund.links).toEqual(['charge'])
    expect(charge.net).toBe(700n)
    expect(refund.net).toBe(0n)
    expect(result.totals.CAD).toBe(700n)
  })

  it('does not mark distinct same-value purchases as duplicates', () => {
    const result = analyze([
      row({ id: 'market', description: 'Market North', amount: 2500n }),
      row({ id: 'cafe', description: 'Cafe South', amount: 2500n }),
      row({ id: 'market-repeat', description: 'Market North', date: '2024-01-11', amount: 2500n }),
    ])
    expect(result.findings.some((finding) => finding.category === 'duplicate')).toBe(false)
  })

  it('marks exact same-day matches as possible duplicates while retaining both charges', () => {
    const result = analyze([
      row({ id: 'first', description: 'Cafe North', amount: 2500n }),
      row({ id: 'second', description: 'Cafe North', amount: 2500n }),
    ])
    const possibleDuplicate = result.findings.find((finding) => finding.category === 'duplicate')
    expect(possibleDuplicate).toMatchObject({
      category: 'duplicate',
      confidence: 'low',
      chargeIds: ['first', 'second'],
      amount: 2500n,
    })
    expect(result.entries).toHaveLength(2)
    expect(result.totals.CAD).toBe(5000n)
  })

  it('keeps CAD, USD, and MXN totals separate and excludes transfers and income', () => {
    const result = analyze([
      row({ id: 'cad', currency: 'CAD', amount: 100n }),
      row({ id: 'usd', currency: 'USD', amount: 200n }),
      row({ id: 'mxn', currency: 'MXN', amount: 300n }),
      row({ id: 'salary', currency: 'CAD', amount: 90000n, kind: 'income' }),
      row({ id: 'transfer', currency: 'USD', amount: 500n, kind: 'transfer' }),
    ])
    expect(result.totals).toEqual({ CAD: 100n, USD: 200n, MXN: 300n })
  })

  it('counts an overlapping charge at most once and excludes protected categories', () => {
    const entry = {
      ...row({ amount: 1000n }),
      merchant: 'Netflix',
      category: 'subscription' as Category,
      net: 1000n,
      links: [],
    }
    const analysis: Analysis = {
      entries: [entry],
      totals: { CAD: 100n },
      findings: [
        { id: 'a', category: 'subscription', currency: 'CAD', chargeIds: ['r1'], confidence: 'high', frequency: null, periods: [], amount: 300n },
        { id: 'b', category: 'recurring', currency: 'CAD', chargeIds: ['r1'], confidence: 'high', frequency: 'monthly', periods: [], amount: 300n },
      ],
    }
    expect(savings(analysis, [{ findingId: 'a', amount: 300n }, { findingId: 'b', amount: 999n }], [])).toEqual({ CAD: 300n })
    expect(savings(analysis, [{ findingId: 'a', amount: 300n }], ['subscription'])).toEqual({})
  })

  it('derives low-spend labels from the observed first quartile per currency', () => {
    const result = analyze([
      row({ id: 'low', description: 'Local store', amount: 100n }),
      row({ id: 'mid1', description: 'Book store', amount: 200n }),
      row({ id: 'mid2', description: 'Plant shop', amount: 300n }),
      row({ id: 'high', description: 'Hardware store', amount: 400n }),
    ])
    expect(result.entries.find((entry) => entry.id === 'low')?.category).toBe('small')
    expect(result.entries.find((entry) => entry.id === 'high')?.category).toBe('other')
    expect(result.entries.find((entry) => entry.id === 'low')?.merchant).toBe('Local store')
  })
})

describe('CSV output', () => {
  it('escapes cells and neutralizes spreadsheet formulas', () => {
    expect(csvCell('hello, "world"')).toBe('"hello, ""world"""')
    expect(csvCell('=1+1')).toBe("'=1+1")
    expect(csvCell('  @SUM(A1:A2)')).toBe("'  @SUM(A1:A2)")
    expect(csvCell('-42')).toBe("'-42")
    expect(csvCell('line 1\nline 2')).toBe('"line 1\nline 2"')
  })
})
