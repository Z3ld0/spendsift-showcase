import { CheckCircle, Clock, Receipt } from '@phosphor-icons/react'
import { useState } from 'react'
import type { Analysis, Entry, Locale } from '../contracts'
import { Modal } from '../Dialogs'
import { dateLabel, decimalFor, money, today } from '../format'
import { decimalString, parseAmount } from '../engine'
import { inferredDate, validFollowUp, type FollowUp, type Outcome, type Period } from './ledger'
import { followCopy } from './copy'
import Calendar from './Calendar'

export type Editing={
  ids:string[], selected:string, action:FollowUp['action']
}
type Props={
  locale:Locale, analysis:Analysis, demo:boolean, keys:Map<string,string>,
  editing:Editing, records:FollowUp[], saved:Set<string>,
  close:()=>void, save:(record:FollowUp,persist:boolean)=>boolean
}

export default function Editor(props:Props){
  const {locale,editing,analysis,records,keys,saved,close}=props
  const [id,setId]=useState(editing.selected)
  const row=analysis.entries.find(entry=>entry.id===id)!
  const key=keys.get(id)!
  const current=records.find(record=>record.key===key)
  const t=followCopy(locale)
  const eligible=analysis.entries.filter(entry=>editing.ids.includes(entry.id))
    .sort((a,b)=>b.date.localeCompare(a.date))
  return <Modal locale={locale} title={t[editing.action]} onClose={close} wide>
    <div data-testid="follow-editor" className="fu-editor">
      <EntryForm key={key} {...props} row={row} linkedKey={key} persisted={saved.has(key)} current={current}
        selector={<label>{t.charge}
          <select data-testid="follow-charge" value={id} onChange={event=>setId(event.target.value)}>
            {eligible.map(r=><option value={r.id} key={r.id}>{r.merchant} · {dateLabel(r.date,locale)} · {money(r.amount,r.currency,locale)} · {r.id}</option>)}
          </select>
        </label>}/>
    </div>
  </Modal>
}

type FormProps=Props & {
  row:Entry, linkedKey:string, persisted:boolean, current?:FollowUp, selector:React.ReactNode
}

function EntryForm({row,linkedKey,persisted,current,selector,analysis,locale,editing,save,demo,close}:FormProps){
  const t=followCopy(locale)
  const code=row.currency
  const show=(n:bigint)=>money(n,code,locale)
  const input=(n?:bigint|null)=>n==null?'':decimalString(n,code).replace('.',decimalFor(locale))
  const suggested=inferredDate(analysis,row.id)
  const [date,setDate]=useState(current?.date??suggested)
  const [estimated,setEstimated]=useState(current?.estimated??Boolean(suggested))
  const [period,setPeriod]=useState<Period>(current?.period??'once')
  const [potential,setPotential]=useState(input(current?.potential))
  const [reported,setReported]=useState(input(current?.outcome==='kept'?null:current?.reported))
  const [outcome,setOutcome]=useState<Outcome|null>(current?.outcome??null)
  const [persist,setPersist]=useState(persisted)
  const [error,setError]=useState('')
  const refunds=analysis.entries.filter(e=>row.links.includes(e.id)&&e.kind==='refund')
  const number=(value:string)=>parseAmount(value,code,decimalFor(locale))
  const chosen=potential.trim()?number(potential):0n
  const actual=outcome===null?null:outcome==='kept'?0n:number(reported)
  const needsFigure=outcome==='reduced'||outcome==='cancelled'
  const status=!date?t.uncertain:estimated?t.estimated:t.confirmed

  function submit(){
    if(chosen==null||chosen<0n||chosen>row.net) return setError(t.invalidPotential)
    if(needsFigure&&(actual==null||actual<=0n||actual>row.net))return setError(t.invalidReported)
    const record:FollowUp={key:linkedKey,currency:code,action:editing.action,period,date,estimated:!!date&&estimated,potential:chosen,outcome,reported:actual}
    if(!validFollowUp(record,row.net))return setError(t.invalidDate)
    if(!save(record,persist))setError(t.storageError)
  }
  return <>
    <div className="fu-side">
      {selector}
      <div className="fu-evidence">
        <div><span><Receipt size={16}/>{t.original} · {row.id}</span><strong>{show(row.amount)}</strong></div>
        {refunds.map(r=><div key={r.id}><span>{t.refund} · {dateLabel(r.date,locale)} · {r.id}</span><strong>−{show(r.amount)}</strong></div>)}
        <div><span>{t.net}</span><strong data-testid="follow-net">{show(row.net)}</strong></div>
      </div>
      {current&&<small className="fu-existing">{t.duplicate}</small>}
      <div className="fu-date">
        <div className="fu-row"><label htmlFor="fu-renew">{t.due}</label><span className="fu-status" data-testid="follow-status" aria-live="polite">{date&&!estimated?<CheckCircle size={15}/>:<Clock size={15}/>}{status}</span></div>
        <div className="fu-date-controls">
          <input type="date" id="fu-renew" data-testid="follow-date" value={date} onChange={event=>{setDate(event.target.value);setEstimated(!!event.target.value);setError('')}}/>
          {date&&estimated&&<button className="secondary" data-testid="follow-confirm-date" onClick={()=>setEstimated(false)}>{t.confirm}</button>}
        </div>
        <small>{date?<><time dateTime={date}>{dateLabel(date,locale)}</time>{estimated&&' · '+(date===suggested?t.inferred:t.entered)}</>:t.unknown}</small>
        {date&&date<today()&&<small className="fu-warning">{t.overdue}</small>}
      </div>
      <Calendar locale={locale} date={date} estimated={estimated}/>
    </div>
    <div className="fu-side">
      <div className="fu-pair">
        <label>{t.period}
          <select data-testid="follow-period" value={period} onChange={event=>setPeriod(event.target.value as Period)}>
            {(['once','week','month','year'] as const).map(p=><option key={p} value={p}>{t[p]}</option>)}
          </select>
        </label>
        <label>{t.potential}
          <span className="fu-input"><input data-testid="follow-potential" autoComplete="off" inputMode="decimal" placeholder={input(0n)} value={potential} onChange={e=>{setPotential(e.target.value);setError('')}}/><b>{code}</b></span>
        </label>
      </div>
      <small>{t.amountHelp}</small>
      <div className="fu-result">
        <div className="fu-row"><h3>{t.result}</h3>{outcome&&<button className="fu-link" onClick={()=>{setOutcome(null);setError('')}}>{t.undo}</button>}</div>
        <div role="group" aria-label={t.result} className="fu-choices">
          {(['cancelled','reduced','kept'] as const).map(o=><button key={o} data-testid={'follow-'+o} aria-pressed={outcome===o}
            onClick={()=>{setOutcome(o);setError('')}}>{t[o]}</button>)}
        </div>
        {needsFigure&&<label>{t.reported} · {t[period]}
          <span className="fu-input"><input data-testid="follow-reported" autoComplete="off" inputMode="decimal" value={reported} placeholder={input(0n)} onChange={e=>{setReported(e.target.value);setError('')}}/><b>{code}</b></span>
        </label>}
        {outcome==='kept'&&<div className="fu-row"><span>{t.reported}</span><strong>{show(0n)}</strong></div>}
        {outcome&&<small>{outcome==='kept'?t.keptHelp:t.reportHelp}</small>}
      </div>
      <div className="fu-storage">
        {demo?<small>{t.sample}</small>:<>
          <label className="check"><input type="checkbox" data-testid="follow-persist" checked={persist} onChange={event=>{setPersist(event.target.checked);setError('')}}/>{t.optIn}</label>
          {persist&&<small>{t.consent}</small>}
        </>}
      </div>
    </div>
    <div className="fu-submit">
      {error&&<p role="alert" className="alert">{error}</p>}
      <div className="actions"><button className="secondary" onClick={close}>{t.cancel}</button><button data-testid="follow-save" className="primary" onClick={submit}>{current?t.update:t.save}</button></div>
    </div>
  </>
}
