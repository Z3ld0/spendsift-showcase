import type { Dispatch, SetStateAction } from 'react'
import type { BackupData } from './backup/vault'

export type Locale = 'en-CA' | 'es-MX' | 'fr-CA'
export type Kind = 'expense' | 'refund' | 'transfer' | 'income'
export type Category = 'subscription' | 'delivery' | 'fee' | 'small' | 'other'
export type Row = {id:string, date:string, description:string, amount:bigint, currency:string, kind:Kind}
export type Rule = {match:string, merchant:string, category:Category, patternHash?:string, patternLength?:number, autoMerchant?:boolean}
export type Entry = Row & {merchant:string, category:Category, net:bigint, links:string[]}
export type Finding = {
  id:string, category:Category|'duplicate'|'recurring', currency:string,
  chargeIds:string[], confidence:'low'|'medium'|'high',
  frequency:'weekly'|'monthly'|'irregular'|null, periods:string[], amount:bigint
}
export type Analysis = {entries:Entry[], findings:Finding[], totals:Record<string,bigint>}
export type Cut = {findingId:string, amount:bigint}
export type Mapping = {
  date:number, description:number, amount:number, currency:number, type:number,
  defaultCurrency:string, dateFormat:'YMD'|'DMY'|'MDY'|'', decimal:'.'|',', sign:'negative'|'positive'|'type'|''
}
export type Issue = {line:number, code:'date'|'amount'|'description'|'currency'|'type'|'sign'|'columns'|'csv'}
export type Summary = {totals:Record<string,bigint>,savings:Record<string,bigint>,count:number}
export type Conversion = {from:string,to:string,rate:string,date:string,source:string}
export type DashboardProps = {
  backup:boolean,restored:BackupData,setRestored:Dispatch<SetStateAction<BackupData>>,
  locale:Locale,rows:Row[],currency:string,onSummary:(s:Summary)=>void,
  demo:boolean,history:boolean,onHistory:()=>void,
  panel:'plan'|'export'|null,onClose:()=>void,onAdd:()=>void,conversions:Conversion[]
}
