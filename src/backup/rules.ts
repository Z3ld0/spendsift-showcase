import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { Rule, Row } from '../contracts'

export function normalize(value:string):string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ')
}

const encoder=new TextEncoder()
const digest=(text:string)=>bytesToHex(sha256(encoder.encode(text)))

/** Match a restored substring without saving the original statement text. */
export function matchesRule(normalized:string,rule:Rule){
  if(rule.patternHash&&rule.patternLength){
    const length=rule.patternLength
    for(let start=0;start+length<=normalized.length;start++){
      if(digest(normalized.slice(start,start+length))===rule.patternHash)return true
    }
    return false
  }
  const pattern=normalize(rule.match)
  return Boolean(pattern)&&normalized.includes(pattern)
}

export function prepareRules(rules:Rule[],rows:Row[]):Rule[]{
  const concepts=[...new Set(rows.map(row=>normalize(row.description)).filter(Boolean))]
  return rules.map(rule=>{
    const pattern=normalize(rule.match)
    const alias=normalize(rule.merchant)
    // An automatically filled merchant can itself contain the raw bank label.
    const copied=rule.autoMerchant||concepts.some(text=>(' '+alias+' ').includes(' '+text+' '))
    if(!pattern&&!rule.patternHash)throw new Error('Invalid rule')
    return {
      match:'', category:rule.category, merchant:copied?'':rule.merchant.trim(),
      patternHash:rule.patternHash??digest(pattern), patternLength:rule.patternLength??pattern.length,
    }
  })
}
