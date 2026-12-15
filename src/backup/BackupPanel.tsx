import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Modal } from '../Dialogs'
import type { Locale, Rule } from '../contracts'
import { dateLabel, money } from '../format'
import type { FollowUp } from '../followup/ledger'
import { decryptBackup, encryptBackup, type BackupData } from './vault'
import { backupCopy } from './copy'
import { normalize } from './rules'
import './backup.css'

type BackupPanelProps = {
  locale: Locale
  rules: Rule[]
  followups: FollowUp[]
  prepareRules: (rules: Rule[]) => Promise<Rule[]>
  onRestore: (data: BackupData) => void
  onClose: () => void
}
type Operation = 'create' | 'restore' | null
type CheckedGroupProps = {
  testId: string
  label: string
  checked: boolean
  mixed: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}

function CheckedGroup({ testId, label, checked, mixed, disabled, onChange }: CheckedGroupProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = mixed
  }, [mixed])
  return <input
    ref={inputRef}
    type="checkbox"
    data-testid={testId}
    aria-label={label}
    checked={checked}
    disabled={disabled}
    onChange={event => onChange(event.currentTarget.checked)}
  />
}

function errorCode(error: unknown): string | undefined {
  return error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined
}

export default function BackupPanel({ locale, rules, followups, prepareRules, onRestore, onClose }: BackupPanelProps) {
  const t = backupCopy(locale)
  const [tab, setTab] = useState<'create' | 'restore'>('create')
  const [selectedRules, setSelectedRules] = useState<Set<number>>(() => new Set(rules.map((_, index) => index)))
  const [selectedFollowups, setSelectedFollowups] = useState<Set<number>>(() => new Set(followups.map((_, index) => index)))
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [ciphertext, setCiphertext] = useState<string | null>(null)
  const [preview, setPreview] = useState<BackupData | null>(null)
  const [operation, setOperation] = useState<Operation>(null)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const generation = useRef(0)
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const review = useRef<HTMLElement>(null)
  const download = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const target = preview ? review.current : ciphertext ? download.current : null
    target?.focus({ preventScroll:true })
    target?.scrollIntoView({ block:preview?'start':'nearest' })
  },[preview,ciphertext])

  useEffect(() => {
    generation.current += 1
    setOperation(null)
    setSelectedRules(new Set(rules.map((_, index) => index)))
    setCiphertext(null)
  }, [rules])

  useEffect(() => {
    generation.current += 1
    setOperation(null)
    setSelectedFollowups(new Set(followups.map((_, index) => index)))
    setCiphertext(null)
  }, [followups])

  useEffect(() => () => { generation.current += 1 }, [])

  const cancelOperation = () => {
    generation.current += 1
    setOperation(null)
  }

  const closePanel = () => {
    cancelOperation()
    onClose()
  }

  const resetCreateResult = () => {
    cancelOperation()
    setCiphertext(null)
    setError('')
    setFormError('')
  }

  const resetRestoreResult = () => {
    cancelOperation()
    setPreview(null)
    setError('')
  }

  const selectTab = (next: 'create' | 'restore', focus = false) => {
    if (tab === next) return
    cancelOperation()
    setTab(next)
    setPassword('')
    setRepeat('')
    setFile(null)
    setError('')
    setFormError('')
    setCiphertext(null)
    setPreview(null)
    if (focus) requestAnimationFrame(() => tabRefs.current[next === 'create' ? 0 : 1]?.focus())
  }

  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>, current: 'create' | 'restore') => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 'create' : event.key === 'End' ? 'restore' : current === 'create' ? 'restore' : 'create'
    selectTab(next, true)
  }

  const createBackup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setFormError('')
    if (password.length === 0) {
      setFormError(t('passwordRequired'))
      return
    }
    if (password !== repeat) {
      setFormError(t('passwordMismatch'))
      return
    }
    if (selectedRules.size === 0 && selectedFollowups.size === 0) {
      setFormError(t('noSelection'))
      return
    }
    setCiphertext(null)
    const task = ++generation.current
    setOperation('create')
    try {
      const selected = rules.filter((_, index) => selectedRules.has(index))
      if (selected.some(rule=>!rule.patternHash&&!normalize(rule.match))) {
        setFormError(t('missingPattern'))
        return
      }
      const data: BackupData = {}
      if (selected.length) data.rules = await prepareRules(selected)
      if (task !== generation.current) return
      const selectedRecords = followups.filter((_, index) => selectedFollowups.has(index))
      if (selectedRecords.length) data.followups = selectedRecords
      const encrypted = await encryptBackup(data, password)
      if (task !== generation.current) return
      setCiphertext(encrypted)
    } catch (cause) {
      if (task === generation.current) {
        const code = errorCode(cause)
        setError(code === 'app' ? t('errorApp') : code === 'version' ? t('errorVersion') : code === 'invalid' ? t('errorInvalid') : code === 'password' ? t('errorPassword') : code === 'crypto' ? t('errorCrypto') : t('errorGeneric'))
      }
    } finally {
      if (task === generation.current) setOperation(null)
    }
  }

  const downloadBackup = () => {
    if (!ciphertext) return
    const blob = new Blob([ciphertext], { type: 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `spendsift-backup-${new Date().toISOString().slice(0, 10)}.spendsift`
    anchor.hidden = true
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  const unlockBackup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setPreview(null)
    if (!file) {
      setError(t('noFile'))
      return
    }
    if (!password) {
      setError(t('passwordRequired'))
      return
    }
    const task = ++generation.current
    const selectedFile = file
    const selectedPassword = password
    setOperation('restore')
    try {
      const raw = await selectedFile.text()
      if (task !== generation.current) return
      const result = await decryptBackup(raw, selectedPassword)
      if (task !== generation.current) return
      setPreview(result)
    } catch (cause) {
      if (task === generation.current) {
        const code = errorCode(cause)
        setError(code === 'app' ? t('errorApp') : code === 'version' ? t('errorVersion') : code === 'invalid' ? t('errorInvalid') : code === 'password' ? t('errorPassword') : code === 'crypto' ? t('errorCrypto') : t('errorInvalid'))
      }
    } finally {
      if (task === generation.current) setOperation(null)
    }
  }

  const allRules = rules.length > 0 && selectedRules.size === rules.length
  const allFollowups = followups.length > 0 && selectedFollowups.size === followups.length
  const rulesMixed = selectedRules.size > 0 && !allRules
  const followupsMixed = selectedFollowups.size > 0 && !allFollowups
  const hasRules = preview !== null && Object.hasOwn(preview, 'rules')
  const hasFollowups = preview !== null && Object.hasOwn(preview, 'followups')
  const hasSections = hasRules || hasFollowups

  const toggleSelection = (setter: typeof setSelectedRules, index: number, checked: boolean) => {
    resetCreateResult()
    setter(current => {
      const next = new Set(current)
      if (checked) next.add(index)
      else next.delete(index)
      return next
    })
  }

  return <Modal locale={locale} title={t('title')} onClose={closePanel} wide>
    <div className="backup-panel">
      <div className="segmented backup-tabs" role="tablist" aria-label={t('title')}>
        <button
          ref={element => { tabRefs.current[0] = element }}
          type="button" role="tab" id="backup-create-tab-button" aria-controls={tab==='create'?'backup-create-panel':undefined}
          aria-selected={tab === 'create'} tabIndex={tab === 'create' ? 0 : -1} data-testid="backup-create-tab"
          data-focus onClick={() => selectTab('create')} onKeyDown={event => handleTabKey(event, 'create')}
        >{t('createTab')}</button>
        <button
          ref={element => { tabRefs.current[1] = element }}
          type="button" role="tab" id="backup-restore-tab-button" aria-controls={tab==='restore'?'backup-restore-panel':undefined}
          aria-selected={tab === 'restore'} tabIndex={tab === 'restore' ? 0 : -1} data-testid="backup-restore-tab"
          onClick={() => selectTab('restore')} onKeyDown={event => handleTabKey(event, 'restore')}
        >{t('restoreTab')}</button>
      </div>

      {tab === 'create' ? <section id="backup-create-panel" role="tabpanel" aria-labelledby="backup-create-tab-button" className="backup-content">
        <p className="backup-intro">{t('privacyCreate')}</p>
        <form onSubmit={event => void createBackup(event)}>
          <fieldset className="backup-group">
            <legend>{t('rules')}</legend>
            <label className="backup-select-all">
              <CheckedGroup testId="backup-rules" label={t('selectAllRules')} checked={allRules} mixed={rulesMixed} disabled={!rules.length} onChange={checked => { resetCreateResult(); setSelectedRules(checked ? new Set(rules.map((_, index) => index)) : new Set()) }} />
              <span>{t('selectAllRules')} <small>{rules.length}</small></span>
            </label>
            {rules.length ? <div className="backup-choice-list">
              {rules.map((rule, index) => <label className="backup-choice" key={`${rule.merchant}:${index}`}>
                <input type="checkbox" data-testid="backup-rule" checked={selectedRules.has(index)} onChange={event => toggleSelection(setSelectedRules, index, event.currentTarget.checked)} />
                <span className="backup-choice-copy"><strong>{rule.merchant||t('automatic')}</strong><small>{t(rule.category)} · {rule.patternHash?t('patternPrivate'):<code>{rule.match||t('emptyPattern')}</code>}</small></span>
              </label>)}
            </div> : <p className="backup-empty">{t('noRules')}</p>}
          </fieldset>

          <fieldset className="backup-group">
            <legend>{t('followups')}</legend>
            <label className="backup-select-all">
              <CheckedGroup testId="backup-followups" label={t('selectAllFollowups')} checked={allFollowups} mixed={followupsMixed} disabled={!followups.length} onChange={checked => { resetCreateResult(); setSelectedFollowups(checked ? new Set(followups.map((_, index) => index)) : new Set()) }} />
              <span>{t('selectAllFollowups')} <small>{followups.length}</small></span>
            </label>
            {followups.length ? <div className="backup-choice-list">
              {followups.map((record, index) => <label className="backup-choice" key={`${record.key}:${index}`}>
                <input type="checkbox" data-testid="backup-followup" checked={selectedFollowups.has(index)} onChange={event => toggleSelection(setSelectedFollowups, index, event.currentTarget.checked)} />
                <span className="backup-choice-copy"><strong>{t(record.action === 'review' ? 'actionReview' : 'actionChange')} · {money(record.potential, record.currency, locale)}</strong><small>{t(record.period)}{record.date ? ` · ${dateLabel(record.date,locale)}` : ''} · #{index+1}</small></span>
              </label>)}
            </div> : <p className="backup-empty">{t('noFollowups')}</p>}
          </fieldset>

          <p className="backup-field-hint">{t('passwordHint')}</p>
          <label className="backup-field"><span>{t('passphrase')}</span><input data-testid="backup-password" type="password" autoComplete="new-password" value={password} onChange={event => { resetCreateResult(); setPassword(event.currentTarget.value) }} aria-invalid={formError === t('passwordRequired') || formError === t('passwordMismatch')} /></label>
          <label className="backup-field"><span>{t('repeatPassword')}</span><input data-testid="backup-repeat" type="password" autoComplete="new-password" value={repeat} onChange={event => { resetCreateResult(); setRepeat(event.currentTarget.value) }} aria-invalid={formError === t('passwordMismatch')} /></label>
          {formError && <p className="backup-error" role="alert">{formError}</p>}
          {error && <p className="backup-error" role="alert">{error}</p>}
          {operation === 'create' && <p className="backup-status" role="status">{t('preparing')}</p>}
          {ciphertext && <p className="backup-status" role="status">{t('ready')}</p>}
          {selectedRules.size === 0 && selectedFollowups.size === 0 && <p className="backup-field-hint" role="status">{t('noSelection')}</p>}
          <button className="primary backup-submit" type="submit" data-testid="backup-prepare" disabled={operation !== null || (selectedRules.size === 0 && selectedFollowups.size === 0)}>{t('prepare')}</button>
          {ciphertext && <div className="backup-download-wrap"><p>{t('downloadInfo')}</p><button ref={download} className="secondary" type="button" data-testid="backup-download" onClick={downloadBackup}>{t('download')}</button></div>}
        </form>
      </section> : <section id="backup-restore-panel" role="tabpanel" aria-labelledby="backup-restore-tab-button" className="backup-content">
        <p className="backup-intro">{t('fileHint')}</p>
        <form onSubmit={event => void unlockBackup(event)}>
          <label className="backup-field"><span>{t('chooseFile')}</span>
            <span className="backup-picker"><b>{t('browse')}</b><span>{file?.name??'.spendsift'}</span>
              <input data-testid="backup-file" type="file" accept=".spendsift,application/octet-stream" onChange={event => { resetRestoreResult(); setFile(event.currentTarget.files?.[0] ?? null) }} />
            </span>
          </label>
          <label className="backup-field"><span>{t('passphrase')}</span><input data-testid="backup-password" type="password" autoComplete="current-password" value={password} onChange={event => { resetRestoreResult(); setCiphertext(null); setFormError(''); setPassword(event.currentTarget.value) }} aria-invalid={error === t('passwordRequired') || error === t('errorPassword')} /></label>
          {error && <p className="backup-error" role="alert">{error}</p>}
          {operation === 'restore' && <p className="backup-status" role="status">{t('unlocking')}</p>}
          <button className="primary backup-submit" type="submit" data-testid="backup-unlock" disabled={operation !== null}>{t('unlock')}</button>
        </form>
        {preview && <section ref={review} tabIndex={-1} className="backup-preview" aria-labelledby="backup-preview-title" data-testid="backup-preview">
          <h3 id="backup-preview-title">{t('previewTitle')}</h3>
          <p>{t('previewIntro')}</p>
          <p className="backup-note">{t('absentSections')}</p>
          {!hasSections ? <p className="backup-error" role="status">{t('noSections')}</p> : <>
            {hasRules && <section className="backup-preview-section">
              <h4>{t('rules')} · {preview.rules!.length}</h4>
              <ul>{preview.rules!.map((rule, index) => {
                return <li className="backup-preview-item" key={`${rule.merchant}:${index}`}><strong>{rule.merchant||t('automatic')}</strong><small>{t(rule.category)} · {t('patternPrivate')}</small></li>
              })}</ul>
            </section>}
            {hasFollowups && <section className="backup-preview-section">
              <h4>{t('followups')} · {preview.followups!.length}</h4>
              <ul>{preview.followups!.map((record, index) => <li className="backup-preview-item" key={`${record.key}:${index}`}>
                <strong>{t(record.action === 'review' ? 'actionReview' : 'actionChange')} · {money(record.potential, record.currency, locale)}</strong>
                <small>{t(record.period)}{record.date ? ` · ${dateLabel(record.date,locale)}` : ''}{record.estimated ? ` · ${t('estimated')}` : ''}</small>
                {record.reported !== null && <small>{t('reported')} · {money(record.reported, record.currency, locale)}{record.outcome ? ` · ${t(record.outcome === 'cancelled' ? 'outcomeCancelled' : record.outcome === 'reduced' ? 'outcomeReduced' : 'outcomeKept')}` : ''}</small>}
              </li>)}</ul>
            </section>}
          </>}
          {hasSections && <button className="primary backup-submit" type="button" data-testid="backup-confirm" onClick={() => onRestore(preview)}>{t('confirmRestore')}</button>}
        </section>}
      </section>}

      <div className="actions backup-actions"><button className="secondary" type="button" data-testid="backup-cancel" onClick={closePanel}>{t('cancel')}</button></div>
    </div>
  </Modal>
}
