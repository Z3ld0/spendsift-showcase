import { useMemo, useState } from 'react'
import { FileCsv, LockSimple, PencilSimple, ClipboardText, UploadSimple } from '@phosphor-icons/react'
import type { Issue, Kind, Locale, Mapping, Row } from './contracts'
import { labels, type Phrase } from './text'
import { mapTable, parseAmount, parseTable } from './engine'
import { decimalFor, money, today } from './format'
import { digits } from './currencies'
import { CurrencyField, Modal } from './Dialogs'

const fields = ['date','description','amount','currency','type'] as const
type Field = typeof fields[number]
const headers = {
  date:/^(date|fecha|transaction date|fecha de operacion|date de l.operation|date de transaction)$/,
  description:/^(description|descripcion|concepto|comercio|merchant|name|payee|detalle|libelle|marchand)$/,
  amount:/^(amount|importe|monto|montant|valor|value)$/,
  currency:/^(currency|moneda|codigo|devise|iso|divisa|currency code)$/,
  type:/^(type|tipo|kind|transaction type|tipo de movimiento)$/,
}
const errorKeys:Record<Issue['code'],Phrase> = {date:'errDate',amount:'errAmount',description:'errDescription',sign:'errSign',type:'errType',currency:'errCurrency',columns:'errColumns',csv:'csv'}
function identify(first:string[]) {
  const names=first.map(s=>s.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu,''))
  const found=Object.fromEntries(fields.map(key=>[key,names.findIndex(h=>headers[key].test(h))])) as Record<Field,number>
  return found
}
const separatorOptions = [['','auto'],[';','semi'],[',','comma'],['\t','tab'],['|','|']] as const
type Props={locale:Locale,currency:string,demo:boolean,onAdd:(rows:Row[])=>void,onClose:()=>void,statement?:{title:string,submit:string}}
export default function Add({locale,currency,demo,onAdd,onClose,statement}:Props) {
  const t=labels(locale)
  const [mode,setMode]=useState<'manual'|'file'|'paste'>('file')
  const [date,setDate]=useState(today)
  const [description,setDescription]=useState('')
  const [amount,setAmount]=useState('')
  const [kind,setKind]=useState<Kind>('expense')
  const [code,setCode]=useState(currency)
  const [error,setError]=useState(false)
  const [raw,setRaw]=useState('')
  const [fileName,setFileName]=useState('')
  const [unreadable,setUnreadable]=useState(false)
  const [delimiter,setDelimiter]=useState('')
  const [head,setHead]=useState<boolean|null>(null)
  const [choices,setChoices]=useState<Partial<Mapping>>({})
  const parsed=useMemo(()=>parseTable(raw,delimiter||undefined),[raw,delimiter])
  const first=parsed.rows[0]??[]
  const found=identify(first)
  const hasHeader=head??Object.values(found).some(index=>index!==-1)
  const start=hasHeader?1:0
  const mapping:Mapping={
    ...(hasHeader?found:{date:0,description:1,amount:2,currency:-1,type:-1}),
    dateFormat:'',decimal:decimalFor(locale),sign:'',defaultCurrency:'',...choices,
  }
  const {date:dateCol,description:descCol,amount:amountCol,currency:currencyCol,type:typeCol,dateFormat,decimal,sign,defaultCurrency}=mapping
  const mapped=useMemo(()=>mapTable(parsed.rows.slice(start),{date:dateCol,description:descCol,amount:amountCol,currency:currencyCol,type:typeCol,dateFormat,decimal,sign,defaultCurrency}),
    [parsed,start,dateCol,descCol,amountCol,currencyCol,typeCol,dateFormat,decimal,sign,defaultCurrency])
  const columns=fields.map(field=>mapping[field]).filter(index=>index>=0)
  const validColumns=columns.length===new Set(columns).size && [dateCol,descCol,amountCol].every(n=>n>=0 && n<first.length)
  const errors=[...parsed.issues,...mapped.issues.map(i=>({...i,line:i.line+start}))]
  const ready=validColumns && errors.length===0 && !!sign && mapped.rows.length>0 && (sign!=='type'||typeCol>=0)
  const set=(patch:Partial<Mapping>)=>setChoices(prev=>({...prev,...patch}))
  function clearMapping(){
    setChoices({});setHead(null);setDelimiter('');setFileName('');setRaw('');setUnreadable(false)
  }
  async function loadFile(file?:File) {
    if(!file)return
    clearMapping()
    setFileName(file.name)
    try {
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      if(!text.trim())throw Error()
      setRaw(text)
    }catch{setUnreadable(true)}
  }
  function save(){
    const minor=parseAmount(amount,code,decimalFor(locale))
    if(!description.trim()||!date||!minor||minor<=0n){setError(true);return}
    onAdd([{id:'',date,description:description.trim(),kind,currency:code,amount:minor}])
  }
  const sampleAmount=digits(code)?'0'+decimalFor(locale)+'0'.repeat(digits(code)):'0'
  return <Modal locale={locale} onClose={onClose} title={statement?.title??t('add')} wide={mode!=='manual'&&!!raw}>
    {!statement&&<div className="segmented" role="group" aria-label={t('chooseMode')}>
      {([['file',FileCsv],['paste',ClipboardText],['manual',PencilSimple]] as const).map(([key,Icon])=>
        <button key={key} data-testid={key} aria-pressed={mode===key} onClick={()=>{if(mode!==key){setMode(key);clearMapping()}}}><Icon size={18}/>{t(key)}</button>)}
    </div>}
    {demo&&<p className="demo-note">{t('real')}</p>}
    {mode==='manual'?<>
      <div className="grid-fields">
        <label className="span">{t('description')}<input data-testid="description" autoComplete="off" spellCheck={false} value={description} placeholder={t('example')} onChange={e=>setDescription(e.target.value)}/></label>
        <label>{t('amount')}<input data-testid="amount" autoComplete="off" inputMode="decimal" value={amount} placeholder={sampleAmount} onChange={e=>setAmount(e.target.value)}/></label>
        <CurrencyField value={code} locale={locale} onChange={setCode}/>
        <label>{t('date')}<input data-testid="entry-date" value={date} type="date" onChange={e=>setDate(e.target.value)}/></label>
        <label>{t('type')}<select data-testid="entry-type" value={kind} onChange={e=>setKind(e.target.value as Kind)}>{(['expense','refund','transfer','income'] as const).map(k=><option key={k} value={k}>{t(k)}</option>)}</select></label>
      </div>
      {error&&<p role="alert" className="alert">{t('invalidEntry')} ({sampleAmount} {code})</p>}
      <div className="actions"><button className="secondary" onClick={onClose}>{t('cancel')}</button><button className="primary" data-testid="save-row" onClick={save}>{t('save')}</button></div>
    </>:<>
      {mode==='file'?<label className={'drop-zone'+(fileName?' loaded':'')} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void loadFile(e.dataTransfer.files[0])}}>
        <input type="file" data-testid="file-input" aria-label={t('browse')} accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" onChange={e=>{void loadFile(e.target.files?.[0]);e.target.value=''}}/>
        <UploadSimple size={fileName?21:32}/><b>{fileName||t('browse')}</b>{!fileName&&<span>{t('drop')}</span>}
      </label>:<label className="paster">{t('pasteHint')}<textarea data-testid="table-input" autoComplete="off" spellCheck={false} value={raw} rows={raw?3:6} onChange={e=>setRaw(e.target.value)}
        placeholder={[t('date'),t('description'),t('amount'),t('currency')].join(';')+'\n2026-09-10;'+t('example').split(' ').slice(1).join(' ')+';-5'+decimalFor(locale)+'50;CAD'}/></label>}
      {unreadable&&<p role="alert" className="alert">{t('csv')} (UTF-8)</p>}
      {!raw&&<p className="privacy-note"><LockSimple size={16}/>{t('inputsLocal')}</p>}
      {!!raw&&<>
        <div className="import-opts">
          <label className="check"><input type="checkbox" checked={hasHeader} onChange={e=>{setHead(e.target.checked);setChoices({})}}/>{t('heading')}</label>
          <label>{t('delimiter')}<select value={delimiter} onChange={e=>{setDelimiter(e.target.value);setHead(null);setChoices({})}}>
            {separatorOptions.map(([v,k])=><option key={v} value={v}>{k==='|'?k:t(k)}</option>)}</select></label>
        </div>
        <h3>{t('columns')}</h3>
        <div className="grid-fields map-fields">{fields.map(f=><label key={f}>{t(f)}
          <select data-testid={'map-'+f} value={mapping[f]} onChange={e=>set({[f]:Number(e.target.value)})}>
            <option value={-1}>{t(f==='type'||f==='currency'?'ignore':'select')}</option>
            {first.map((name,index)=><option key={index} value={index}>{hasHeader?name:t('col')+' '+(index+1)}</option>)}
          </select>
        </label>)}</div>
        <div className="grid-fields import-format">
          <label>{t('dateFormat')}<select data-testid="map-order" value={dateFormat} onChange={e=>set({dateFormat:e.target.value as Mapping['dateFormat']})}>
            <option value="">ISO 8601</option><option value="YMD">2026/12/31</option><option value="DMY">31/12/2026</option><option value="MDY">12/31/2026</option>
          </select></label>
          <label>{t('decimal')}<select data-testid="map-decimal" value={decimal} onChange={e=>set({decimal:e.target.value as Mapping['decimal']})}>
            <option value=".">{t('point')} (12.34)</option><option value=",">{t('comma')} (12,34)</option>
          </select></label>
          <label>{t('sign')}<select data-testid="map-sign" value={sign} onChange={e=>set({sign:e.target.value as Mapping['sign']})}>
            <option value="">{t('select')}</option><option value="negative">{t('negative')}</option><option value="positive">{t('positive')}</option>
            {typeCol>=0&&<option value="type">{t('byType')}</option>}
          </select></label>
          <CurrencyField locale={locale} label={t('defaultCurrency')} value={defaultCurrency} onChange={c=>set({defaultCurrency:c})}/>
        </div>
        {sign && sign!=='type'&&<p className="demo-note">{t('reverse')}</p>}
        <h3>{t('preview')} · {Math.max(0,parsed.rows.length-start)}</h3>
        <div className="table-view" tabIndex={0} role="region" aria-label={t('preview')}><table>
          <thead><tr>{(ready?fields.map(f=>t(f)):first.map((n,i)=>hasHeader?n:t('col')+' '+(i+1))).map((n,i)=><th key={i}>{n}</th>)}</tr></thead>
          <tbody>{ready?mapped.rows.map((r,i)=><tr key={i}><td>{r.date}</td><td>{r.description}</td><td>{money(r.amount,r.currency,locale)}</td><td>{r.currency}</td><td>{t(r.kind)}</td></tr>)
          :parsed.rows.slice(start).map((r,i)=><tr key={i}>{r.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody>
        </table></div>
        {!ready&&<div role="status" className="issues">{!validColumns?t('errColumns'):!sign?t('errSign'):!errors.length?t('csv'):
          <><strong>{t('issues')}</strong>{errors.map((issue,i)=><div key={i}>{t('row')} {issue.line} · {t(errorKeys[issue.code])}</div>)}</>}</div>}
        <div className="actions"><button className="secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="primary" data-testid="import" disabled={!ready} onClick={()=>onAdd(mapped.rows)}>{statement?.submit??t('import')} {ready&&mapped.rows.length}</button></div>
      </>}
    </>}
  </Modal>
}
