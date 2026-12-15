import { matchesRule, normalize } from '../backup/rules'
import Papa from 'papaparse'
import { digits, isCurrency } from '../currencies'
import type {
  Analysis,
  Category,
  Cut,
  Entry,
  Finding,
  Issue,
  Kind,
  Mapping,
  Row,
  Rule,
} from '../contracts'

const MINUTE_GROUP = /[\u00a0\u202f ]/g
const CURRENCY_CODE = /^[A-Z]{3}$/

function currencyCode(value: string): string | null {
  const code = value.trim().toUpperCase()
  return CURRENCY_CODE.test(code) && isCurrency(code) ? code : null
}

function scaleFor(currency: string): bigint | null {
  const code = currencyCode(currency)
  if (!code) return null
  const precision = digits(code)
  if (!Number.isInteger(precision) || precision < 0) return null
  return 10n ** BigInt(precision)
}

function groupedIntegerPattern(groupSeparator: string): string {
  const escaped = groupSeparator.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return `(?:\\d+|\\d{1,3}(?:${escaped}\\d{3})+|\\d{1,3}(?: \\d{3})+)`
}

/** Parse a currency amount into integer minor units without using floating point. */
export function parseAmount(text: string, currency: string, decimal: '.' | ','): bigint | null {
  const scale = scaleFor(currency)
  if (scale === null) return null
  const precision = digits(currencyCode(currency)!)
  let source = text.trim().replace(MINUTE_GROUP, ' ')
  if (!source) return null

  let sign = 1n
  if (source.startsWith('-') || source.startsWith('+')) {
    if (source[0] === '-') sign = -1n
    source = source.slice(1)
  }
  if (!source || /[+-]/.test(source)) return null

  const groupSeparator = decimal === '.' ? ',' : '.'
  const integerPattern = groupedIntegerPattern(groupSeparator)
  const fraction = decimal === '.' ? '\\.' : ','
  const matcher = new RegExp(`^(${integerPattern})(?:${fraction}(\\d+))?$`)
  const match = matcher.exec(source)
  if (!match) return null

  const fractionDigits = match[2] ?? ''
  if (fractionDigits.length > precision) return null
  const integerDigits = match[1].replace(/[,. ]/g, '')
  const paddedFraction = fractionDigits.padEnd(precision, '0')
  const units = BigInt(integerDigits) * scale + (paddedFraction ? BigInt(paddedFraction) : 0n)
  return units * sign
}

/** Return a stable, ungrouped decimal representation with the currency's full precision. */
export function decimalString(amount: bigint, currency: string): string {
  const scale = scaleFor(currency)
  if (scale === null) throw new RangeError(`Unsupported currency: ${currency}`)
  const precision = digits(currencyCode(currency)!)
  const negative = amount < 0n
  const absolute = negative ? -amount : amount
  const whole = absolute / scale
  if (precision === 0) return `${negative ? '-' : ''}${whole}`
  const fraction = (absolute % scale).toString().padStart(precision, '0')
  return `${negative ? '-' : ''}${whole}.${fraction}`
}

function parseCanonicalRate(rate: string): { numerator: bigint; denominator: bigint } | null {
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(rate)) return null
  const [whole, fraction = ''] = rate.split('.')
  const numerator = BigInt(`${whole}${fraction}`)
  if (numerator <= 0n) return null
  return { numerator, denominator: 10n ** BigInt(fraction.length) }
}

/** Convert minor units using an exact decimal rate and round half away from zero. */
export function convertAmount(amount: bigint, from: string, to: string, rate: string): bigint {
  const fromScale = scaleFor(from)
  const toScale = scaleFor(to)
  const parsedRate = parseCanonicalRate(rate)
  if (fromScale === null) throw new RangeError(`Unsupported currency: ${from}`)
  if (toScale === null) throw new RangeError(`Unsupported currency: ${to}`)
  if (parsedRate === null) throw new RangeError(`Invalid positive decimal rate: ${rate}`)

  const numerator = amount * parsedRate.numerator * toScale
  const denominator = parsedRate.denominator * fromScale
  const absoluteNumerator = numerator < 0n ? -numerator : numerator
  const rounded = (absoluteNumerator * 2n + denominator) / (2n * denominator)
  return numerator < 0n ? -rounded : rounded
}

function includesPhrase(text: string, phrase: string): boolean {
  const normalizedPhrase = normalize(phrase)
  return !!normalizedPhrase && ` ${text} `.includes(` ${normalizedPhrase} `)
}

function opaqueId(value: string): string {
  let first = 0x811c9dc5
  let second = 0x9e3779b9
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    first = Math.imul(first ^ code, 0x01000193)
    second = Math.imul(second ^ code, 0x85ebca6b)
  }
  return `${(first >>> 0).toString(36)}${(second >>> 0).toString(36)}`
}

type MerchantMatch = { merchant: string; category: Category } | null

const KNOWN_MERCHANTS: Array<{ patterns: string[]; merchant: string; category: Category }> = [
  { patterns: ['uber eats', 'ubereats'], merchant: 'Uber Eats', category: 'delivery' },
  { patterns: ['doordash'], merchant: 'DoorDash', category: 'delivery' },
  { patterns: ['skip the dishes'], merchant: 'SkipTheDishes', category: 'delivery' },
  { patterns: ['foodpanda'], merchant: 'foodpanda', category: 'delivery' },
  { patterns: ['rappi'], merchant: 'Rappi', category: 'delivery' },
  { patterns: ['deliveroo'], merchant: 'Deliveroo', category: 'delivery' },
  { patterns: ['just eat'], merchant: 'Just Eat', category: 'delivery' },
  { patterns: ['grubhub'], merchant: 'Grubhub', category: 'delivery' },
  { patterns: ['instacart'], merchant: 'Instacart', category: 'delivery' },
  { patterns: ['netflix'], merchant: 'Netflix', category: 'subscription' },
  { patterns: ['spotify'], merchant: 'Spotify', category: 'subscription' },
  { patterns: ['disney plus', 'disneyplus'], merchant: 'Disney+', category: 'subscription' },
  { patterns: ['amazon prime', 'prime video'], merchant: 'Amazon Prime', category: 'subscription' },
  { patterns: ['apple music'], merchant: 'Apple Music', category: 'subscription' },
  { patterns: ['icloud'], merchant: 'iCloud', category: 'subscription' },
  { patterns: ['youtube premium'], merchant: 'YouTube Premium', category: 'subscription' },
  { patterns: ['crunchyroll'], merchant: 'Crunchyroll', category: 'subscription' },
  { patterns: ['adobe creative', 'adobe.com'], merchant: 'Adobe', category: 'subscription' },
  { patterns: ['microsoft 365', 'office 365'], merchant: 'Microsoft 365', category: 'subscription' },
  { patterns: ['crave'], merchant: 'Crave', category: 'subscription' },
  { patterns: ['hbo max', 'max subscription'], merchant: 'Max', category: 'subscription' },
  { patterns: ['paramount plus'], merchant: 'Paramount+', category: 'subscription' },
  { patterns: ['uber'], merchant: 'Uber', category: 'other' },
]

const MERCHANT_NOISE = new Set([
  'pos', 'debit', 'credit', 'card', 'purchase', 'payment', 'transaction', 'transactions', 'txn',
  'online', 'interac', 'visa', 'mastercard', 'terminal', 'reference', 'ref', 'authorization',
  'autorizacion', 'compra', 'gasto', 'depense', 'debit', 'refund', 'reembolso', 'devolucion',
  'remboursement', 'credit', 'transfer', 'transferencia', 'virement', 'deposit', 'deposito',
  'abono', 'income', 'expense', 'withdrawal', 'retrait', 'com', 'ca', 'mx', 'www',
])

function ruleMatch(description: string, rules: Rule[]): MerchantMatch {
  const normalizedDescription = normalize(description)
  for (const rule of rules) {
    if (matchesRule(normalizedDescription,rule)) {
      const merchant=rule.merchant.trim() || rule.match.trim() || describeMerchant(description,[]).merchant
      return {merchant,category:rule.category}
    }
  }
  return null
}

function describeMerchant(description: string, rules: Rule[]): { merchant: string; category: Category } {
  const fromRule = ruleMatch(description, rules)
  if (fromRule) return fromRule

  const normalizedDescription = normalize(description)
  for (const known of KNOWN_MERCHANTS) {
    if (known.patterns.some((pattern) => includesPhrase(normalizedDescription, pattern))) {
      return { merchant: known.merchant, category: known.category }
    }
  }

  const feeTerms = ['fee', 'fees', 'service charge', 'bank charge', 'commission', 'comision', 'frais', 'overdraft', 'atm charge', 'interest charge']
  const category: Category = feeTerms.some((term) => includesPhrase(normalizedDescription, term))
    ? 'fee'
    : ['delivery', 'livraison', 'entrega', 'envio'].some((term) => includesPhrase(normalizedDescription, term))
      ? 'delivery'
      : ['subscription', 'membership', 'suscripcion', 'abonnement', 'mensualite'].some((term) => includesPhrase(normalizedDescription, term))
        ? 'subscription'
        : 'other'

  const tokens = description.trim().split(/\s+/u).filter((token) => {
    const normalizedToken = normalize(token)
    const words = normalizedToken.split(' ').filter(Boolean)
    if (!normalizedToken || /^[#\d./-]+$/.test(token) || words.every((word) => MERCHANT_NOISE.has(word))) return false
    return true
  })
  const merchant = tokens.join(' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || description.trim()
  return { merchant, category }
}

function parseDate(text: string, format: Mapping['dateFormat']): string | null {
  const value = text.trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))

  if (!format) return null
  const separated = /^(\d{1,4})([./-])(\d{1,2})\2(\d{1,4})$/.exec(value)
  if (!separated) return null
  const first = Number(separated[1])
  const second = Number(separated[3])
  const third = Number(separated[4])
  let year: number
  let month: number
  let day: number
  if (format === 'YMD') {
    if (separated[1].length !== 4) return null
    year = first
    month = second
    day = third
  } else {
    if (separated[4].length !== 4) return null
    year = third
    month = format === 'MDY' ? first : second
    day = format === 'MDY' ? second : first
  }
  return validDate(year, month, day)
}

function validDate(year: number, month: number, day: number): string | null {
  if (year < 1 || month < 1 || month > 12 || day < 1) return null
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

type TypeMatch = Kind | null

function parseKind(text: string): TypeMatch {
  const value = normalize(text)
  const tokens = ` ${value} `
  if (['refund', 'reimbursement', 'reembolso', 'devolucion', 'remboursement', 'retour'].some((term) => tokens.includes(` ${normalize(term)} `))) return 'refund'
  if (['transfer', 'transferencia', 'traspaso', 'virement', 'transfert', 'interac e transfer'].some((term) => tokens.includes(` ${normalize(term)} `))) return 'transfer'
  if (['expense', 'debit', 'purchase', 'charge', 'gasto', 'egreso', 'compra', 'depense', 'debit'].some((term) => tokens.includes(` ${normalize(term)} `))) return 'expense'
  if (['income', 'deposit', 'salary', 'paycheck', 'ingreso', 'abono', 'revenu', 'salaire', 'paie', 'credit'].some((term) => tokens.includes(` ${normalize(term)} `))) return 'income'
  return null
}

function pushIssue(issues: Issue[], line: number, code: Issue['code']): void {
  // Rows are validated consecutively. Avoid rescanning the entire file for each issue.
  for (let i = issues.length - 1; i >= 0 && issues[i].line === line; i--) {
    if (issues[i].code === code) return
  }
  issues.push({ line, code })
}

export function parseTable(text: string, delimiter?: string): { rows: string[][]; delimiter: string; issues: Issue[] } {
  const cleanText = text.replace(/^\uFEFF/, '')
  const parsed = Papa.parse<string[]>(cleanText, {
    delimiter,
    header: false,
    dynamicTyping: false,
    skipEmptyLines: 'greedy',
  })
  const issues: Issue[] = []
  for (const error of parsed.errors) {
    const line = Math.max(1, (error.row ?? 0) + 1)
    pushIssue(issues, line, 'csv')
  }
  return {
    rows: parsed.data as string[][],
    delimiter: parsed.meta.delimiter || delimiter || ',',
    issues,
  }
}

function readCell(row: string[], index: number): string {
  return index >= 0 ? (row[index] ?? '').trim() : ''
}

function inferSignedKind(amount: bigint, sign: Mapping['sign'], description: string): Kind | null {
  if (amount === 0n) return null
  const descriptionKind = parseKind(description)
  if (descriptionKind === 'refund' || descriptionKind === 'transfer' || descriptionKind === 'income') return descriptionKind
  if (sign === 'negative') {
    if (amount < 0n) return 'expense'
    return 'income'
  }
  if (sign === 'positive') {
    if (amount > 0n) return 'expense'
    return 'income'
  }
  return descriptionKind
}

export function mapTable(rows: string[][], mapping: Mapping): { rows: Row[]; issues: Issue[] } {
  const mapped: Row[] = []
  const issues: Issue[] = []
  const required = [mapping.date, mapping.description, mapping.amount]
  const mappedColumns = [mapping.date, mapping.description, mapping.amount, mapping.currency, mapping.type]
    .filter((index) => index >= 0)
  const hasRequiredMapping = required.every((index) => Number.isInteger(index) && index >= 0) &&
    new Set(mappedColumns).size === mappedColumns.length

  rows.forEach((cells, index) => {
    const line = index + 1
    if (cells.every((cell) => !cell.trim())) return
    if (!hasRequiredMapping || required.some((column) => column >= cells.length)) {
      pushIssue(issues, line, 'columns')
      return
    }
    if (mapping.currency < -1 || mapping.type < -1 ||
      (mapping.currency >= cells.length && mapping.currency >= 0) ||
      (mapping.type >= cells.length && mapping.type >= 0)) {
      pushIssue(issues, line, 'columns')
      return
    }
    if (mapping.sign === 'type' && mapping.type < 0) {
      pushIssue(issues, line, 'columns')
      return
    }

    const date = parseDate(readCell(cells, mapping.date), mapping.dateFormat)
    const description = readCell(cells, mapping.description)
    if (!date) pushIssue(issues, line, 'date')
    if (!description) pushIssue(issues, line, 'description')

    const rowCurrencyText = mapping.currency >= 0 ? readCell(cells, mapping.currency) : ''
    const rowCurrencyCode = currencyCode(rowCurrencyText)
    const currencySymbolCell = /^\$+$/.test(rowCurrencyText)
    const chosenCurrency = rowCurrencyCode || ((!rowCurrencyText || currencySymbolCell) ? mapping.defaultCurrency : '')
    const currency = currencyCode(chosenCurrency)
    if (!currency) pushIssue(issues, line, 'currency')

    let amountText = readCell(cells, mapping.amount)
    if (amountText.includes('$')) {
      if (!rowCurrencyText && (!mapping.defaultCurrency || !currencyCode(mapping.defaultCurrency))) {
        pushIssue(issues, line, 'currency')
      } else {
        amountText = amountText.replace(/\$/g, '').trim()
      }
    }
    const amount = currency ? parseAmount(amountText, currency, mapping.decimal) : null
    if (amount === null) pushIssue(issues, line, 'amount')

    let kind: Kind | null = null
    if (mapping.type >= 0) {
      if (mapping.type >= cells.length) {
        pushIssue(issues, line, 'columns')
      } else {
        const typeText = readCell(cells, mapping.type)
        kind = typeText ? parseKind(typeText) : null
        if (typeText && !kind) pushIssue(issues, line, 'type')
        if (!typeText && mapping.sign !== 'type' && amount !== null) kind = inferSignedKind(amount, mapping.sign, description)
        if (!typeText && kind === null) pushIssue(issues, line, mapping.sign === 'positive' || mapping.sign === 'negative' ? 'sign' : 'type')
      }
    } else if (amount !== null) {
      kind = inferSignedKind(amount, mapping.sign, description)
      if (kind === null) pushIssue(issues, line, 'sign')
    }

    const lineIssues = issues.at(-1)?.line === line
    if (lineIssues || !date || !description || !currency || amount === null || !kind) return
    mapped.push({
      id: `row-${line}`,
      date,
      description,
      amount: amount < 0n ? -amount : amount,
      currency,
      kind,
    })
  })
  return { rows: mapped, issues }
}

function monthNumber(date: string): number {
  const [year, month] = date.slice(0, 7).split('-').map(Number)
  return year * 12 + month
}

function daysBetween(first: string, second: string): number {
  const a = Date.parse(`${first}T00:00:00Z`)
  const b = Date.parse(`${second}T00:00:00Z`)
  return Math.round((b - a) / 86_400_000)
}

function firstQuartile(values: bigint[]): bigint | null {
  // Interpolate the observed lower quartile. Only rows below it receive the data-derived "small" label.
  if (values.length < 2) return null
  const sorted = [...values].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
  const numerator = BigInt(sorted.length - 1)
  const lowerIndex = Number(numerator / 4n)
  const remainder = numerator % 4n
  const lower = sorted[lowerIndex]
  const upper = sorted[Math.min(lowerIndex + 1, sorted.length - 1)]
  return lower + ((upper - lower) * remainder) / 4n
}

function categoryFindings(entries: Entry[]): Finding[] {
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) {
    if (entry.kind !== 'expense' || entry.net <= 0n) continue
    const key = `${entry.category}\u0000${entry.currency}`
    const group = groups.get(key) ?? []
    group.push(entry)
    groups.set(key, group)
  }
  return [...groups.entries()].map(([key, group]) => {
    const [category, currency] = key.split('\u0000') as [Category, string]
    const sorted = [...group].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    return {
      id: `category:${category}:${currency}`,
      category,
      currency,
      chargeIds: sorted.map((entry) => entry.id),
      confidence: category === 'other' ? 'low' : 'medium',
      frequency: null,
      periods: [...new Set(sorted.map((entry) => entry.date.slice(0, 7)))].sort(),
      amount: sorted.reduce((sum, entry) => sum + entry.net, 0n),
    }
  })
}

function recurringFindings(entries: Entry[]): Finding[] {
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) {
    if (entry.kind !== 'expense' || entry.net <= 0n) continue
    const key = `${normalize(entry.merchant)}\u0000${entry.currency}`
    const group = groups.get(key) ?? []
    group.push(entry)
    groups.set(key, group)
  }

  const findings: Finding[] = []
  for (const [key, unsorted] of groups) {
    if (unsorted.length < 3) continue
    const entriesInGroup = [...unsorted].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    const [merchantKey, currency] = key.split('\u0000')
    const distinctDates = [...new Set(entriesInGroup.map((entry) => entry.date))]
    if (distinctDates.length < 3) continue

    const dayGaps = distinctDates.slice(1).map((date, index) => daysBetween(distinctDates[index], date))
    const monthGaps = distinctDates.slice(1).map((date, index) => monthNumber(date) - monthNumber(distinctDates[index]))
    const distinctMonths = [...new Set(entriesInGroup.map((entry) => entry.date.slice(0, 7)))].sort()
    const sequentialMonths = distinctMonths.length >= 3 && distinctMonths.every((period, index) => index === 0 || monthNumber(`${period}-01`) - monthNumber(`${distinctMonths[index - 1]}-01`) === 1)

    let frequency: Finding['frequency'] = 'irregular'
    let confidence: Finding['confidence'] = 'low'
    if (distinctMonths.length >= 2 && dayGaps.length >= 2 && dayGaps.every((gap) => gap === 7)) {
      frequency = 'weekly'
      confidence = 'high'
    } else if (sequentialMonths && monthGaps.length >= 2 && monthGaps.every((gap) => gap === 1)) {
      frequency = 'monthly'
      confidence = 'high'
    }

    findings.push({
      id: `recurring:${opaqueId(`${merchantKey}\u0000${currency}`)}`,
      category: 'recurring',
      currency,
      chargeIds: entriesInGroup.map((entry) => entry.id),
      confidence,
      frequency,
      periods: distinctMonths,
      amount: entriesInGroup.reduce((sum, entry) => sum + entry.net, 0n),
    })
  }
  return findings
}

function duplicateFindings(entries: Entry[]): Finding[] {
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) {
    if (entry.kind !== 'expense' || entry.net <= 0n) continue
    const key = [entry.date, entry.currency, entry.amount.toString(), normalize(entry.description)].join('\u0000')
    const group = groups.get(key) ?? []
    group.push(entry)
    groups.set(key, group)
  }
  const findings: Finding[] = []
  for (const [key, group] of groups) {
    if (group.length < 2) continue
    const sorted = [...group].sort((a, b) => a.id.localeCompare(b.id))
    const first = sorted[0]
    const currency = first.currency
    findings.push({
      id: `duplicate:${opaqueId(key)}`,
      category: 'duplicate',
      currency,
      chargeIds: sorted.map((entry) => entry.id),
      confidence: 'low',
      frequency: null,
      periods: [first.date.slice(0, 7)],
      amount: first.amount * BigInt(sorted.length - 1),
    })
  }
  return findings
}

export function analyze(rows: Row[], rules: Rule[] = []): Analysis {
  const descriptions = rows.map((row) => describeMerchant(row.description, rules))
  const links = new Map<string, Set<string>>()
  const refundedByExpense = new Map<string, bigint>()
  const expenses = rows.flatMap((row, index) => row.kind === 'expense'
    ? [{ row, merchant: descriptions[index].merchant }]
    : [])
  const refunds = rows.flatMap((row, index) => row.kind === 'refund'
    ? [{ row, merchant: descriptions[index].merchant }]
    : []).sort((a, b) => a.row.date.localeCompare(b.row.date) || a.row.id.localeCompare(b.row.id))
  const remaining = new Map(expenses.map(({ row }) => [row.id, row.amount]))

  for (const refund of refunds) {
    const refundMerchant = normalize(refund.merchant)
    const candidates = expenses.filter(({ row, merchant }) =>
      row.currency === refund.row.currency &&
      row.date <= refund.row.date &&
      normalize(merchant) === refundMerchant &&
      (remaining.get(row.id) ?? 0n) >= refund.row.amount,
    )
    if (candidates.length !== 1) continue
    const charge = candidates[0].row
    const available = remaining.get(charge.id) ?? 0n
    remaining.set(charge.id, available - refund.row.amount)
    refundedByExpense.set(charge.id, (refundedByExpense.get(charge.id) ?? 0n) + refund.row.amount)
    const chargeLinks = links.get(charge.id) ?? new Set<string>()
    chargeLinks.add(refund.row.id)
    links.set(charge.id, chargeLinks)
    const refundLinks = links.get(refund.row.id) ?? new Set<string>()
    refundLinks.add(charge.id)
    links.set(refund.row.id, refundLinks)
  }

  const entries: Entry[] = rows.map((row, index) => {
    const { merchant, category } = descriptions[index]
    const linkedRefunds = refundedByExpense.get(row.id) ?? 0n
    const net = row.kind === 'expense' ? row.amount - linkedRefunds : 0n
    return {
      ...row,
      merchant,
      category,
      net,
      links: [...(links.get(row.id) ?? [])].sort(),
    }
  })

  const expenseValuesByCurrency = new Map<string, bigint[]>()
  for (const entry of entries) {
    if (entry.kind !== 'expense') continue
    const values = expenseValuesByCurrency.get(entry.currency) ?? []
    values.push(entry.amount)
    expenseValuesByCurrency.set(entry.currency, values)
  }
  const thresholds = new Map<string, bigint | null>()
  for (const [currency, values] of expenseValuesByCurrency) thresholds.set(currency, firstQuartile(values))
  for (const entry of entries) {
    if (entry.kind !== 'expense' || entry.category !== 'other') continue
    const threshold = thresholds.get(entry.currency)
    if (threshold !== null && threshold !== undefined && entry.amount < threshold) entry.category = 'small'
  }

  const totals: Record<string, bigint> = {}
  for (const entry of entries) {
    if (!(entry.currency in totals)) totals[entry.currency] = 0n
    if (entry.kind === 'expense') totals[entry.currency] += entry.net
  }

  const findings = [
    ...categoryFindings(entries),
    ...recurringFindings(entries),
    ...duplicateFindings(entries),
  ]
  // Surface specific patterns before the catch-all review group.
  const order:Finding['category'][]=['delivery','subscription','small','fee','recurring','duplicate','other']
  findings.sort((a,b)=>order.indexOf(a.category)-order.indexOf(b.category)||a.currency.localeCompare(b.currency))
  return { entries, findings, totals }
}

export function savings(analysis: Analysis, cuts: Cut[], protectedCategories: Category[]): Record<string, bigint> {
  const byId = new Map(analysis.entries.map((entry) => [entry.id, entry]))
  const findings = new Map(analysis.findings.map((finding) => [finding.id, finding]))
  const totals: Record<string, bigint> = {}
  const savedByCharge = new Map<string, bigint>()

  for (const cut of cuts) {
    if (cut.amount <= 0n) continue
    const finding = findings.get(cut.findingId)
    if (!finding) continue
    let remainingCut = cut.amount < finding.amount ? cut.amount : finding.amount
    const chargeIds = [...new Set(finding.chargeIds)].sort((a, b) => {
      const left = byId.get(a)
      const right = byId.get(b)
      return (left?.date ?? '').localeCompare(right?.date ?? '') || a.localeCompare(b)
    })
    const candidateSavings = new Map<string, bigint>()
    for (const id of chargeIds) {
      if (remainingCut <= 0n) break
      const entry = byId.get(id)
      if (!entry || entry.kind !== 'expense' || protectedCategories.includes(entry.category) || entry.net <= 0n) continue
      const available = entry.net
      const allocation = remainingCut < available ? remainingCut : available
      candidateSavings.set(id, allocation)
      remainingCut -= allocation
    }
    for (const [id, allocation] of candidateSavings) {
      const current = savedByCharge.get(id) ?? 0n
      // Overlapping plans may refer to the same charge. Keep the largest plan for that charge.
      if (allocation > current) savedByCharge.set(id, allocation)
    }
  }

  for (const [id, amount] of savedByCharge) {
    const entry = byId.get(id)
    if (!entry) continue
    totals[entry.currency] = (totals[entry.currency] ?? 0n) + amount
  }
  return totals
}

export function csvCell(value: string): string {
  const source = String(value)
  const firstVisible = source.replace(/^[\s\uFEFF]+/, '')
  const neutralized = /^[=+\-@]/.test(firstVisible) || /^[\t\r]/.test(source)
    ? `'${source}`
    : source
  const escaped = neutralized.replace(/"/g, '""')
  return /[",\r\n]/.test(neutralized) ? `"${escaped}"` : escaped
}
