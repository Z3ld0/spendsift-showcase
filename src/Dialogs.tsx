import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CaretDown, Check, MagnifyingGlass, X } from '@phosphor-icons/react'
import { codes, currencyName, popular, published } from './currencies'
import { convertAmount } from './engine'
import { decimalFor } from './format'
import { labels } from './text'
import type { Conversion, Locale, Row } from './contracts'

type Base = {locale:Locale, onClose:()=>void}
export function Modal({locale, title, children, onClose, wide=false}:Base & {title:string,children:ReactNode,wide?:boolean}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const element=ref.current!
    const opener=document.activeElement
    element.showModal()
    element.querySelector<HTMLElement>('[data-focus]')?.focus()
    return ()=>{element.close(); if(opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true})}
  },[])
  return <dialog ref={ref} className={'sheet'+(wide?' wide':'')} aria-label={title}
    onCancel={e=>{e.preventDefault();e.stopPropagation();onClose()}} onClick={e=>{if(e.target===e.currentTarget)onClose()}}>
    <div className="sheet-inner">
      <div className="sheet-head"><h2>{title}</h2><button className="icon-button" aria-label={labels(locale)('close')} onClick={onClose}><X size={21}/></button></div>
      {children}
    </div>
  </dialog>
}
function folded(s:string) {
  return s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim()
}
export function CurrencyList({locale, value, onPick, onClose}:Base & {value:string,onPick:(code:string)=>void}) {
  const t=labels(locale)
  const [search,setSearch]=useState('')
  const makeOption=(c:string)=><button key={c} type="button" aria-pressed={c===value} data-currency={c}
    onClick={()=>onPick(c)}><b>{c}</b><span>{currencyName(c,locale)}</span>{c===value&&<Check size={18} weight="bold"/>}</button>
  const matches = codes.filter(c=>folded(c+' '+currencyName(c,locale)).includes(folded(search)))
  return <Modal locale={locale} title={t('currency')} onClose={onClose}>
    <div className="finder"><MagnifyingGlass size={21}/><input data-focus data-testid="currency-search" aria-label={t('search')} type="search" placeholder={t('search')} value={search} onChange={e=>setSearch(e.target.value)} /></div>
    <div className="currency-list" key={search}>
      {!search && <div className="favorites">{popular.map(makeOption)}</div>}
      {matches.filter(c=>search || !popular.includes(c)).map(makeOption)}
      {!matches.length&&<p role="status">{t('noMatches')}</p>}
    </div>
    <small>ISO 4217 · SIX · {published}</small>
  </Modal>
}
export function CurrencyField({locale,value,onChange,label}:{locale:Locale,value:string,onChange:(c:string)=>void,label?:string}) {
  const [open,setOpen]=useState(false)
  const t=labels(locale)
  return <div className="field">
    <span>{label||t('currency')}</span>
    <button type="button" className="currency-field" data-testid="currency-field" aria-haspopup="dialog" aria-label={(label||t('currency'))+' '+(value||t('select'))} onClick={()=>setOpen(true)}>
      {value||t('select')}<CaretDown size={17}/>
    </button>
    {open && <CurrencyList value={value} locale={locale} onPick={c=>{onChange(c);setOpen(false)}} onClose={()=>setOpen(false)}/>}
  </div>
}
export function ChangeCurrency({locale,rows,to,onClose,onFinish}:Base & {rows:Row[],to:string,onFinish:(rows:Row[],to:string,conversion?:Conversion)=>void}) {
  const t=labels(locale)
  const origins=[...new Set(rows.map(r=>r.currency))].filter(c=>c!==to)
  const [from,setFrom]=useState(origins[0])
  const [rate,setRate]=useState('')
  const [source,setSource]=useState('')
  const [date,setDate]=useState('')
  const [error,setError]=useState('')
  const [mode,setMode]=useState<'reset'|'convert'>('reset')
  function confirm(){
    if(mode==='reset') return onFinish([],to)
    const canonical = decimalFor(locale)===',' ? rate.trim().replace(',','.') : rate.trim()
    if(!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(canonical) || !/[1-9]/.test(canonical) || (decimalFor(locale)===','&&rate.includes('.')) || !source.trim() || !date){
      setError(t('invalidRate'));return
    }
    const next=rows.map(row=>row.currency!==from?row:{...row,currency:to,amount:convertAmount(row.amount,from,to,canonical)})
    if(next.some((row,i)=>row.amount===0n&&rows[i].amount>0n)){setError(t('zeroRate'));return}
    onFinish(next,to,{from,to,rate:canonical,date,source:source.trim()})
  }
  return <Modal locale={locale} title={t('switch')+' · '+to} onClose={onClose}>
    <div className="segmented">
      <button aria-pressed={mode==='reset'} onClick={()=>setMode('reset')}>{t('newScenario')}</button>
      {origins.length>0&&<button aria-pressed={mode==='convert'} data-testid="convert" onClick={()=>setMode('convert')}>{t('convert')}</button>}
    </div>
    {mode==='convert'?<>
      <p>{t('conversion')}</p>
      <div className="grid-fields">
        <label>{t('origin')}<select value={from} onChange={e=>setFrom(e.target.value)}>{origins.map(c=><option key={c}>{c}</option>)}</select></label>
        <label>{t('rate')} · 1 {from} =<input data-testid="rate" value={rate} inputMode="decimal" placeholder={'0'+decimalFor(locale)+'00 '+to} onChange={e=>setRate(e.target.value)}/></label>
        <label>{t('date')}<input data-testid="rate-date" type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
        <label>{t('source')}<input data-testid="source" value={source} onChange={e=>setSource(e.target.value)}/></label>
      </div>
      {error && <p className="alert" role="alert">{error}</p>}
    </>:<p>{t('startOver')} {to}.</p>}
    <div className="actions"><button className="secondary" onClick={onClose}>{t('cancel')}</button>
      <button className="primary" data-testid="confirm-change" onClick={confirm}>{t(mode==='convert'?'convert':'newScenario')}</button></div>
  </Modal>
}
