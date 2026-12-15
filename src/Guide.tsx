import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowCounterClockwise, CaretDown, CheckCircle, Globe, X } from '@phosphor-icons/react'
import type { Locale, Row } from './contracts'
import { digits } from './currencies'
import { analyze, decimalString, parseAmount, savings } from './engine'
import { CutControl, FindingRow, TapeRows } from './dashboard/Dashboard'
import { decimalFor, money } from './format'
import { labels } from './text'
import { Signal } from './Signal'
import './guide.css'

export const guideCopy = {
  'en-CA': {
    start:'See how it works', replay:'View the guide again', guide:'Interactive guide',
    skip:'Skip guide', close:'Exit guide', back:'Back', use:'Use my data', restart:'Start over',
    progress:(n:number)=>`Step ${n} of 4`,
    titles:['Open a finding','Check the charges','Choose your cut','Read your result'],
    first:'Open Food delivery. SpendSift grouped three orders so you can check what went into the total.',
    second:'The three highlighted charges are the orders. The bookstore purchase stays out of this finding.',
    third:'Change the amount to see what you would spend on deliveries if you made that cut. Confirm only the amount you want to count.',
    fourth:(cut:string)=>`You chose to cut ${cut}. This assumes you can skip that much spending next time. Your actual spending may differ from this target.`,
    follow:'With your own transactions, check each charge against your receipts before choosing a cut.',
    example:'Fictional example', separate:'This example stays separate from your data.',
    results:'Findings', tape:'Transactions', next:'Choose a cut', group:'Food delivery',
    groupSum:'Three orders', preview:'After this cut', confirm:'Count this cut', change:'Choose another amount',
  },
  'es-MX': {
    start:'Ver cómo funciona', replay:'Volver a ver la guía', guide:'Guía interactiva',
    skip:'Saltar guía', close:'Salir de la guía', back:'Atrás', use:'Usar mis datos', restart:'Reiniciar ejemplo',
    progress:(n:number)=>`Paso ${n} de 4`,
    titles:['Abre un hallazgo','Revisa los cargos','Elige tu recorte','Interpreta el resultado'],
    first:'Abre Pedidos a domicilio. SpendSift agrupó tres pedidos para que puedas revisar cómo se formó el total.',
    second:'Los tres cargos resaltados son los pedidos. La compra en la librería queda fuera de este hallazgo.',
    third:'Cambia el importe para ver cuánto gastarías en pedidos si aplicas el recorte. Confirma solo lo que quieres contar.',
    fourth:(cut:string)=>`Elegiste recortar ${cut}. El cálculo supone que la próxima vez podrás evitar ese gasto. Tu gasto real puede variar respecto a esta meta.`,
    follow:'Con tus propios movimientos, compara cada cargo con tus recibos antes de elegir un recorte.',
    example:'Ejemplo ficticio', separate:'El ejemplo se mantiene separado de tus datos.',
    results:'Hallazgos', tape:'Movimientos', next:'Elegir un recorte', group:'Pedidos a domicilio',
    groupSum:'Tres pedidos', preview:'Con este recorte', confirm:'Contar este recorte', change:'Probar otro importe',
  },
  'fr-CA': {
    start:'Voir comment ça marche', replay:'Revoir le guide', guide:'Guide interactif',
    skip:'Passer le guide', close:'Quitter le guide', back:'Retour', use:'Utiliser mes données', restart:'Reprendre l’exemple',
    progress:(n:number)=>`Étape ${n} sur 4`,
    titles:['Ouvrez une piste','Vérifiez les débits','Choisissez la réduction','Interprétez le résultat'],
    first:'Sélectionnez Repas livrés. SpendSift a regroupé trois commandes pour vous montrer ce que comprend le total.',
    second:'Les trois débits en surbrillance correspondent aux commandes. L’achat à la librairie est exclu de ce total.',
    third:'Modifiez le montant pour voir combien vous dépenseriez en repas livrés. Confirmez uniquement la réduction que vous souhaitez retenir.',
    fourth:(cut:string)=>`Vous visez une réduction de ${cut}. Le calcul suppose que vous pourrez éviter cette dépense la prochaine fois. Vos dépenses réelles pourraient varier.`,
    follow:'Avec vos propres données, comparez les débits à vos reçus avant de choisir une réduction.',
    example:'Exemple fictif', separate:'Vos données restent séparées de celles de l’exemple.',
    results:'Pistes à vérifier', tape:'Opérations', next:'Choisir une réduction', group:'Repas livrés',
    groupSum:'Trois commandes', preview:'Après la réduction', confirm:'Retenir cette réduction', change:'Essayer un autre montant',
  },
}

function example(currency:string,locale:Locale){
  const unit=10n**BigInt(digits(currency))
  const shop={'en-CA':'Luna Books','es-MX':'Librería Luna','fr-CA':'Librairie Luna'}[locale]
  const sample:[string,string,bigint][]=[
    ['2026-11-26','DoorDash',20n], ['2026-11-19','Uber Eats',16n],
    ['2026-11-15',shop,12n], ['2026-11-08','DoorDash',24n],
  ]
  const rows:Row[]=sample.map(([date,description,n],index)=>({
    id:'guide-'+index,currency,date,description,amount:n*unit,kind:'expense',
  }))
  const analysis=analyze(rows)
  const finding=analysis.findings.find(f=>f.category==='delivery')!
  return { analysis, finding, linked:new Set(finding.chargeIds), unit }
}

type Props={
  locale:Locale, currency:string, onLanguage:(next:Locale)=>void,
  onClose:()=>void, onOwn:()=>void,
}
export default function Guide({locale,currency,onLanguage,onClose,onOwn}:Props) {
  const l=guideCopy[locale]
  const t=labels(locale)
  const {analysis,finding,linked,unit}=useMemo(()=>example(currency,locale),[currency,locale])
  const [step,setStep]=useState(1)
  const amountText=(amount:bigint,lang=locale)=>decimalString(amount,currency).replace('.',decimalFor(lang))
  const show=(amount:bigint)=>money(amount,currency,locale)
  const initial=analysis.entries[0].amount
  const [value,setValue]=useState(()=>amountText(initial))
  const [chosen,setChosen]=useState(0n)
  const minor=parseAmount(value,currency,decimalFor(locale))
  const valid=minor!==null && minor>0n && minor<=finding.amount
  const preview=valid?finding.amount-minor:null
  const dialog=useRef<HTMLDialogElement>(null)
  const heading=useRef<HTMLHeadingElement>(null)
  useLayoutEffect(()=>{
    const element=dialog.current!
    const origin=document.activeElement
    const scroll=window.scrollY
    element.showModal()
    return ()=>{
      element.close()
      if(origin instanceof HTMLElement && origin.isConnected)origin.focus({preventScroll:true})
      window.scrollTo(0,scroll)
    }
  },[])
  useLayoutEffect(()=>{
    dialog.current!.scrollTop=0
    heading.current?.focus({preventScroll:true})
  },[step])
  function changeLanguage(next:Locale){
    if(minor!==null) setValue(amountText(minor,next))
    else if(decimalFor(next)!==decimalFor(locale)) setValue('')
    onLanguage(next)
  }
  function confirm(){
    if(!valid)return
    const selected=savings(analysis,[{findingId:finding.id,amount:minor}],[])
    setChosen(selected[currency]??0n)
    setStep(4)
  }
  const explanation=[l.first,l.second,l.third,l.fourth(show(chosen))][step-1]
  return <dialog className="guide" data-testid="guide-dialog" data-step={step} ref={dialog}
    onCancel={event=>{event.preventDefault();onClose()}} aria-label={l.guide} lang={locale} spellCheck={false}>
    <div className="g-top">
      <div className="brand"><img src={import.meta.env.BASE_URL+'icons/mark.svg'} width="32" height="32" alt=""/><strong>SpendSift</strong></div>
      <div className="g-tools">
        <label className="language"><Globe size={18}/>{locale.slice(0,2).toUpperCase()}<CaretDown size={13}/>
          <select value={locale} data-testid="guide-language" aria-label={t('language')} onChange={e=>changeLanguage(e.target.value as Locale)}>
            <option lang="en-CA" value="en-CA">English (Canada)</option><option lang="es-MX" value="es-MX">Español (México)</option><option lang="fr-CA" value="fr-CA">Français (Canada)</option>
          </select>
        </label>
        <button data-testid="guide-exit" className="icon-button" aria-label={l.close} title={l.close} onClick={onClose}><X size={19}/></button>
      </div>
    </div>
    <div className="g-progress" aria-hidden="true">{l.titles.map((title,i)=><span key={title} className={i<step?'reached':''}/>)}</div>
    <div className="g-work">
      <div className="g-left">
        <span className="g-step">{l.progress(step)}<span> · {l.example}</span></span>
        <h2 tabIndex={-1} ref={heading} aria-describedby="g-explain"><span className="ds-sr-only">{l.progress(step)}. </span>{l.titles[step-1]}</h2>
        <p id="g-explain">{explanation}</p>
        {step===4&&<p>{l.follow}</p>}
        <div className="g-mark" aria-hidden="true"><Signal/></div>
      </div>
      <div className="g-right">
        {step===1&&<>
          <div className="g-money"><span>{t('observed')}</span><strong>{show(analysis.totals[currency])}</strong></div>
          <div className="g-panel"><h3>{l.results}</h3>
            <FindingRow locale={locale} entries={analysis.entries} finding={finding} onOpen={()=>setStep(2)} testId="guide-finding"/>
          </div>
          <p className="g-separate">{l.separate}</p>
        </>}
        {step===2&&<>
          <div className="g-panel g-tape" aria-label={l.tape} role="region"><h3>{l.groupSum}<span>{show(finding.amount)}</span></h3>
            <TapeRows entries={analysis.entries} locale={locale} analysis={analysis} selectedChargeIds={linked}/>
          </div>
          <button data-testid="guide-next" className="primary" onClick={()=>setStep(3)}>{l.next}<ArrowRight size={19}/></button>
        </>}
        {step===3&&<>
          <div className="g-sum"><span>{l.groupSum}</span><strong>{show(finding.amount)}</strong></div>
          <CutControl locale={locale} value={value} currency={currency} valid={valid} enabled={false} disabled={!valid}
            onChange={setValue} onConfirm={confirm} guide={{label:l.confirm,preview:<>
              <div className="g-choices" role="group" aria-label={l.change}>
                {[10n,16n,20n].map(n=><button key={String(n)} aria-pressed={minor===n*unit} onClick={()=>setValue(amountText(n*unit))}>{show(n*unit)}</button>)}
              </div>
              <div className="g-sum g-live" aria-live="polite" aria-atomic="true"><span>{l.preview}</span><strong key={String(preview)}>{preview===null?'…':show(preview)}</strong></div>
            </>}}/>
        </>}
        {step===4&&<>
          <div className="g-money"><span><CheckCircle size={20} weight="fill"/>{t('chosen')}</span><strong data-testid="guide-value">{show(chosen)}</strong></div>
          <div className="g-sum"><span>{l.groupSum}</span><strong>{show(finding.amount)}</strong></div>
          <div className="g-sum"><span>{l.preview}</span><strong>{show(finding.amount-chosen)}</strong></div>
          <button data-testid="guide-own" className="primary" onClick={onOwn}>{l.use}<ArrowRight size={19}/></button>
        </>}
      </div>
      <div className="g-mobile-mark" aria-hidden="true"><Signal/></div>
    </div>
    <div className="g-controls">
      {step>1&&<button data-testid="guide-back" onClick={()=>setStep(step-1)}><ArrowLeft size={17}/>{l.back}</button>}
      {step===4?<button data-testid="guide-restart" onClick={()=>{setChosen(0n);setValue(amountText(initial));setStep(1)}}><ArrowCounterClockwise size={17}/>{l.restart}</button>:
        <button data-testid="guide-skip" onClick={onClose}>{l.skip}</button>}
    </div>
  </dialog>
}
