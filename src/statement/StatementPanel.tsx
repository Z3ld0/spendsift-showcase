import { ArrowRight, CheckCircle, FileCsv, Info, MagnifyingGlass } from '@phosphor-icons/react'
import { useState } from 'react'
import Add from '../Add'
import { Modal } from '../Dialogs'
import { normalize } from '../backup/rules'
import type { Analysis, Entry, Locale, Row, Rule } from '../contracts'
import { analyze } from '../engine'
import { dateLabel, money, today } from '../format'
import { followCopy } from '../followup/copy'
import { chargeKeys, type FollowUp, type Period } from '../followup/ledger'
import { compare, nextWindow, periodWindow, type Check } from './compare'
import { statementCopy } from './copy'

type Props={locale:Locale,records:FollowUp[],entries:Map<string,Entry>,analysis:Analysis,rules:Rule[],onClose:()=>void}
type Selection={period:Period,target:string,choice:string,alias:boolean}
type Source={entries:Map<string,Entry>,analysis:Analysis}
const range=(date:string)=>/^\d{4}-\d{2}-\d{2}$/.test(date)
const matches=(a:Entry,b:Entry)=>normalize(a.merchant)===normalize(b.merchant)
const reference=(row:Entry)=>row.id.replace(/^row-/,'#')

function Evidence({row,data,locale,label}:{row:Entry,data:Analysis,locale:Locale,label:string}){
  const t=statementCopy(locale)
  const refunds=data.entries.filter(other=>row.links.includes(other.id)&&other.kind==='refund')
  return <div className="st-charge">
    <small>{label} · {dateLabel(row.date,locale)} · {reference(row)}</small>
    <div><strong>{row.merchant}</strong><b>{money(row.amount,row.currency,locale)}</b></div>
    {row.description!==row.merchant&&<small>{row.description}</small>}
    {refunds.map(r=><div key={r.id}><small>{t.refund} · {dateLabel(r.date,locale)} · {reference(r)}</small><span>−{money(r.amount,r.currency,locale)}</span></div>)}
    {!!refunds.length&&<div><span>{t.net}</span><strong>{money(row.net,row.currency,locale)}</strong></div>}
  </div>
}

export default function StatementPanel({locale,records,entries,analysis,rules,onClose}:Props){
  const t=statementCopy(locale),f=followCopy(locale)
  const [file,setFile]=useState<'prior'|'next'|null>(null)
  const [source,setSource]=useState<Source>({entries,analysis})
  const [next,setNext]=useState<Analysis|null>(null)
  const [selections,select]=useState<Record<string,Selection>>({})
  const [coverage,setCoverage]=useState({start:'',end:''})
  const [complete,setComplete]=useState(false)
  const [error,setError]=useState(false)
  const [busy,setBusy]=useState(false)
  const linked=records.flatMap(record=>{
    const base=source.entries.get(record.key)
    return base&&base.currency===record.currency?[{record,base}]:[]
  })
  const invalid=!range(coverage.start)||!range(coverage.end)||coverage.end<coverage.start
  const initial=(base:Entry,period:Period):Selection=>({
    period,target:nextWindow(base.date,period)?.start??'',choice:'',alias:false,
  })
  const shown=linked.map(({record,base})=>{
    const form=selections[record.key]??initial(base,record.period)
    const window=periodWindow(form.target,form.period)
    const choices=next?.entries.filter(e=>window&&e.kind==='expense'&&e.currency===base.currency&&e.date>=window.start&&e.date<=window.end)??[]
    const preferred=choices.filter(e=>matches(base,e)),other=choices.filter(e=>!matches(base,e))
    const chosen=choices.find(e=>e.id===form.choice)
    const renamed=!!chosen&&!matches(base,chosen)
    const match=form.choice==='absent'?'':!chosen||(renamed&&!form.alias)?null:chosen.id
    const check:Check={base,period:form.period,key:record.key,target:form.target,match}
    return {form,window,preferred,other,chosen,renamed,check}
  })
  const results=next?compare(shown.map(item=>item.check),next,{...coverage,end:coverage.end>today()?today():coverage.end},complete&&!invalid):[]
  function setRange(name:'start'|'end',date:string){
    setComplete(false)
    setCoverage(current=>({...current,[name]:date}))
  }
  async function readFile(rows:Row[]){
    const previous=file==='prior'
    setError(false);setFile(null);setBusy(true)
    try{
      const data=analyze(rows,rules)
      if(previous){
        const fingerprints=await chargeKeys(rows.filter(row=>row.kind==='expense'))
        const map=new Map<string,Entry>()
        for(const entry of data.entries)if(entry.kind==='expense')map.set(fingerprints.get(entry.id)!,entry)
        setSource({entries:map,analysis:data})
        setNext(null)
      }else{
        const dates=rows.map(row=>row.date).sort()
        setNext(data)
        setCoverage({start:dates[0],end:dates[dates.length-1]})
      }
      setComplete(false)
      select({})
    }catch{setError(true)}finally{setBusy(false)}
  }
  const option=(entry:Entry)=><option key={entry.id} value={entry.id}>{reference(entry)} · {entry.merchant} · {money(entry.amount,entry.currency,locale)}</option>
  const labels={period:t.periodHint,currency:t.currency,conflict:t.conflict,incomplete:t.incomplete,confirm:t.confirm,refund:t.refundHint}
  return <Modal locale={locale} title={t.title} onClose={onClose} wide={!!next}>
    <div className="st-work" data-testid="statement">
      <p>{t.intro}</p>
      {error&&<p className="alert" role="alert">{t.keyError}</p>}
      {linked.length<records.length&&<p>{linked.length?t.missing:t.reconnect}</p>}
      <div className="st-actions">
        {!!linked.length&&<button className={next?'secondary':'primary'} data-testid="statement-upload" disabled={busy} onClick={()=>setFile('next')}><FileCsv size={18}/>{next?t.replaceFile:t.next}</button>}
        {!records.some(item=>item.key.startsWith('demo:'))&&<button className={linked.length?'fu-link':'primary'} data-testid="statement-prior" disabled={busy} onClick={()=>setFile('prior')}>{linked.length?t.reselect:t.prior}</button>}
      </div>
      {!next&&linked.map(({record,base})=><Evidence key={record.key} row={base} data={source.analysis} locale={locale} label={t.original}/>)}
      {next&&<>
        <div className="st-coverage">
          <h3>{t.coverage}</h3>
          <div className="st-dates">
            <label>{t.from}<input type="date" data-testid="coverage-start" value={coverage.start} onChange={e=>setRange('start',e.target.value)}/></label>
            <label>{t.to}<input type="date" data-testid="coverage-end" value={coverage.end} onChange={e=>setRange('end',e.target.value)}/></label>
          </div>
          <small>{t.coverageHint}</small>
          {invalid&&<p role="alert" className="alert">{t.invalidRange}</p>}
          <label className="check"><input type="checkbox" data-testid="coverage-complete" checked={complete} disabled={invalid} onChange={e=>setComplete(e.target.checked)}/>{t.complete}</label>
        </div>
        {shown.map(({check,form,window,preferred,other,chosen,renamed})=>{
          const {base,key}=check
          const result=results.find(r=>r.key===key)!
          const update=(patch:Partial<Selection>)=>select(prev=>({...prev,[key]:{...form,...patch}}))
          const changePeriod=(period:Period)=>update(initial(base,period))
          return <article className="st-item" key={key} data-testid="statement-check">
            <div className="st-left">
              <Evidence row={base} locale={locale} data={source.analysis} label={t.original}/>
              <div className="st-dates">
                <label>{t.period}
                  <select data-testid="statement-period" value={form.period} onChange={e=>changePeriod(e.target.value as Period)}>
                    <option value="once">{t.selectPeriod}</option>
                    {(['week','month','year'] as const).map(p=><option key={p} value={p}>{f[p]}</option>)}
                  </select>
                </label>
                <label>{t.target}<input type="date" data-testid="statement-target" value={form.target} disabled={form.period==='once'}
                  onChange={e=>update({target:e.target.value,choice:'',alias:false})}/></label>
              </div>
              {window&&<small className="st-range">{dateLabel(window.start,locale)} <ArrowRight size={14}/> {dateLabel(window.end,locale)}</small>}
            </div>
            <div className="st-right">
              <label>{t.choose}
                <select data-testid="statement-match" disabled={!window} value={form.choice} onChange={e=>update({choice:e.target.value,alias:false})}>
                  <option value="">{t.unknown}</option>
                  {!!preferred.length&&<optgroup label={t.candidates}>{preferred.map(option)}</optgroup>}
                  {!!other.length&&<optgroup label={t.other}>{other.map(option)}</optgroup>}
                  <option value="absent">{t.none}</option>
                </select>
              </label>
              {preferred.length>1&&<small>{t.ambiguity}</small>}
              {chosen&&<Evidence row={chosen} data={next} label={t.current} locale={locale}/>}
              {result.evidence.filter(row=>row.kind==='expense'&&row.id!==chosen?.id).map(row=>
                <Evidence key={row.id} row={row} data={next} label={t.current} locale={locale}/>
              )}
              {result.evidence.filter(row=>row.kind==='refund'&&!row.links.length).map(row=>
                <small key={row.id}>{t.refund} · {row.merchant} · {dateLabel(row.date,locale)} · {money(row.amount,row.currency,locale)}</small>
              )}
              {renamed&&<label className="check"><input data-testid="statement-alias" type="checkbox" checked={form.alias} onChange={e=>update({alias:e.target.checked})}/>{t.confirmAlias}</label>}
              <div className="st-result" data-testid="statement-result" data-status={result.status} aria-live="polite">
                <strong>{result.status==='lower'?<CheckCircle size={19}/>:result.status==='insufficient'?<Info size={18}/>:<MagnifyingGlass size={18}/>}{t[result.status]}</strong>
                {result.reason&&<small>{renamed&&!form.alias&&result.reason==='confirm'?t.alias:labels[result.reason]}</small>}
                {result.status==='absent'&&<small>{t.absence}</small>}
                {result.status==='lower'&&result.difference!==null&&<span>{t.difference} · <b>{money(result.difference,base.currency,locale)}</b></span>}
              </div>
            </div>
          </article>
        })}
        <small>{t.method}</small>
      </>}
    </div>
    {file&&<Add locale={locale} currency={records[0].currency} demo={false} onClose={()=>setFile(null)} onAdd={rows=>void readFile(rows)} statement={{title:t[file],submit:t.read}}/>}
  </Modal>
}
