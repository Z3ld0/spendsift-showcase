import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, CalendarBlank, CaretDown, Compass, Database, Export, Globe, Info, ListChecks, LockKey, Plus, Question, ShieldCheck, Trash } from '@phosphor-icons/react'
import { statementCopy } from './statement/copy'
import type { BackupData } from './backup/vault'
import { followCopy } from './followup/copy'
import Guide, { guideCopy } from './Guide'
import '@fontsource-variable/geist'
import './style.css'
import { labels } from './text'
import type { Conversion, Locale, Row, Summary } from './contracts'
import { moneyParts, preferred } from './format'
import { CurrencyList, ChangeCurrency, Modal } from './Dialogs'
import Add from './Add'
import { demoRows } from './demo'
import { Signal } from './Signal'
import Install from './pwa/Install'
import Dashboard from './dashboard/Dashboard'

type DialogName = 'add'|'currency'|'clear'|'help'|'replace'|'plan'|'export'|'change'|'history'|'backup'
const locales={'en-CA':'English (Canada)','es-MX':'Español (México)','fr-CA':'Français (Canada)'}
function initialLanguage():Locale {
  try {
    const saved=localStorage.getItem('spendsift.language')
    if(saved && Object.hasOwn(locales,saved)) return saved as Locale
  }catch{ /* Storage may be disabled. */ }
  return preferred(navigator.languages.length?navigator.languages:[navigator.language])
}
const EMPTY:Summary={totals:{},savings:{},count:0}
function Signature(){
  const [year,setYear]=useState(()=>new Date().getFullYear())
  useEffect(()=>{
    const refresh=()=>setYear(new Date().getFullYear())
    window.addEventListener('pageshow',refresh)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{
      window.removeEventListener('pageshow',refresh)
      document.removeEventListener('visibilitychange',refresh)
    }
  },[])
  return <span className="signature" lang="en-CA">Made by <a href="https://www.ycojuc.dev/" target="_blank" rel="noopener noreferrer">Yediel Cojuc</a> · Z3ld0 · {year}</span>
}
function Totals({summary,rows,currency,locale,open}:{summary:Summary, rows:Row[],currency:string,locale:Locale,open:(modal:DialogName)=>void}){
  const t=labels(locale)
  const dates=useMemo(()=>{
    if(!rows.length)return ''
    const ordered=rows.map(r=>r.date).sort()
    const formatter=new Intl.DateTimeFormat(locale,{month:'short',year:'numeric',day:'numeric',timeZone:'UTC'})
    return formatter.formatRange(new Date(ordered[0]+'T00:00Z'),new Date(ordered[ordered.length-1]+'T00:00Z'))
  },[locale,rows])
  const codes=Object.keys(summary.totals)
  if(!codes.length)codes.push(currency)
  const amounts=(key:'totals'|'savings')=>codes.map(code=>{
    const amount=summary[key][code]??0n
    return <div key={code} className="figure" data-testid={key+'-'+code}>
      {moneyParts(amount,code,locale)} <span>{code}</span>
    </div>
  })
  return <section className={'overview'+(codes.length>1?' multi':'')} aria-label={t('basic')}>
    <Signal/>
    <div className="metric">
      <button className="metric-label" onClick={()=>open('help')}>{t('observed')}<Info size={17}/></button>
      <div className="values" aria-live="polite">{amounts('totals')}</div>
      <div className="dates"><CalendarBlank size={17}/>{dates||t('separate')}</div>
    </div>
    <div className="metric saved">
      <button className="metric-label" onClick={()=>open('help')}>{t('chosen')}<Info size={17}/></button>
      <div className="values" aria-live="polite">{amounts('savings')}</div>
      <button className="plan-link" data-testid="plan" onClick={()=>open('plan')}>{t('plan')}<ArrowRight size={17} weight="bold"/></button>
    </div>
  </section>
}
function App(){
  const [locale,setLocale]=useState<Locale>(initialLanguage)
  function chooseLanguage(next:Locale) {
    setLocale(next)
    try {localStorage.setItem('spendsift.language',next)} catch { /* The current tab still works. */ }
  }
  const [currency,setCurrency]=useState('CAD')
  const [pending,setPending]=useState('')
  const [demo,setDemo]=useState(true)
  const [personal,setPersonal]=useState<Row[]>([])
  const [conversions,setConversions]=useState<Conversion[]>([])
  const [revision,setRevision]=useState(0)
  const [restored,setRestored]=useState<BackupData>({})
  const [summary,setSummary]=useState(EMPTY)
  const [panel,open]=useState<DialogName|null>(null)
  const [guiding,setGuiding]=useState(false)
  const close=()=>open(null)
  const t=labels(locale)
  const rows=useMemo(()=>demo?demoRows(locale):personal,[demo,locale,personal])
  useEffect(()=>{
    document.documentElement.lang=locale
    document.title='SpendSift · '+labels(locale)('subtitle')
    document.querySelector('meta[name="description"]')?.setAttribute('content',labels(locale)('subtitle')+'. '+labels(locale)('about'))
  },[locale])
  function restart(next:Row[],code:string,fx?:Conversion,useDemo=false,carryRestore=false){
    if(!carryRestore)setRestored({})
    setRevision(v=>v+1)
    setSummary(EMPTY)
    setPersonal(next)
    setDemo(useDemo)
    setCurrency(code)
    setConversions(fx?[...conversions,fx]:[])
    close()
  }
  function pick(code:string){
    if(currency===code && rows.every(row=>row.currency===code)){close();return}
    if(rows.length){setPending(code);open('change');return}
    setCurrency(code);close()
  }
  function append(batch:Row[]){
    const next=batch.map((r,i)=>({...r,id:'T'+(personal.length+i+1)}))
    if(!personal.length)restart(next,next[0].currency,undefined,false,true)
    else {setPersonal([...personal,...next]);close()}
  }
  return <>
    <header className="mast">
      <div className="wrap topbar">
        <div className="brand"><img width="39" height="39" alt="" src={import.meta.env.BASE_URL+'icons/mark.svg'}/><strong>SpendSift</strong><span>{t('subtitle')}</span></div>
        <div className="tools">
          <Install locale={locale} hasData={personal.length>0}/>
          <div className="selects">
            <label className="language" title={t('language')}>
              <Globe size={18}/>{locale.slice(0,2).toUpperCase()}<CaretDown size={13} weight="bold"/>
              <select data-testid="language" aria-label={t('language')} value={locale} onChange={e=>chooseLanguage(e.target.value as Locale)}>
                {Object.entries(locales).map(([lang,label])=><option key={lang} value={lang} lang={lang}>{label}</option>)}
              </select>
            </label>
            <button aria-haspopup="dialog" className="code" data-testid="currency" aria-label={t('currency')+' · '+currency} onClick={()=>open('currency')}>{currency}<CaretDown size={13} weight="bold"/></button>
          </div>
          <button data-testid="help" className="icon-button help-button" aria-label={t('help')} title={t('help')} onClick={()=>open('help')}><Question size={23}/></button>
        </div>
      </div>
    </header>
    <main className="wrap" spellCheck={false}>
      <div className="main-head">
        <div className="heading-block">
          <div className="heading"><h1>{t('title')}</h1>{demo&&<button onClick={()=>open('help')} className="demo-tag"><Database size={14} weight="bold"/>{t('demo')}</button>}</div>
          <div className="fu-links">
            <button className="guide-launch" data-testid="guide" aria-haspopup="dialog" onClick={()=>setGuiding(true)}><Compass size={18}/>{guideCopy[locale].start}</button>
            <button className="fu-history-link" data-testid="follow-history" aria-haspopup="dialog" onClick={()=>open('history')}><ListChecks size={19}/>{followCopy(locale).history}</button>
            <button className="fu-history-link" data-testid="backup-open" aria-haspopup="dialog" onClick={()=>open('backup')}><LockKey size={17}/>{statementCopy(locale).backup}</button>
          </div>
        </div>
        <div className="commands">
          <button className="secondary" data-testid="export" disabled={!rows.length} onClick={()=>open('export')}><Export size={19}/>{t('export')}</button>
          <button className="primary" data-testid="add" onClick={()=>open('add')}><Plus size={19} weight="bold"/>{t('add')}</button>
        </div>
      </div>
      <Totals summary={summary} rows={rows} locale={locale} currency={currency} open={open}/>
      {conversions.length>0&&<details className="fx-log"><summary>{t('history')} ({conversions.length})</summary>
        {conversions.map((fx,i)=><p key={i}>1 {fx.from} = {locale==='fr-CA'?fx.rate.replace('.',','):fx.rate} {fx.to} · {fx.date} · {fx.source}</p>)}
      </details>}
      <Dashboard key={revision} locale={locale} rows={rows} currency={currency} onSummary={setSummary} panel={panel==='plan'||panel==='export'?panel:null} onClose={close} onAdd={()=>open('add')} conversions={conversions}
        demo={demo} history={panel==='history'} onHistory={()=>open('history')} backup={panel==='backup'} restored={restored} setRestored={setRestored}/>
    </main>
    <footer className="wrap foot">
      <button onClick={()=>open('help')}><ShieldCheck size={17}/>{t('local')}</button>
      <Signature/>
      <div>{!demo&&<button data-testid="demo" onClick={()=>personal.length?open('replace'):restart([],'CAD',undefined,true)}>{t('useDemo')}</button>}
      {!!rows.length&&<button data-testid="clear" onClick={()=>open('clear')}><Trash size={16}/>{t('clear')}</button>}</div>
    </footer>
    {panel==='add'&&<Add locale={locale} currency={currency} demo={demo} onAdd={append} onClose={close}/>}
    {panel==='currency'&&<CurrencyList locale={locale} value={currency} onPick={pick} onClose={close}/>}
    {panel==='change'&&<ChangeCurrency locale={locale} rows={rows} to={pending} onClose={close} onFinish={restart}/>}
    {(panel==='clear'||panel==='replace')&&<Modal locale={locale} title={t(panel==='clear'?'clear':'useDemo')} onClose={close}>
      <p>{t(panel==='clear'?'clearMessage':'changeDemo')}</p>
      <div className="actions"><button className="secondary" onClick={close}>{t('cancel')}</button>
        <button className="primary" data-testid="confirm-reset" onClick={()=>panel==='clear'?restart([],currency):restart([],'CAD',undefined,true)}>{t(panel==='clear'?'clear':'useDemo')}</button></div>
    </Modal>}
    {panel==='help'&&<Modal locale={locale} title={t('help')} onClose={close}>
      <button className="guide-launch" data-testid="guide-replay" onClick={()=>setGuiding(true)}><Compass size={19}/>{guideCopy[locale].replay}</button>
      <p>{t('about')} {demo&&t('real')}</p>
      <h3>{t('observed')}</h3><p>{t('howObserved')} {t('separate')}</p>
      <h3>{t('chosen')}</h3><p>{t('howChosen')}</p>
      <h3>{t('local')}</h3><p>{t('privacy')}</p>
      <div className="actions"><button className="primary" onClick={()=>open('add')}>{t('add')}</button></div>
    </Modal>}
    {guiding&&<Guide currency={currency} locale={locale} onLanguage={chooseLanguage} onClose={()=>setGuiding(false)}
      onOwn={()=>{setGuiding(false);open(personal.length?null:'add')}}/>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
