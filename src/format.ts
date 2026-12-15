import type { Locale } from './contracts'
import { digits } from './currencies'

export const decimalFor = (locale:Locale) => locale === 'fr-CA' ? ',' : '.'
const moneyFormats = new Map<string,Intl.NumberFormat>()
export function moneyParts(amount:bigint, currency:string, locale:Locale):string {
  const key = locale + currency
  const d = digits(currency)
  if (!moneyFormats.has(key)) moneyFormats.set(key,new Intl.NumberFormat(locale,{
    style:'currency', currency, currencyDisplay:'narrowSymbol', minimumFractionDigits:d,maximumFractionDigits:d,
  }))
  const scale = 10n ** BigInt(d)
  const magnitude = amount < 0n ? -amount : amount
  const fraction = (magnitude % scale).toString().padStart(d,'0')
  return (amount < 0n ? '−' : '') + moneyFormats.get(key)!.formatToParts(magnitude / scale)
    .map(part => part.type === 'fraction' ? fraction : part.type === 'currency' && part.value === currency ? '' : part.value)
    .join('').trim()
}
export function money(amount:bigint,currency:string,locale:Locale) {
  return moneyParts(amount,currency,locale) + '\u00a0' + currency
}
export function dateLabel(date:string,locale:Locale) {
  return new Intl.DateTimeFormat(locale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z'))
}
export function today() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset()*60000).toISOString().slice(0,10)
}
export function preferred(languages:readonly string[]):Locale {
  for(const lang of languages) {
    const key=lang.toLowerCase().split('-')[0]
    if (key === 'es') return 'es-MX'
    if (key === 'fr') return 'fr-CA'
    if (key === 'en') return 'en-CA'
  }
  return 'en-CA'
}
