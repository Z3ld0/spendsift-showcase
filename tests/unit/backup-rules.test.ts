import { describe, it, expect } from 'vitest'
import type { Row, Rule } from '../../src/contracts'
import { prepareRules } from '../../src/backup/rules'
import { encryptBackup, decryptBackup } from '../../src/backup/vault'
import { analyze } from '../../src/engine'

const row:Row = {id:'original',date:'2024-02-23',amount:851n,currency:'CAD',kind:'expense',description:'PRÉLÈVEMENT CINÉ-ÉTOILE #147'}
const rule:Rule = {match:'ciné étoile',merchant:'Cinéma du quartier',category:'subscription'}

describe('private matching rules',()=>{
  it('preserves custom aliases and substring matching through encryption, without the CSV text',async()=>{
    const rules=prepareRules([rule],[row])
    const backup=await encryptBackup({rules},'phrase de passe')
    const restored=await decryptBackup(backup,'phrase de passe')
    expect(JSON.stringify(restored)).not.toMatch(/prélèvement|étoile|description|original/i)
    expect(restored.rules?.[0]).toMatchObject({match:'',merchant:rule.merchant,category:rule.category})
    expect(analyze([row],restored.rules).entries).toEqual(analyze([row],[rule]).entries)
    expect(prepareRules(restored.rules!,[])).toEqual(rules)
    const other={...row,description:'Payment to Cinema Nouveau'}
    expect(analyze([other],restored.rules).entries[0].merchant).not.toBe(rule.merchant)
  })
  it('removes the bank label from both automatically filled fields and still applies the category',()=>{
    const rules=prepareRules([{match:row.description,merchant:row.description,category:'fee'}],[row])
    expect(rules[0]).toMatchObject({match:'',merchant:''})
    expect(JSON.stringify(rules)).not.toMatch(/ciné|étoile|prélèvement|original|description/i)
    expect(analyze([row],rules).entries[0].category).toBe('fee')
    expect(row.description).toBe('PRÉLÈVEMENT CINÉ-ÉTOILE #147')
  })
  it('excludes automatically extracted fragments and keeps a distinct alias chosen by the user',()=>{
    const [automatic,manual]=prepareRules([
      {...rule,merchant:'PRÉLÈVEMENT 147',autoMerchant:true},
      {...rule,merchant:'Ciné Étoile',autoMerchant:false}
    ],[row])
    expect(automatic.merchant).toBe('')
    expect(manual.merchant).toBe('Ciné Étoile')
  })
})
