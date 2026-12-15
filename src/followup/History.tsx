import { CalendarBlank, DownloadSimple, PencilSimple, Trash, ListChecks } from '@phosphor-icons/react'
import { lazy, Suspense, useState } from 'react'
import type { Entry, Locale, Analysis, Rule } from '../contracts'
import { statementCopy } from '../statement/copy'
import '../statement/statement.css'
import { dateLabel, money } from '../format'
import { csvCell, decimalString } from '../engine'
import { Modal } from '../Dialogs'
import { followCopy, type FollowCopy } from './copy'
import { totalsByPeriod, validFollowUp, type FollowUp } from './ledger'

const StatementPanel = lazy(() => import('../statement/StatementPanel'))

type HistoryProps={
  analysis:Analysis,rules:Rule[],
  locale:Locale, entries:Map<string,Entry>, stored:Set<string>, items:FollowUp[], storageError:boolean,
  close:()=>void, edit:(entry:Entry, action:FollowUp['action'])=>void, remove:(keys:string[])=>boolean
}

function dateStatus(t:FollowCopy,record:FollowUp){
  return !record.date?t.uncertain:record.estimated?t.estimated:t.confirmed
}

function download(records:FollowUp[], entries:Map<string,Entry>, excluded:Set<string>, locale:Locale){
  const t=followCopy(locale)
  const fields=[t.record,t.reference,t.action,t.due,t.dateStatus,t.money,t.period,t.potential,t.reported,t.status,t.state]
  const rows=records.map((r,i)=>[
    String(i+1),entries.get(r.key)?.id??'',t[r.action],r.date,dateStatus(t,r),r.currency,t[r.period],
    decimalString(r.potential,r.currency),r.reported===null?'':decimalString(r.reported,r.currency),
    r.outcome?t[r.outcome]:t.pending,excluded.has(r.key)?t.excluded:t.included,
  ])
  const content=[fields,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n')
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob(['\ufeff',content],{type:'text/csv;charset=utf-8'}))
  link.download='SpendSift-'+t.history+'-'+locale+'.csv'
  link.click()
  requestAnimationFrame(()=>URL.revokeObjectURL(link.href))
}

export default function History({locale,entries,stored,items,storageError,close,edit,remove,analysis,rules}:HistoryProps){
  const t=followCopy(locale)
  const [compare,setCompare]=useState(false)
  const [example,setExample]=useState(items.length>0&&items.every(item=>item.key.startsWith('demo:')))
  const [deleting,setDeleting]=useState<string[]|null>(null)
  const [failed,setFailed]=useState(false)
  const records=items.filter(item=>item.key.startsWith('demo:')===example)
  const excluded=new Set(records.filter(r=>{
    const row=entries.get(r.key)
    return row&&(!validFollowUp(r,row.net)||row.currency!==r.currency)
  }).map(r=>r.key))
  const totals=totalsByPeriod(records.filter(r=>!excluded.has(r.key)))
  const hasExamples=items.some(item=>item.key.startsWith('demo:'))

  function confirm(){
    if(!deleting)return
    if(!remove(deleting)){setFailed(true);return}
    if(example&&deleting.length===records.length)setExample(false)
    setDeleting(null)
  }

  return <Modal locale={locale} title={t.history} onClose={close}>
    <div className="fu-history" data-testid="follow-list">
      {storageError&&<p role="alert" className="alert">{t.storageError}</p>}
      {hasExamples&&<div className="segmented">
        <button aria-pressed={!example} onClick={()=>setExample(false)}>{t.real}</button>
        <button aria-pressed={example} onClick={()=>setExample(true)}>{t.sampleRecords}</button>
      </div>}
      {!records.length?<div className="fu-empty" data-testid="follow-empty">
        <ListChecks size={30}/><h3>{t.noRecords}</h3><p>{t.emptyHint}</p>
      </div>:<>
        <button className="st-open" aria-haspopup="dialog" data-testid="statement-open" onClick={()=>setCompare(true)}><ListChecks size={20}/>{statementCopy(locale).title}</button>
        <p>{t.historyIntro}</p>
        {totals.map(group=><section className="fu-summary" key={group.currency+group.period}>
          <h3>{t[group.period]} · {group.currency}</h3>
          <div className="fu-pair">
            <div><small>{t.potential}</small><strong className="follow-total-potential">{money(group.potential,group.currency,locale)}</strong></div>
            <div><small>{t.reported}</small><strong className="follow-total-reported">{group.reported===null?t.pending:money(group.reported,group.currency,locale)}</strong></div>
          </div>
        </section>)}
        <small>{t.unverified}</small>
        <div className="fu-rows">
          {records.map((item,i)=>{
            const row=entries.get(item.key)
            const show=(amount:bigint)=>money(amount,item.currency,locale)
            return <article className="fu-record" key={item.key}>
              <div className="fu-row">
                <h3>{row?row.merchant:t.record+' '+(i+1)}</h3>
                <small>{example?t.demo:stored.has(item.key)?t.saved:t.session}</small>
              </div>
              {row&&<small>{dateLabel(row.date,locale)} · {row.id} · {t.net} {show(row.net)}</small>}
              <p>{t[item.action]} · <b>{item.outcome?t[item.outcome]:t.pending}</b></p>
              <small className="fu-status"><CalendarBlank size={15}/>{item.date&&dateLabel(item.date,locale)+' · '}{dateStatus(t,item)}</small>
              <div className="fu-values">
                <span>{t[item.period]}</span>
                <div><span>{t.potential}</span><strong>{show(item.potential)}</strong></div>
                <div><span>{t.reported}</span><strong>{item.reported===null?'—':show(item.reported)}</strong></div>
              </div>
              {!row&&<small>{t.reload}</small>}
              {excluded.has(item.key)&&<p className="alert">{row&&row.net===0n?t.noCharge:t.needsReview}</p>}
              <div className="fu-tools">
                {row&&row.net>0n&&<button className="fu-link" data-testid="follow-edit" onClick={()=>edit(row,item.action)}><PencilSimple size={15}/>{t.edit}</button>}
                <button className="fu-link" data-testid="follow-remove" onClick={()=>setDeleting([item.key])}><Trash size={15}/>{t.remove}</button>
              </div>
            </article>
          })}
        </div>
        <div className="fu-tools">
          <button className="secondary" data-testid="follow-csv" onClick={()=>download(records,entries,excluded,locale)}><DownloadSimple size={17}/>{t.download}</button>
          <button className="fu-link" data-testid="follow-clear" onClick={()=>setDeleting(records.map(r=>r.key))}>{t.clear}</button>
        </div>
        <small>{t.privacy}</small>
      </>}
    </div>
    {compare&&<Suspense fallback={null}><StatementPanel locale={locale} records={records} entries={entries} analysis={analysis} rules={rules} onClose={()=>setCompare(false)}/></Suspense>}
    {deleting&&<Modal locale={locale} title={deleting.length===1?t.remove:t.clear} onClose={()=>{setDeleting(null);setFailed(false)}}>
      <p>{t.deleteWarning}</p>
      {failed&&<p className="alert" role="alert">{t.storageError}</p>}
      <div className="actions"><button className="secondary" onClick={()=>{setDeleting(null);setFailed(false)}}>{t.cancel}</button>
      <button className="primary" data-testid="follow-clear-confirm" onClick={confirm}>{t.confirmDelete}</button></div>
    </Modal>}
  </Modal>
}
