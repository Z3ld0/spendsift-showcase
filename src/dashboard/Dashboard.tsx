import {
  ArrowBendDownRight,
  ArrowCounterClockwise,
  ArrowLeft,
  CaretDown,
  CaretRight,
  Check,
  Clock,
  Coffee,
  CurrencyCircleDollar,
  DownloadSimple,
  Funnel,
  MagnifyingGlass,
  Plus,
  Receipt,
  Repeat,
  ShieldCheck,
  SlidersHorizontal,
  Trash,
  Truck,
  X,
} from '@phosphor-icons/react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { analyze, csvCell, decimalString, parseAmount, savings } from '../engine'
import { dateLabel, decimalFor, money } from '../format'
import type { Analysis, Category, Cut, DashboardProps, Entry, Finding, Locale, Rule, Row, Summary } from '../contracts'
import { actionCopy, actionLabel } from '../actions'
import { useFollowUps } from '../followup/useFollowUps'
import { followCopy } from '../followup/copy'
import { statementCopy } from '../statement/copy'
import { prepareRules } from '../backup/rules'
import './dashboard.css'

const BackupPanel = lazy(() => import('../backup/BackupPanel'))

type Week = 1 | 2 | 3 | 4
type FindingFilter = 'active' | 'monthly' | 'recurring' | 'fees' | 'duplicates' | 'dismissed'
type MovementFilter = 'all' | Row['kind']
type DashboardMemory = {
  rules: Rule[]
  protectedCategories: Category[]
  dismissed: string[]
  actions: Record<string, { enabled: boolean; week: Week; amount: bigint; note?: string }>
}

const CATEGORIES: Category[] = ['subscription', 'delivery', 'fee', 'small', 'other']
const FALLBACK_MEMORY: DashboardMemory = { rules: [], protectedCategories: [], dismissed: [], actions: {} }

const copy = {
  'en-CA': {
    leaks: 'Detected leaks', findings: 'findings', all: 'All', monthly: 'Monthly', recurring: 'Recurring', fees: 'Fees', duplicates: 'Duplicates', dismissed: 'Dismissed',
    movements: 'Transactions', searchTransactions: 'Search transactions', searchFindings: 'Search findings', allTypes: 'All types', expense: 'Expenses', refund: 'Refunds', income: 'Income', transfer: 'Transfers',
    noFindings: 'No findings match these filters.', noMovements: 'No transactions match these filters.', addMovement: 'Add a transaction', selectFinding: 'Select a finding to see its evidence.',
    confidence: 'confidence', high: 'High', medium: 'Medium', low: 'Low', charges: 'charges', weekly: 'Weekly', monthlyFreq: 'Monthly', irregular: 'Irregular', observed: 'Observed months',
    possiblePattern: 'Possible pattern', estimate: 'Selected cuts', estimateNote: 'Overlapping cuts count only once per charge.',
    back: 'Back to findings', evidence: 'Evidence', includePlan: 'Add to four-week plan', removePlan: 'Remove from plan', week: 'Week', editAmount: 'Amount to cut', protect: 'Protect this category', unprotect: 'Unprotect this category', protected: 'Protected from estimates',
    dismiss: 'Dismiss finding', restore: 'Restore finding', normalize: 'Normalization rules', editRule: 'Edit rule', save: 'Save', cancel: 'Cancel', addRule: 'Add rule', removeRule: 'Remove rule',
    match: 'Description contains', merchant: 'Normalized merchant', category: 'Category', noRules: 'No custom rules yet. Add a rule to group matching descriptions.', ruleHint: 'Rules apply to this session and ignore case. The first match takes priority.',
    plan: 'Four-week plan', planIntro: 'Schedule the actions you chose. You can move each one to a different week.', noActions: 'No actions selected yet.', chooseFinding: 'Choose a finding', weekNames: ['Week 1', 'Week 2', 'Week 3', 'Week 4'],
    verify: 'Check the charge and its terms', change: 'Decide whether to change or cancel it', monitor: 'Set a reminder to review the next charge', review: 'Compare the next statement with this one',
    export: 'Export findings', exportIntro: 'The CSV includes supporting charges, amounts by currency and your chosen actions.', includeOriginal: 'Include original transaction descriptions', download: 'Download CSV', close: 'Close',
    noOriginal: 'Original descriptions are excluded by default.', confidenceLabel: 'Confidence', currency: 'Currency', amount: 'Amount', date: 'Date', merchantLabel: 'Merchant', categoryLabels: { subscription: 'Subscriptions', delivery: 'Food delivery', fee: 'Fees', small: 'Small purchases', other: 'Other purchases' },
    recurringLabel: 'Recurring', duplicateLabel: 'Possible duplicate', otherFinding: 'Possible pattern', by: 'by', of: 'of', type: 'Type', currencies: 'Currencies', allCurrencies: 'All currencies', status: 'Status', active: 'Active', protectedStatus: 'Protected', discarded: 'Dismissed', selected: 'Selected',
    evidenceIds: 'Evidence IDs', evidenceDates: 'Evidence dates', evidenceAmounts: 'Evidence amounts', evidenceConcepts: 'Original descriptions', actionSelected: 'In plan', periods: 'Observed months', frequency: 'Frequency', saveFile: 'Save CSV',
  },
  'es-MX': {
    leaks: 'Fugas detectadas', findings: 'hallazgos', all: 'Todos', monthly: 'Mensuales', recurring: 'Recurrentes', fees: 'Comisiones', duplicates: 'Duplicados', dismissed: 'Descartados',
    movements: 'Movimientos', searchTransactions: 'Buscar movimientos', searchFindings: 'Buscar hallazgos', allTypes: 'Todos los tipos', expense: 'Gastos', refund: 'Devoluciones', income: 'Ingresos', transfer: 'Transferencias',
    noFindings: 'Ningún hallazgo coincide con estos filtros.', noMovements: 'Ningún movimiento coincide con estos filtros.', addMovement: 'Agregar movimiento', selectFinding: 'Selecciona una fuga para ver su evidencia.',
    confidence: 'confianza', high: 'Alta', medium: 'Media', low: 'Baja', charges: 'cargos', weekly: 'Semanal', monthlyFreq: 'Mensual', irregular: 'Irregular', observed: 'Meses observados',
    possiblePattern: 'Posible patrón', estimate: 'Recortes elegidos', estimateNote: 'Los recortes que coinciden en un cargo se cuentan una sola vez.',
    back: 'Volver a los hallazgos', evidence: 'Evidencia', includePlan: 'Agregar al plan de cuatro semanas', removePlan: 'Quitar del plan', week: 'Semana', editAmount: 'Monto a considerar', protect: 'Proteger este rubro', unprotect: 'Dejar de proteger este rubro', protected: 'Protegido de estimaciones',
    dismiss: 'Descartar hallazgo', restore: 'Restaurar hallazgo', normalize: 'Reglas de comercios', editRule: 'Editar regla', save: 'Guardar', cancel: 'Cancelar', addRule: 'Agregar regla', removeRule: 'Quitar regla',
    match: 'La descripción contiene', merchant: 'Comercio normalizado', category: 'Rubro', noRules: 'Aún no hay reglas propias. Agrega una para agrupar descripciones similares.', ruleHint: 'Las reglas se aplican a esta sesión sin distinguir mayúsculas. Se usa la primera coincidencia.',
    plan: 'Plan de cuatro semanas', planIntro: 'Distribuye tus acciones en cuatro semanas. Puedes cambiar la semana de cada una.', noActions: 'Todavía no hay acciones elegidas.', chooseFinding: 'Elige un hallazgo', weekNames: ['Semana 1', 'Semana 2', 'Semana 3', 'Semana 4'],
    verify: 'Revisa el cargo y sus condiciones', change: 'Decide si quieres cambiarlo o cancelarlo', monitor: 'Programa un recordatorio para revisar el próximo cargo', review: 'Compara el siguiente estado de cuenta con este',
    export: 'Exportar hallazgos', exportIntro: 'El CSV incluye los cargos de respaldo, los importes por moneda y las acciones elegidas.', includeOriginal: 'Incluir descripciones originales de los movimientos', download: 'Descargar CSV', close: 'Cerrar',
    noOriginal: 'Las descripciones originales se excluyen por defecto.', confidenceLabel: 'Confianza', currency: 'Moneda', amount: 'Importe', date: 'Fecha', merchantLabel: 'Comercio', categoryLabels: { subscription: 'Suscripciones', delivery: 'Pedidos a domicilio', fee: 'Comisiones', small: 'Gastos pequeños', other: 'Otras compras' },
    recurringLabel: 'Recurrente', duplicateLabel: 'Posible duplicado', otherFinding: 'Posible patrón', by: 'por', of: 'de', type: 'Tipo', currencies: 'Monedas', allCurrencies: 'Todas las monedas', status: 'Estado', active: 'Activo', protectedStatus: 'Protegido', discarded: 'Descartado', selected: 'Elegido',
    evidenceIds: 'Identificadores de cargos', evidenceDates: 'Fechas de los cargos', evidenceAmounts: 'Importes de los cargos', evidenceConcepts: 'Descripciones originales', actionSelected: 'En el plan', periods: 'Meses observados', frequency: 'Frecuencia', saveFile: 'Guardar CSV',
  },
  'fr-CA': {
    leaks: 'Pistes à vérifier', findings: 'constats', all: 'Tout', monthly: 'Mensuel', recurring: 'Récurrent', fees: 'Frais', duplicates: 'Doublons', dismissed: 'Écartés',
    movements: 'Opérations', searchTransactions: 'Rechercher des opérations', searchFindings: 'Rechercher des constats', allTypes: 'Tous les types', expense: 'Dépenses', refund: 'Remboursements', income: 'Revenus', transfer: 'Virements',
    noFindings: 'Aucun constat ne correspond à ces filtres.', noMovements: 'Aucune opération ne correspond à ces filtres.', addMovement: 'Ajouter une opération', selectFinding: 'Sélectionnez une piste pour voir les opérations à l’appui.',
    confidence: 'confiance', high: 'Élevée', medium: 'Moyenne', low: 'Faible', charges: 'débits', weekly: 'Hebdomadaire', monthlyFreq: 'Mensuelle', irregular: 'Irrégulière', observed: 'Mois observés',
    possiblePattern: 'Tendance possible', estimate: 'Réductions choisies', estimateNote: 'Une même dépense n’est comptée qu’une fois.',
    back: 'Retour aux constats', evidence: 'Opérations à l’appui', includePlan: 'Ajouter au plan de quatre semaines', removePlan: 'Retirer du plan', week: 'Semaine', editAmount: 'Montant à réduire', protect: 'Protéger cette catégorie', unprotect: 'Ne plus protéger cette catégorie', protected: 'Exclue des estimations',
    dismiss: 'Écarter le constat', restore: 'Rétablir le constat', normalize: 'Règles de regroupement', editRule: 'Modifier la règle', save: 'Enregistrer', cancel: 'Annuler', addRule: 'Ajouter une règle', removeRule: 'Supprimer la règle',
    match: 'La description contient', merchant: 'Nom du commerçant', category: 'Catégorie', noRules: 'Aucune règle personnalisée. Ajoutez-en une pour regrouper les descriptions correspondantes.', ruleHint: 'Les règles s’appliquent aux opérations de la session, sans distinction entre majuscules et minuscules. La première règle correspondante a priorité.',
    plan: 'Plan de quatre semaines', planIntro: 'Répartissez les actions choisies sur quatre semaines. Ajustez la semaine de chaque action au besoin.', noActions: 'Aucune action choisie pour le moment.', chooseFinding: 'Choisir un constat', weekNames: ['Semaine 1', 'Semaine 2', 'Semaine 3', 'Semaine 4'],
    verify: 'Vérifier le débit et ses conditions', change: 'Décider s’il faut le modifier ou l’annuler', monitor: 'Planifier un rappel pour vérifier le prochain débit', review: 'Comparer le prochain relevé à celui-ci',
    export: 'Exporter les constats', exportIntro: 'Le fichier CSV contient les opérations à l’appui, les montants par devise et les actions choisies.', includeOriginal: 'Inclure les descriptions d’origine des opérations', download: 'Télécharger le CSV', close: 'Fermer',
    noOriginal: 'Les descriptions originales sont exclues par défaut.', confidenceLabel: 'Confiance', currency: 'Devise', amount: 'Montant', date: 'Date', merchantLabel: 'Commerçant', categoryLabels: { subscription: 'Abonnements', delivery: 'Repas livrés', fee: 'Frais', small: 'Petits achats', other: 'Autres achats' },
    recurringLabel: 'Récurrent', duplicateLabel: 'Doublon possible', otherFinding: 'Tendance possible', by: 'par', of: 'sur', type: 'Type', currencies: 'Devises', allCurrencies: 'Toutes les devises', status: 'État', active: 'Actif', protectedStatus: 'Protégé', discarded: 'Écarté', selected: 'Choisi',
    evidenceIds: 'Numéros des opérations', evidenceDates: 'Dates des opérations', evidenceAmounts: 'Montants des opérations', evidenceConcepts: 'Descriptions d’origine', actionSelected: 'Au plan', periods: 'Mois observés', frequency: 'Fréquence', saveFile: 'Enregistrer le CSV',
  },
} as const

type Copy = (typeof copy)[Locale]

function useSmallViewport() {
  const [small, setSmall] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches)
  useEffect(() => {
    const query = window.matchMedia('(max-width: 760px)')
    const update = () => setSmall(query.matches)
    query.addEventListener('change', update)
    update()
    return () => query.removeEventListener('change', update)
  }, [])
  return small
}

function useDialogFocus(open: boolean, closeRef: React.RefObject<HTMLButtonElement | null>) {
  const previousFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!open) return
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    return () => {
      previousFocus.current?.focus()
    }
  }, [open, closeRef])
}

function trapTab(event: ReactKeyboardEvent<HTMLElement>, root: HTMLElement | null) {
  if (event.key !== 'Tab' || !root) return
  const focusable = Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'))
    .filter((element) => element.offsetParent !== null)
  if (!focusable.length) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

function ModalFrame({ title, closeLabel, onClose, children }: { title: string; closeLabel: string; onClose: () => void; children: ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  useDialogFocus(true, closeRef)
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {event.stopPropagation();onClose()}
    trapTab(event, rootRef.current)
  }
  return (
    <div className="ds-modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="ds-modal" role="dialog" aria-modal="true" aria-label={title} ref={rootRef} onKeyDown={onKeyDown}>
        <header className="ds-modal__header">
          <h2>{title}</h2>
          <button className="icon-button ds-icon-button" type="button" aria-label={closeLabel} onClick={onClose} ref={closeRef}><X size={18} weight="regular" /></button>
        </header>
        {children}
      </section>
    </div>
  )
}

function CategoryIcon({ category, className = '' }: { category: Finding['category'] | Category; className?: string }) {
  const props = { size: 19, weight: 'duotone' as const }
  let glyph: ReactNode
  switch (category) {
    case 'subscription': glyph = <Repeat {...props} />; break
    case 'delivery': glyph = <Truck {...props} />; break
    case 'fee': glyph = <Receipt {...props} />; break
    case 'small': glyph = <Coffee {...props} />; break
    case 'duplicate': glyph = <ArrowBendDownRight {...props} />; break
    case 'recurring': glyph = <Clock {...props} />; break
    default: glyph = <CurrencyCircleDollar {...props} />
  }
  return <span className={`ds-category-icon ${className}`} aria-hidden="true">{glyph}</span>
}

function categoryName(category: Finding['category'], t: Copy) {
  if (category === 'recurring') return t.recurringLabel
  if (category === 'duplicate') return t.duplicateLabel
  return t.categoryLabels[category]
}

function confidenceName(confidence: Finding['confidence'], t: Copy) {
  return confidence === 'high' ? t.high : confidence === 'medium' ? t.medium : t.low
}

function findingTitle(finding: Finding, entries: Entry[], t: Copy) {
  if (finding.category === 'duplicate') return t.duplicateLabel
  if (finding.category !== 'recurring') return categoryName(finding.category, t)
  const first = entries.find((entry) => finding.chargeIds.includes(entry.id))
  if (!first) return categoryName(finding.category, t)
  return first.merchant || categoryName(finding.category, t)
}

function findingHint(finding: Finding, t: Copy, locale: Locale) {
  const count = finding.chargeIds.length
  const unit = locale === 'es-MX' ? (count === 1 ? 'cargo' : 'cargos') : locale === 'fr-CA' ? (count === 1 ? 'débit' : 'débits') : (count === 1 ? 'charge' : 'charges')
  const countText = `${count} ${unit}`
  const value = confidenceName(finding.confidence, t)
  const confidence = locale === 'en-CA' ? `${value} ${t.confidence}` : `${t.confidence} ${value.toLocaleLowerCase(locale)}`
  return `${countText} · ${confidence}`
}

function findingMatches(finding: Finding, filter: FindingFilter, query: string, entries: Entry[], dismissedIds: Set<string>, t: Copy) {
  const isDismissed = dismissedIds.has(finding.id)
  if (filter === 'dismissed' && !isDismissed) return false
  if (filter !== 'dismissed' && isDismissed) return false
  if (filter === 'monthly' && finding.frequency !== 'monthly') return false
  if (filter === 'recurring' && finding.category !== 'recurring' && !finding.frequency) return false
  if (filter === 'fees' && finding.category !== 'fee') return false
  if (filter === 'duplicates' && finding.category !== 'duplicate') return false
  if (!query.trim()) return true
  const normalized = query.trim().toLocaleLowerCase()
  const title = findingTitle(finding, entries, t).toLocaleLowerCase()
  const category = categoryName(finding.category, t).toLocaleLowerCase()
  return title.includes(normalized) || category.includes(normalized) || finding.chargeIds.some((id) => id.toLocaleLowerCase().includes(normalized))
}

function movementTypeName(type: Row['kind'], t: Copy) {
  switch (type) {
    case 'expense': return t.expense
    case 'refund': return t.refund
    case 'income': return t.income
    default: return t.transfer
  }
}

function isoDate(value: string) {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString().slice(0, 10)
}

function periodLabel(value: string, locale: Locale) {
  if (/^\d{4}-\d{2}$/.test(value)) {
    return new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}-01T00:00:00Z`))
  }
  return dateLabel(value, locale)
}

function actionText(week: Week, t: Copy) {
  if (week === 1) return t.verify
  if (week === 2) return t.change
  if (week === 3) return t.monitor
  return t.review
}

function defaultWeek(finding: Finding): Week {
  if (finding.category === 'duplicate' || finding.category === 'fee') return 1
  if (finding.frequency === 'monthly' || finding.frequency === 'weekly') return 2
  return 3
}

function DashboardDialog({
  panel, t, locale, currency, conversions, analysis, memory, setMemory, activeFindings, onClose, onSelectFinding,
}: {
  panel: 'plan' | 'export'
  t: Copy
  locale: Locale
  currency: string
  conversions: DashboardProps['conversions']
  analysis: Analysis
  memory: DashboardMemory
  setMemory: React.Dispatch<React.SetStateAction<DashboardMemory>>
  activeFindings: Finding[]
  onClose: () => void
  onSelectFinding: (id: string) => void
}) {
  const [includeOriginal, setIncludeOriginal] = useState(false)
  const [downloaded, setDownloaded] = useState(false)
  const a = actionCopy(locale)
  const entries = new Map(analysis.entries.map(entry=>[entry.id,entry]))
  const planItems = activeFindings.filter(finding => memory.actions[finding.id]?.enabled &&
    finding.chargeIds.some(id=>!memory.protectedCategories.includes(entries.get(id)!.category)))
  const activeCuts: Cut[] = planItems.map((finding) => {
    return { findingId: finding.id, amount: memory.actions[finding.id]?.amount ?? finding.amount }
  })
  const estimate = savings(analysis, activeCuts, memory.protectedCategories)

  const updateWeek = (finding: Finding, week: Week) => setMemory((current) => ({
    ...current,
    actions: { ...current.actions, [finding.id]: { ...current.actions[finding.id], enabled: true, week, amount: current.actions[finding.id]?.amount ?? finding.amount } },
  }))

  const exportCsv = () => {
    const headers: string[] = [t.evidenceIds, t.category, t.currency, t.amount, t.confidenceLabel, t.frequency, t.periods, t.status, t.actionSelected, t.evidenceDates, t.evidenceAmounts, a.matched, a.action, a.chosen, a.week, a.fx]
    if (includeOriginal) headers.push(t.evidenceConcepts)
    const body = analysis.findings.map((finding) => {
      const evidence = finding.chargeIds.map((id) => entries.get(id)).filter((entry): entry is Entry => Boolean(entry))
      const isDismissed = memory.dismissed.includes(finding.id)
      const protectedCategories = evidence.map((entry) => entry.category)
      const isProtected = protectedCategories.length > 0 && protectedCategories.every((category) => memory.protectedCategories.includes(category))
      const action = memory.actions[finding.id]
      const chosen = action?.enabled && !isDismissed && !isProtected
      const row = [
        finding.chargeIds.join('|'),
        categoryName(finding.category, t),
        finding.currency,
        decimalString(finding.amount, finding.currency),
        confidenceName(finding.confidence, t),
        finding.frequency ? (finding.frequency === 'weekly' ? t.weekly : finding.frequency === 'monthly' ? t.monthlyFreq : t.irregular) : '',
        finding.periods.join('|'),
        isDismissed ? t.discarded : isProtected ? t.protectedStatus : t.active,
        chosen ? t.selected : '',
        evidence.map((entry) => isoDate(entry.date)).join('|'),
        evidence.map((entry) => decimalString(entry.amount, entry.currency)).join('|'),
        evidence.flatMap(entry=>entry.links).map(id=>entries.get(id)!).map(r=>[r.id,r.date,decimalString(r.amount,r.currency),r.currency].join(' ')).join('|'),
        actionLabel(locale,finding,action?.note),
        chosen ? decimalString(action.amount < finding.amount ? action.amount : finding.amount, finding.currency) : '',
        chosen ? String(action.week) : '',
        conversions.filter(fx=>fx.to===finding.currency).map(fx=>[fx.from,fx.to,fx.rate,fx.date,fx.source].join(' ')).join('|'),
      ]
      if (includeOriginal) row.push(evidence.map((entry) => entry.description).join('|'))
      return row
    })
    const csv = [headers, ...body].map((row) => row.map((cell) => csvCell(cell)).join(',')).join('\r\n')
    const file = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(file)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `spendsift-${locale}-${new Date().toISOString().slice(0, 10)}.csv`
    anchor.click()
    requestAnimationFrame(()=>URL.revokeObjectURL(url))
    setDownloaded(true)
  }

  return (
    <ModalFrame title={panel === 'plan' ? t.plan : t.export} closeLabel={t.close} onClose={onClose}>
      {panel === 'plan' ? (
        <div className="ds-dialog-content ds-plan-content">
          <p className="ds-dialog-intro">{t.planIntro}</p>
          <div className="ds-estimate-banner">
            <span className="ds-estimate-icon"><CurrencyCircleDollar size={18} weight="duotone" /></span>
            <span><strong>{t.estimate}</strong><small>{t.estimateNote}</small></span>
            <div className="ds-estimate-values">{Object.keys(estimate).length ? Object.entries(estimate).map(([code, amount]) => <strong key={code}>{money(amount, code, locale)}</strong>) : <strong>{money(0n, currency, locale)}</strong>}</div>
          </div>
          <div className="ds-plan-weeks">
            {([1, 2, 3, 4] as Week[]).map((week) => {
              const items = planItems.filter((finding) => memory.actions[finding.id]?.week === week)
              return (
                <section className="ds-week" key={week}>
                  <header><span className="ds-week-number">0{week}</span><h3>{t.weekNames[week - 1]}</h3><span className="ds-week-count">{items.length}</span></header>
                  {items.length ? items.map((finding) => (
                    <article className="ds-plan-item" key={finding.id}>
                      <CategoryIcon category={finding.category} />
                      <div className="ds-plan-item__main"><button className="ds-text-button" type="button" onClick={() => { onClose(); onSelectFinding(finding.id) }}>{findingTitle(finding, analysis.entries, t)}</button><p>{actionLabel(locale,finding,memory.actions[finding.id]?.note)}</p><strong>{money(memory.actions[finding.id].amount,finding.currency,locale)}</strong></div>
                      <label className="ds-week-select"><span className="ds-sr-only">{t.week}</span><select aria-label={`${t.week}: ${findingTitle(finding, analysis.entries, t)}`} value={week} onChange={(event) => updateWeek(finding, Number(event.currentTarget.value) as Week)}>{([1, 2, 3, 4] as Week[]).map((value) => <option value={value} key={value}>{t.weekNames[value - 1]}</option>)}</select><CaretDown size={13} aria-hidden="true" /></label>
                    </article>
                  )) : <p className="ds-week-empty">{actionText(week,t)}</p>}
                </section>
              )
            })}
          </div>
          {!planItems.length && <button className="secondary ds-dialog-choose" type="button" onClick={() => { onClose(); onSelectFinding(activeFindings[0]?.id ?? '') }} disabled={!activeFindings.length}><Plus size={16} />{t.chooseFinding}</button>}
        </div>
      ) : (
        <div className="ds-dialog-content ds-export-content">
          <p className="ds-dialog-intro">{t.exportIntro}</p>
          <label className="ds-checkbox-row"><input type="checkbox" checked={includeOriginal} onChange={(event) => setIncludeOriginal(event.currentTarget.checked)} /><span>{t.includeOriginal}<small>{t.noOriginal}</small></span></label>
          <div className="ds-export-summary"><span>{analysis.findings.length} {t.findings}</span><span>{analysis.entries.length} {t.movements.toLocaleLowerCase()}</span></div>
          <button className="primary ds-download-button" type="button" onClick={exportCsv}><DownloadSimple size={18} weight="bold" />{downloaded ? t.saveFile : t.download}</button>
        </div>
      )}
    </ModalFrame>
  )
}

function RuleDialog({ memory, setMemory, t, onClose, analysis, locale }: { analysis:Analysis; memory: DashboardMemory; setMemory: React.Dispatch<React.SetStateAction<DashboardMemory>>; t: Copy; onClose: () => void;locale:Locale }) {
  const updateRule = (index: number, value: Partial<Rule>) => setMemory((current) => ({
    ...current,
    rules: current.rules.map((rule, i) => i === index ? { ...rule, ...value, ...(value.match===undefined?{}:{patternHash:undefined,patternLength:undefined}) } : rule),
  }))
  return (
    <ModalFrame title={t.normalize} closeLabel={t.close} onClose={onClose}>
      <div className="ds-dialog-content ds-rules-content">
        <p className="ds-dialog-intro">{t.ruleHint}</p>
        <details className="ds-auto-rules"><summary>{t.merchant}</summary>
          {[...new Map(analysis.entries.map(entry=>[entry.description,entry])).values()].map(entry=>
            <button key={entry.description} type="button" onClick={()=>setMemory(current=>({...current,rules:[
              {match:entry.description,merchant:entry.merchant,category:entry.category,autoMerchant:true},
              ...current.rules.filter(rule=>rule.match!==entry.description)
            ]}))}>
              <span>{entry.description} → {entry.merchant} · {categoryName(entry.category,t)}</span>
              <span>{t.editRule}</span>
            </button>
          )}
        </details>
        {!memory.rules.length && <p className="ds-rules-empty">{t.noRules}</p>}
        <div className="ds-rule-list">
          {memory.rules.map((rule, index) => (
            <fieldset className="ds-rule" key={index}>
              <label><span>{rule.patternHash?statementCopy(locale).pattern:t.match}</span><input placeholder={rule.patternHash?statementCopy(locale).replace:undefined} value={rule.match} onChange={(event) => updateRule(index, { match: event.currentTarget.value })} /></label>
              <label><span>{t.merchant}</span><input value={rule.merchant} onChange={(event) => updateRule(index, { merchant: event.currentTarget.value,autoMerchant:false })} /></label>
              <label><span>{t.category}</span><select value={rule.category} onChange={(event) => updateRule(index, { category: event.currentTarget.value as Category })}>{CATEGORIES.map((category) => <option value={category} key={category}>{t.categoryLabels[category]}</option>)}</select></label>
              <button className="icon-button ds-remove-rule" type="button" aria-label={t.removeRule} onClick={() => setMemory((current) => ({ ...current, rules: current.rules.filter((_, i) => i !== index) }))}><Trash size={16} /></button>
            </fieldset>
          ))}
        </div>
        <button className="secondary ds-add-rule" type="button" onClick={() => setMemory((current) => ({ ...current, rules: [...current.rules, { match: '', merchant: '', category: 'other' }] }))}><Plus size={15} />{t.addRule}</button>
        <div className="ds-modal-actions"><button className="secondary" type="button" onClick={onClose}>{t.close}</button></div>
      </div>
    </ModalFrame>
  )
}

export default function Dashboard({ locale, rows, currency, conversions, onSummary, panel, onClose, onAdd, demo, history, onHistory,backup,restored,setRestored }: DashboardProps) {
  const t = copy[locale]
  const smallViewport = useSmallViewport()
  const [memory, setMemory] = useState<DashboardMemory>(()=>({...FALLBACK_MEMORY,rules:restored.rules??[]}))
  useEffect(()=>{
    setRestored(prev=>prev.rules&&prev.rules!==memory.rules?{...prev,rules:memory.rules}:prev)
  },[memory.rules,setRestored])
  const [findingFilter, setFindingFilter] = useState<FindingFilter>('active')
  const [findingQuery, setFindingQuery] = useState('')
  const [movementQuery, setMovementQuery] = useState('')
  const [movementFilter, setMovementFilter] = useState<MovementFilter>('all')
  const [currencyFilter, setCurrencyFilter] = useState('all')
  const [showFindingSearch, setShowFindingSearch] = useState(false)
  const [showMovementSearch, setShowMovementSearch] = useState(false)
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [detailsRuleOpen, setDetailsRuleOpen] = useState(false)
  const [ruleMatch, setRuleMatch] = useState('')
  const [ruleMerchant, setRuleMerchant] = useState('')
  const [ruleCategory, setRuleCategory] = useState<Category>('other')
  const [originalFocus, setOriginalFocus] = useState<HTMLElement | null>(null)
  const [cutText, setCutText] = useState('')
  const closeDetailRef = useRef<HTMLButtonElement>(null)
  const onSummaryRef = useRef(onSummary)

  useEffect(() => { onSummaryRef.current = onSummary }, [onSummary])

  const analysis = useMemo(() => analyze(rows, memory.rules), [rows, memory.rules])
  const categoriesById=useMemo(()=>new Map(analysis.entries.map(entry=>[entry.id,entry.category])),[analysis.entries])
  const dismissedIds = useMemo(() => new Set(memory.dismissed), [memory.dismissed])
  const protectedSet = useMemo(() => new Set(memory.protectedCategories), [memory.protectedCategories])
  const activeFindings = useMemo(() => analysis.findings.filter((finding) => !dismissedIds.has(finding.id)), [analysis.findings, dismissedIds])
  const chosenCuts = useMemo(() => activeFindings.filter((finding) => memory.actions[finding.id]?.enabled).map((finding) => ({
    findingId: finding.id,
    amount: memory.actions[finding.id]?.amount ?? finding.amount,
  })), [activeFindings, memory.actions])
  const proposedSavings = useMemo(() => savings(analysis, chosenCuts, memory.protectedCategories), [analysis, chosenCuts, memory.protectedCategories])

  useEffect(() => {
    const summary: Summary = { totals: analysis.totals, savings: proposedSavings, count: activeFindings.length }
    onSummaryRef.current(summary)
  }, [analysis.totals, proposedSavings, activeFindings.length])

  const selectedFinding = analysis.findings.find((finding) => finding.id === selectedFindingId) ?? null
  const selectedChargeIds = useMemo(() => new Set(selectedFinding?.chargeIds ?? []), [selectedFinding?.chargeIds])
  const selectedEvidence = selectedFinding ? analysis.entries.filter((entry) => selectedChargeIds.has(entry.id)) : []
  const selectedAction = selectedFinding ? memory.actions[selectedFinding.id] : undefined
  const selectedEvidenceCategories = Array.from(new Set(selectedEvidence.map((entry) => entry.category)))
  const selectedProtected = selectedEvidenceCategories.length > 0 && selectedEvidenceCategories.every((category) => protectedSet.has(category))
  const selectedDismissed = selectedFinding ? dismissedIds.has(selectedFinding.id) : false
  const relatedEvidence = selectedFinding ? analysis.entries.filter((entry) => entry.links.some((id) => selectedChargeIds.has(id)) && !selectedChargeIds.has(entry.id)) : []
  const inputMinor=selectedFinding ? parseAmount(cutText,selectedFinding.currency,decimalFor(locale)) : null
  const validCut=!!selectedFinding && inputMinor!==null && inputMinor>0n && inputMinor<=selectedFinding.amount

  useEffect(() => {
    if (selectedFinding) {
      const amount = memory.actions[selectedFinding.id]?.amount ?? selectedFinding.amount
      setCutText(decimalString(amount, selectedFinding.currency).replace('.', decimalFor(locale)))
    } else {
      setCutText('')
    }
  }, [selectedFinding?.id, selectedFinding?.amount, selectedFinding?.currency, locale])

  useEffect(() => {
    if (selectedFinding) {
      closeDetailRef.current?.focus({preventScroll:true})
      const tape=document.querySelector<HTMLElement>('.ds-movement-list')
      const first=tape?.querySelector<HTMLElement>('.ds-movement-row--linked')
      if(tape && first) tape.scrollTop += first.getBoundingClientRect().top - tape.getBoundingClientRect().top
    }
    if (!selectedFinding && originalFocus) {
      originalFocus.focus()
      setOriginalFocus(null)
    }
  }, [selectedFinding?.id, smallViewport, originalFocus])

  useEffect(() => {
    if (!selectedFinding || detailsRuleOpen || panel || rulesOpen) return
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if (event.key === 'Escape') setSelectedFindingId(null)
      else if (smallViewport && event.key === 'Tab') trapTab(event as unknown as ReactKeyboardEvent<HTMLElement>, document.querySelector<HTMLElement>('.ds-detail--mobile'))
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedFinding, smallViewport,detailsRuleOpen,panel,rulesOpen])

  const currencies = useMemo(() => Array.from(new Set(analysis.entries.map((entry) => entry.currency))).sort(), [analysis.entries])
  const filteredFindings = useMemo(() => analysis.findings.filter((finding) => findingMatches(finding, findingFilter, findingQuery, analysis.entries, dismissedIds, t)), [analysis.findings, findingFilter, findingQuery, analysis.entries, dismissedIds, t])
  const sortedEntries = useMemo(() => [...analysis.entries].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)), [analysis.entries])
  const filteredEntries = useMemo(() => sortedEntries.filter((entry) => {
    if (movementFilter !== 'all' && entry.kind !== movementFilter) return false
    if (currencyFilter !== 'all' && entry.currency !== currencyFilter) return false
    if (!movementQuery.trim()) return true
    const query = movementQuery.trim().toLocaleLowerCase()
    return entry.merchant.toLocaleLowerCase().includes(query) || entry.description.toLocaleLowerCase().includes(query) || categoryName(entry.category,t).toLocaleLowerCase().includes(query)
  }), [sortedEntries, movementFilter, currencyFilter, movementQuery, t])

  const selectFinding = useCallback((id: string,trigger?:HTMLElement) => {
    if (!id) return
    setOriginalFocus(trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null))
    const finding = analysis.findings.find((item) => item.id === id)
    if (finding) {
      const saved = memory.actions[id]?.amount ?? finding.amount
      setCutText(decimalString(saved, finding.currency).replace('.', decimalFor(locale)))
    }
    setSelectedFindingId(id)
  }, [analysis.findings, memory.actions, locale])

  const updateAction = (finding: Finding, update: Partial<{ enabled: boolean; week: Week; amount: bigint; note?: string }>) => {
    setMemory((current) => ({
      ...current,
      actions: {
        ...current.actions,
        [finding.id]: {
          note: current.actions[finding.id]?.note,
          enabled: current.actions[finding.id]?.enabled ?? false,
          week: current.actions[finding.id]?.week ?? defaultWeek(finding),
          amount: current.actions[finding.id]?.amount ?? finding.amount,
          ...update,
        },
      },
    }))
  }

  const setDismissed = (finding: Finding, dismiss: boolean) => setMemory((current) => ({
    ...current,
    dismissed: dismiss ? Array.from(new Set([...current.dismissed, finding.id])) : current.dismissed.filter((id) => id !== finding.id),
  }))

  const toggleProtected = (finding: Finding) => setMemory((current) => {
    const categories = Array.from(new Set(finding.chargeIds.map(id=>categoriesById.get(id)!)))
    const allProtected = categories.length > 0 && categories.every((category) => current.protectedCategories.includes(category))
    return {
      ...current,
      protectedCategories: allProtected
        ? current.protectedCategories.filter((item) => !categories.includes(item))
        : Array.from(new Set([...current.protectedCategories, ...categories])),
    }
  })

  const saveRule = () => {
    const match = ruleMatch.trim()
    const merchant = ruleMerchant.trim()
    if (!match || !merchant) return
    setMemory((current) => {
      const existingIndex = current.rules.findIndex((rule) => rule.match.toLocaleLowerCase() === match.toLocaleLowerCase())
      const rule = { match, merchant, category: ruleCategory }
      return { ...current, rules: existingIndex < 0 ? [...current.rules, rule] : current.rules.map((value, index) => index === existingIndex ? rule : value) }
    })
    setDetailsRuleOpen(false)
    setRuleMatch('')
    setRuleMerchant('')
  }

  const followUps=useFollowUps({
    analysis, rows, demo, locale, finding:selectedFinding, dismissed:selectedDismissed, history, openHistory:onHistory, close:onClose,
    rules:memory.rules,restored,setRestored,
    dismiss:()=>{if(selectedFinding)setDismissed(selectedFinding,true)},
  })
  const detailPanel = selectedFinding ? (
    <section className={`ds-detail${smallViewport ? ' ds-detail--mobile' : ''}`} role={smallViewport ? 'dialog' : 'region'} aria-modal={smallViewport ? 'true' : undefined} aria-label={`${t.evidence}: ${findingTitle(selectedFinding, analysis.entries, t)}`}>
      <header className="ds-detail__header">
        <button className="icon-button ds-back-button" type="button" onClick={() => setSelectedFindingId(null)} aria-label={t.back} ref={closeDetailRef}><ArrowLeft size={17} /></button>
        <div className="ds-detail__heading"><span>{t.evidence}</span><h3>{findingTitle(selectedFinding, analysis.entries, t)}</h3></div>
        <button className="icon-button ds-icon-button" type="button" onClick={() => setSelectedFindingId(null)} aria-label={t.close}><X size={17} /></button>
      </header>
      <div className="ds-detail__body">
        <div className="ds-detail-type"><CategoryIcon category={selectedFinding.category} /><span>{selectedFinding.chargeIds.length} {locale==="en-CA" ? (selectedEvidence.length===1?"charge":"charges") : locale==="fr-CA" ? (selectedEvidence.length===1?"opération":"opérations") : (selectedEvidence.length===1?"cargo":"cargos")}</span><span className={`ds-confidence ds-confidence--${selectedFinding.confidence}`}>{locale === 'en-CA' ? confidenceName(selectedFinding.confidence,t)+' '+t.confidence : t.confidenceLabel+' '+confidenceName(selectedFinding.confidence,t).toLocaleLowerCase(locale)}</span></div>
        <div className="ds-finding-facts">
          <div><span>{t.amount}</span><strong>{money(selectedFinding.amount, selectedFinding.currency, locale)}</strong></div>
          <div><span>{t.frequency}</span><strong>{selectedFinding.frequency ? (selectedFinding.frequency === 'weekly' ? t.weekly : selectedFinding.frequency === 'monthly' ? t.monthlyFreq : t.irregular) : t.irregular}</strong></div>
            <div><span>{t.observed}</span><strong>{selectedFinding.periods.length ? selectedFinding.periods.map((period) => periodLabel(period, locale)).join(', ') : '—'}</strong></div>
        </div>
        <p className="ds-suspicion-note">{locale === 'es-MX' ? 'Verifica los cargos antes de elegir un recorte.' : locale === 'fr-CA' ? 'Vérifiez les opérations ci-dessous avant de choisir une réduction.' : 'Check the charges below before choosing a cut.'}</p>
        {followUps.actions}
        <label className="ds-action-note">
          <span>{followCopy(locale).notes}</span>
          <textarea data-testid="action-note" rows={2} value={selectedAction?.note ?? actionLabel(locale,selectedFinding)}
            onChange={event=>updateAction(selectedFinding,{note:event.currentTarget.value})}
            onBlur={()=>{if(!selectedAction?.note?.trim())updateAction(selectedFinding,{note:undefined})}} />
        </label>
        <CutControl locale={locale} value={cutText} currency={selectedFinding.currency} valid={validCut}
          onChange={value=>{
            setCutText(value)
            const amount=parseAmount(value, selectedFinding.currency, decimalFor(locale))
            if(amount!==null && amount>0n && amount<=selectedFinding.amount)updateAction(selectedFinding,{amount})
          }}
          enabled={!!selectedAction?.enabled} disabled={!selectedAction?.enabled && (!validCut || selectedProtected || selectedDismissed)}
          onConfirm={()=>updateAction(selectedFinding,{enabled:!selectedAction?.enabled})}/>
        {selectedAction?.enabled && <label className="ds-week-control"><span>{t.week}</span><select value={selectedAction.week} onChange={(event) => updateAction(selectedFinding, { week: Number(event.currentTarget.value) as Week })}>{([1, 2, 3, 4] as Week[]).map((week) => <option value={week} key={week}>{t.weekNames[week - 1]}</option>)}</select><CaretDown size={14} /></label>}
        {selectedProtected && <p className="ds-protected-note"><ShieldCheck size={15} />{t.protected}</p>}
        <div className="ds-detail-actions">
          <button className={`secondary ds-protect-button${selectedProtected ? ' is-protected' : ''}`} type="button" aria-pressed={selectedProtected} onClick={() => toggleProtected(selectedFinding)}><ShieldCheck size={15} />{selectedProtected ? t.unprotect : t.protect}</button>
          {selectedDismissed && <button className="secondary" type="button" onClick={() => setDismissed(selectedFinding, false)}><ArrowCounterClockwise size={15} />{t.restore}</button>}
        </div>
        <section className="ds-evidence-list">
          <header><h4>{t.evidence}</h4><span>{selectedEvidence.length}</span></header>
          {selectedEvidence.map((entry) => (
            <div className="ds-evidence-row" key={entry.id}>
              <span className="ds-evidence-date">{dateLabel(entry.date, locale)}</span><span className="ds-evidence-copy"><strong>{entry.merchant}</strong>{entry.description!==entry.merchant && <small>{entry.description}</small>}<code>{entry.id}</code></span><strong>{money(entry.amount, entry.currency, locale)}</strong>
            </div>
          ))}
          {relatedEvidence.length > 0 && <div className="ds-linked-evidence"><span><ArrowBendDownRight size={14} />{locale === 'es-MX' ? 'Devoluciones o cargos vinculados' : locale === 'fr-CA' ? 'Remboursements ou débits liés' : 'Linked refunds or charges'}</span>{relatedEvidence.map((entry) => <div className="ds-evidence-row" key={entry.id}><span className="ds-evidence-date">{dateLabel(entry.date, locale)}</span><span className="ds-evidence-copy"><strong>{entry.merchant}</strong>{entry.description!==entry.merchant && <small>{entry.description}</small>}<code>{entry.id}</code></span><strong>{money(entry.amount, entry.currency, locale)}</strong></div>)}</div>}
        </section>
        <div className="ds-normalize-box">
          <div><strong>{t.normalize}</strong><small>{selectedEvidence[0]?.description} → {selectedEvidence[0]?.merchant}</small></div>
          <button className="secondary" type="button" onClick={() => { const entry = selectedEvidence[0]; setRuleMatch(entry?.description ?? ''); setRuleMerchant(entry?.merchant ?? ''); setRuleCategory(entry?.category ?? 'other'); setDetailsRuleOpen(true) }}><SlidersHorizontal size={15} />{t.editRule}</button>
        </div>
      </div>
    </section>
  ) : null

  return (
    <section className="ds-dashboard" aria-label={t.leaks}>
      <div className="ds-dashboard-grid">
        <section className="ds-panel ds-findings-panel">
          <header className="ds-panel-header">
            <div><h2>{t.leaks}<span className="ds-count">{filteredFindings.length}</span></h2></div>
            <div className="ds-head-controls">
              <label className="ds-select ds-heading-select"><span className="ds-sr-only">{t.leaks}</span><select value={findingFilter} onChange={(event) => setFindingFilter(event.currentTarget.value as FindingFilter)}>{(['active', 'monthly', 'recurring', 'fees', 'duplicates', 'dismissed'] as FindingFilter[]).map((filter) => <option key={filter} value={filter}>{filter==='active'?t.all:t[filter]}</option>)}</select><CaretDown size={13} /><Funnel className="ds-funnel" size={18}/></label>
              <button className={`icon-button ds-icon-button${showFindingSearch ? ' is-active' : ''}`} type="button" aria-label={t.searchFindings} aria-expanded={showFindingSearch} title={t.searchFindings} onClick={() => { if (showFindingSearch) setFindingQuery(''); setShowFindingSearch((value) => !value) }}><MagnifyingGlass size={17} /></button>
              <button className="icon-button ds-icon-button" type="button" aria-label={t.normalize} title={t.normalize} onClick={() => setRulesOpen(true)}><SlidersHorizontal size={17} /></button>
            </div>
          </header>
          <div className="ds-finding-toolbar" hidden={!showFindingSearch}>
            <label className="ds-search"><MagnifyingGlass size={15} /><input type="search" value={findingQuery} onChange={(event) => setFindingQuery(event.currentTarget.value)} placeholder={t.searchFindings} aria-label={t.searchFindings} /></label>
          </div>
          <div className={`ds-finding-content${selectedFinding && !smallViewport ? ' ds-finding-content--detail' : ''}`}>
            <div className="ds-finding-list" hidden={Boolean(selectedFinding && !smallViewport)}>
              {filteredFindings.length ? filteredFindings.map((finding) => {
                const selected = finding.id === selectedFindingId
                const categories = Array.from(new Set(finding.chargeIds.map(id=>categoriesById.get(id)!)))
                const isProtected = categories.length > 0 && categories.every((category) => protectedSet.has(category))
                return (
                  <FindingRow finding={finding} locale={locale} entries={analysis.entries} selected={selected} isProtected={isProtected} onOpen={el=>selectFinding(finding.id,el)} key={finding.id}/>
                )
              }) : <div className="ds-empty-state"><span className="ds-empty-icon"><Check size={20} /></span><strong>{t.noFindings}</strong>{findingFilter === 'active' && <button className="ds-text-button" type="button" onClick={onAdd}>{t.addMovement}</button>}</div>}
            </div>
            {selectedFinding && !smallViewport && detailPanel}
          </div>
        </section>

        <section className="ds-panel ds-movements-panel">
          <header className="ds-panel-header">
            <div><h2>{t.movements}<span className="ds-count">{filteredEntries.length}</span></h2></div>
            <div className="ds-head-controls">
              <label className="ds-select ds-heading-select"><span className="ds-sr-only">{t.type}</span><select value={movementFilter} onChange={(event) => setMovementFilter(event.currentTarget.value as MovementFilter)}><option value="all">{t.allTypes}</option>{(['expense', 'refund', 'income', 'transfer'] as Row['kind'][]).map((type) => <option value={type} key={type}>{movementTypeName(type, t)}</option>)}</select><CaretDown size={13} /><Funnel className="ds-funnel" size={18}/></label>
              <button className={`icon-button ds-icon-button${showMovementSearch ? ' is-active' : ''}`} type="button" aria-label={t.searchTransactions} aria-expanded={showMovementSearch} title={t.searchTransactions} onClick={() => { if (showMovementSearch) { setMovementQuery(''); setCurrencyFilter('all') }; setShowMovementSearch((value) => !value) }}><MagnifyingGlass size={17} /></button>
            </div>
          </header>
          <div className="ds-movement-toolbar" hidden={!showMovementSearch}>
            <label className="ds-search"><MagnifyingGlass size={15} /><input type="search" value={movementQuery} onChange={(event) => setMovementQuery(event.currentTarget.value)} placeholder={t.searchTransactions} aria-label={t.searchTransactions} /></label>
            <label className="ds-select"><span className="ds-sr-only">{t.currencies}</span><select value={currencyFilter} onChange={(event) => setCurrencyFilter(event.currentTarget.value)}><option value="all">{t.allCurrencies}</option>{currencies.map((code) => <option key={code} value={code}>{code}</option>)}</select><CaretDown size={13} /></label>
          </div>
          <div className="ds-movement-list" role="region" tabIndex={0} aria-label={t.movements}>
            {filteredEntries.length ? <TapeRows entries={filteredEntries} analysis={analysis} locale={locale} selectedChargeIds={selectedChargeIds}/> : <div className="ds-empty-state ds-empty-state--movement"><span className="ds-empty-icon"><MagnifyingGlass size={19} /></span><strong>{t.noMovements}</strong><button className="secondary" type="button" onClick={onAdd}><Plus size={15} />{t.addMovement}</button></div>}
          </div>
        </section>
      </div>

      {selectedFinding && smallViewport && <><button className="ds-sheet-backdrop" tabIndex={-1} type="button" aria-label={t.close} onClick={() => setSelectedFindingId(null)} />{detailPanel}</>}
      {detailsRuleOpen && <ModalFrame title={t.editRule} closeLabel={t.close} onClose={() => setDetailsRuleOpen(false)}><div className="ds-dialog-content ds-rule-edit-content"><label><span>{t.match}</span><input value={ruleMatch} onChange={(event) => setRuleMatch(event.currentTarget.value)} /></label><label><span>{t.merchant}</span><input value={ruleMerchant} onChange={(event) => setRuleMerchant(event.currentTarget.value)} /></label><label><span>{t.category}</span><select value={ruleCategory} onChange={(event) => setRuleCategory(event.currentTarget.value as Category)}>{CATEGORIES.map((category) => <option value={category} key={category}>{t.categoryLabels[category]}</option>)}</select></label><div className="ds-modal-actions"><button className="secondary" type="button" onClick={() => setDetailsRuleOpen(false)}>{t.cancel}</button><button className="primary" type="button" onClick={saveRule} disabled={!ruleMatch.trim() || !ruleMerchant.trim()}>{t.save}</button></div></div></ModalFrame>}
      {followUps.dialogs}
      {rulesOpen && <RuleDialog locale={locale} analysis={analysis} memory={memory} setMemory={setMemory} t={t} onClose={() => setRulesOpen(false)} />}
      {backup&&<Suspense fallback={null}><BackupPanel locale={locale} rules={memory.rules} followups={followUps.personal}
        prepareRules={async selected=>prepareRules(selected,rows)} onClose={onClose}
        onRestore={data=>{
          if(data.rules)setMemory(prev=>({...prev,rules:data.rules!}))
          if(data.followups)followUps.replace()
          setRestored(prev=>({...prev,...data}))
          onClose()
        }}/></Suspense>}
      {panel && <DashboardDialog panel={panel} t={t} locale={locale} currency={currency} conversions={conversions} analysis={analysis} memory={memory} setMemory={setMemory} activeFindings={activeFindings} onClose={onClose} onSelectFinding={selectFinding} />}
    </section>
  )
}

export function TapeRows({entries,analysis,locale,selectedChargeIds}:{
  entries:Entry[],analysis:Analysis,locale:Locale,selectedChargeIds:Set<string>
}) {
  const t=copy[locale]
  return entries.map((entry) => {
    const isLinked = selectedChargeIds.has(entry.id) || entry.links.some(id=>selectedChargeIds.has(id))
    const relation = entry.links.map((id) => analysis.entries.find((item) => item.id === id)).filter((item): item is Entry => Boolean(item))
    return (
      <article className={`ds-movement-row${isLinked ? ' ds-movement-row--linked' : ''}`} key={entry.id}>
        <time className="ds-tape-date" dateTime={entry.date}>{dateLabel(entry.date,locale)}</time><span className="ds-track" aria-hidden="true" />
        <div className="ds-movement-main">
          <strong title={entry.merchant}>{entry.merchant || entry.description}</strong>
          <span>{entry.kind==='expense' ? categoryName(entry.category,t) : movementTypeName(entry.kind,t)}</span>
          {relation.length > 0 && <small className="ds-refund-link"><ArrowBendDownRight size={13} />{locale === 'es-MX' ? `Vinculado con ${relation.map((item) => item.merchant).join(', ')}` : locale === 'fr-CA' ? `Lié à ${relation.map((item) => item.merchant).join(', ')}` : `Linked to ${relation.map((item) => item.merchant).join(', ')}`}</small>}
        </div>
        <strong className={`ds-movement-amount${entry.kind !== 'expense' ? ' ds-movement-amount--positive' : ''}`}>{entry.kind==='expense'?'−':entry.kind==='transfer'?'': '+'}{money(entry.amount, entry.currency, locale)}</strong>
      </article>
    )
  })

}

export function FindingRow({locale,finding,entries,selected=false,isProtected=false,onOpen,testId}:{
  locale:Locale,finding:Finding,entries:Entry[],selected?:boolean,isProtected?:boolean,
  onOpen:(button:HTMLButtonElement)=>void,testId?:string
}){
  const t=copy[locale]
  const title = findingTitle(finding, entries, t)
  return (
                  <button className={`ds-finding-row${selected ? ' is-selected' : ''}${isProtected ? ' is-protected' : ''}`} type="button" data-testid={testId} data-id={finding.id} aria-current={selected ? 'true' : undefined} onClick={event => onOpen(event.currentTarget)}>
                    <CategoryIcon category={finding.category} />
                    <span className="ds-finding-copy"><strong>{title}</strong><small>{findingHint(finding, t, locale)}{finding.frequency && <><i aria-hidden="true">·</i>{finding.frequency === 'weekly' ? t.weekly : finding.frequency === 'monthly' ? t.monthlyFreq : t.irregular}</>}</small></span>
                    <span className="ds-finding-amount"><strong>{money(finding.amount, finding.currency, locale)}</strong></span>
                    {isProtected && <ShieldCheck className="ds-row-shield" size={14} />}
                    <CaretRight className="ds-finding-chevron" size={16} />
                  </button>
  )
}

export function CutControl({locale,value,currency,valid,onChange,enabled,disabled,onConfirm,guide}:{
  locale:Locale,value:string,currency:string,valid:boolean,onChange:(next:string)=>void,
  enabled:boolean,disabled:boolean,onConfirm:()=>void,guide?:{label:string,preview:ReactNode}
}){
  const t=copy[locale]
  return <>
    <label className="ds-cut-control">
      <span>{t.editAmount}</span>
      <div>
        <input type="text" autoComplete="off" inputMode="decimal" value={value} aria-invalid={!valid}
          data-testid={guide?'guide-amount':undefined} aria-label={t.editAmount} onChange={e=>onChange(e.target.value)}/>
        <small>{currency}</small>
      </div>
    </label>
    {!valid && <p role="alert" className="ds-invalid">{actionCopy(locale).invalid}</p>}
    {guide?.preview}
    <button disabled={disabled} className={`ds-plan-toggle${enabled?' is-active':''}`} type="button"
      data-testid={guide?'guide-confirm':undefined} aria-pressed={guide?undefined:enabled} onClick={onConfirm}>
      <span className="ds-toggle-check">{(enabled||guide) && <Check size={13} weight="bold"/>}</span>
      <span>{guide?.label??(enabled?t.removePlan:t.includePlan)}</span>
    </button>
  </>
}
