import list from './iso4217.json'
import type { Locale } from './contracts'

export const published = list.published
export const popular = ['CAD', 'USD', 'MXN', 'EUR']
export const codes = Object.keys(list.units)

export function isCurrency(code:string):boolean {
  return Object.hasOwn(list.units,code)
}
export function digits(code:string):number {
  if (!isCurrency(code)) throw new RangeError(code)
  return list.units[code as keyof typeof list.units]
}

// Older CLDR releases return the code for these currencies.
const names:Record<string,Record<Locale,string>> = {
  VED:{'en-CA':'Venezuelan bolívar (VED)','es-MX':'bolívar venezolano (VED)','fr-CA':'bolivar vénézuélien (VED)'},
  ZWG:{'en-CA':'Zimbabwe Gold','es-MX':'oro de Zimbabue','fr-CA':'or du Zimbabwe'},
  XCG:{'en-CA':'Caribbean guilder','es-MX':'florín caribeño','fr-CA':'florin des Caraïbes'},
  SLE:{'en-CA':'Sierra Leonean leone','es-MX':'leona de Sierra Leona','fr-CA':'leone sierra-léonais'},
}
const translators = new Map<Locale,Intl.DisplayNames>()
export function currencyName(code:string,locale:Locale):string {
  if (!translators.has(locale)) translators.set(locale,new Intl.DisplayNames(locale,{type:'currency'}))
  const label = translators.get(locale)?.of(code)
  return label && label !== code ? label : names[code]?.[locale] ?? code
}
