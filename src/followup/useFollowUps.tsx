import { ArrowRight, CalendarCheck, ArrowsLeftRight, X } from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import type { Analysis, Entry, Finding, Locale, Row, Rule, DashboardProps } from '../contracts'
import { dateLabel } from '../format'
import Editor, { type Editing } from './Editor'
import History from './History'
import { followCopy } from './copy'
import { chargeKeys, readSaved, writeSaved, type FollowUp } from './ledger'
import './followup.css'

type Props=Pick<DashboardProps,'restored'|'setRestored'>&{
  rules:Rule[],
  analysis:Analysis, rows:Row[], demo:boolean, locale:Locale, finding:Finding|null,
  dismissed:boolean, dismiss:()=>void, history:boolean, openHistory:()=>void, close:()=>void
}

function load(){
  try{return {items:readSaved(),error:false}}
  catch{return {items:[],error:true}}
}

export function useFollowUps({analysis,rows,demo,locale,finding,dismissed,dismiss,history,openHistory,close,rules,restored,setRestored}:Props){
  const t=followCopy(locale)
  const [device,setDevice]=useState(load)
  const [session,setSession]=useState<FollowUp[]>([])
  const [savedAfterRestore,setSavedAfterRestore]=useState(new Set<string>())
  const [editing,setEditing]=useState<Editing|null>(null)
  const [keys,setKeys]=useState(new Map<string,string>())
  const [keyError,setKeyError]=useState(false)
  const [notice,setNotice]=useState('')
  useEffect(()=>{
    const sync=(event:StorageEvent)=>{
      if(event.key===null||event.key==='spendsift.followups.v1')setDevice(load())
    }
    window.addEventListener('storage',sync)
    return ()=>window.removeEventListener('storage',sync)
  },[])
  useEffect(()=>{
    let active=true
    setKeyError(false)
    const expenses=rows.filter(row=>row.kind==='expense')
    if(demo)setKeys(new Map(expenses.map(row=>[row.id,'demo:'+row.id])))
    else void chargeKeys(expenses).then(result=>{if(active)setKeys(result)}).catch(()=>{if(active)setKeyError(true)})
    return ()=>{active=false}
  },[demo,rows])

  const entries=useMemo(()=>{
    const map=new Map<string,Entry>()
    for(const entry of analysis.entries){
      const key=keys.get(entry.id)
      if(key)map.set(key,entry)
    }
    return map
  },[analysis.entries,keys])
  const stored=restored.followups?savedAfterRestore:new Set(device.items.map(item=>item.key))
  const records=useMemo(()=>new Map([...(restored.followups??device.items),...session].map(item=>[item.key,item])),[restored.followups,device.items,session])
  const items=useMemo(()=>Array.from(records.values()),[records])
  const personal=useMemo(()=>items.filter(item=>!item.key.startsWith('demo:')),[items])
  const charges=finding?.chargeIds??[]
  const linked=charges.filter(id=>records.has(keys.get(id)??''))
  const first=linked.at(-1)??charges.at(-1)
  const active=first&&records.get(keys.get(first)??'')
  const ready=charges.length>0&&charges.every(id=>keys.has(id))

  function commit(keys:string[],newRecord?:FollowUp){
    try{
      const changed=new Set(keys)
      const next=readSaved().filter(item=>!changed.has(item.key))
      if(newRecord)next.push(newRecord)
      writeSaved(next)
      setDevice({items:next,error:false})
      return true
    }catch{return false}
  }
  function remove(keys:string[]){
    if(keys.some(key=>stored.has(key))&&!commit(keys))return false
    if(restored.followups){
      setRestored(prev=>({...prev,followups:prev.followups?.filter(item=>!keys.includes(item.key))}))
      setSavedAfterRestore(prev=>new Set([...prev].filter(key=>!keys.includes(key))))
    }
    setSession(current=>current.filter(item=>!keys.includes(item.key)))
    setNotice('')
    return true
  }
  function save(record:FollowUp,persist:boolean){
    if((persist||stored.has(record.key))&&!commit([record.key],persist?record:undefined))return false
    if(restored.followups&&!demo){
      setRestored(prev=>({...prev,followups:[...(prev.followups??[]).filter(item=>item.key!==record.key),record]}))
      setSavedAfterRestore(prev=>{
        const next=new Set(prev)
        if(persist)next.add(record.key)
        else next.delete(record.key)
        return next
      })
    }else setSession(current=>[...current.filter(item=>item.key!==record.key),...(persist?[]:[record])])
    setNotice(record.key)
    setEditing(null)
    return true
  }

  return {
    personal,
    replace:()=>{
      setSession(prev=>prev.filter(item=>item.key.startsWith('demo:')))
      setSavedAfterRestore(new Set())
      setNotice('')
    },
    actions:<div className="fu-actions">
      {!dismissed&&<div className="fu-row"><strong>{t.decision}</strong>
        <button className="fu-dismiss ds-dismiss-button" onClick={dismiss}><X size={15}/>{t.dismiss}</button></div>}
      {!dismissed&&<div className="fu-start">
        {(['review','change'] as const).map(action=><button className="secondary" data-testid={'follow-'+action}
          key={action} disabled={!ready} onClick={()=>{if(first)setEditing({ids:charges,selected:first,action})}}>
          {action==='review'?<CalendarCheck size={18}/>:<ArrowsLeftRight size={18}/>}{t[action]}
        </button>)}
      </div>}
      {keyError&&<p className="alert" role="alert">{t.keyError}</p>}
      {active&&<div className="fu-current" role="status">
        {linked.some(id=>keys.get(id)===notice)&&<span className="ds-sr-only">{t.savedNotice}</span>}
        <span>{t[active.action]}{active.date?' · '+dateLabel(active.date,locale)+' · '+(active.estimated?t.estimated:t.confirmed):''} · {active.outcome?t[active.outcome]:t.pending}</span>
        <button className="fu-link" onClick={openHistory}>{t.summary}<ArrowRight size={15}/></button>
      </div>}
    </div>,
    dialogs:<>
      {history&&<History locale={locale} entries={entries} analysis={analysis} rules={rules} stored={stored} items={items} storageError={device.error} close={close} remove={remove}
        edit={(row,action)=>setEditing({ids:[row.id],selected:row.id,action})}/>}
      {editing&&<Editor locale={locale} analysis={analysis} keys={keys} demo={demo} editing={editing} records={items} saved={stored}
        close={()=>setEditing(null)} save={save}/>}
    </>,
  }
}
