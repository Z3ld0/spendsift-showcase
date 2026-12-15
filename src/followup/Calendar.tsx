import { useEffect, useRef, useState } from 'react'
import type { Locale } from '../contracts'
import { buildCalendarIcs, deviceTimeZone, localDateTimeToUtc } from './ics'
import './calendar.css'

type CalendarProps = { locale: Locale; date: string; estimated: boolean }

const copy = {
  'en-CA': {
    open: 'Add a calendar reminder',
    close: 'Hide calendar reminder',
    date: 'Event date',
    time: 'Time',
    alarm: 'Show an alert at the event time',
    download: 'Download .ics',
    remove: 'Remove draft',
    zone: (zone: string) => `Device time zone · ${zone}`,
    estimated: 'This follow-up date is an estimate. You can change the event date below.',
    confirmed: 'You can change the event date below.',
    instructions: 'Download the .ics file, open it and add the event to your calendar. Editing or deleting this draft in SpendSift won’t change a copy you’ve imported.',
    chooseDate: 'Choose an event date and time to download a reminder.',
    invalidDate: 'Choose a valid date and time. This local time may not exist because of a daylight-saving change.',
    downloaded: 'The calendar file is ready to open or import.',
    removed: 'The calendar draft was cleared. Imported copies are unchanged.',
  },
  'es-MX': {
    open: 'Agregar recordatorio de calendario',
    close: 'Ocultar recordatorio de calendario',
    date: 'Fecha del evento',
    time: 'Hora',
    alarm: 'Mostrar una alerta a la hora del evento',
    download: 'Descargar .ics',
    remove: 'Quitar borrador',
    zone: (zone: string) => `Zona horaria del dispositivo · ${zone}`,
    estimated: 'Esta fecha de seguimiento es estimada. Puedes cambiar la fecha del evento abajo.',
    confirmed: 'Puedes cambiar la fecha del evento abajo.',
    instructions: 'Descarga el archivo .ics, ábrelo y agrega el evento a tu calendario. Editar o borrar el borrador en SpendSift no cambia las copias ya importadas.',
    chooseDate: 'Elige una fecha y hora para descargar el recordatorio.',
    invalidDate: 'Elige una fecha y hora válidas. Es posible que esta hora local no exista por un cambio de horario.',
    downloaded: 'El archivo de calendario está listo para abrirse o importarse.',
    removed: 'Se borró el borrador del calendario. Las copias importadas no cambian.',
  },
  'fr-CA': {
    open: 'Ajouter un rappel au calendrier',
    close: 'Masquer le rappel au calendrier',
    date: 'Date de l’événement',
    time: 'Heure',
    alarm: 'Afficher une alerte à l’heure de l’événement',
    download: 'Télécharger le fichier .ics',
    remove: 'Effacer le brouillon',
    zone: (zone: string) => `Fuseau horaire de l’appareil · ${zone}`,
    estimated: 'Cette date de suivi est estimée. Vous pouvez modifier la date de l’événement ci-dessous.',
    confirmed: 'Vous pouvez modifier la date de l’événement ci-dessous.',
    instructions: 'Téléchargez le fichier .ics, ouvrez-le et ajoutez l’événement à votre calendrier. Si vous modifiez ou supprimez le brouillon dans SpendSift, les copies importées restent intactes.',
    chooseDate: 'Choisissez une date et une heure pour télécharger le rappel.',
    invalidDate: 'Choisissez une date et une heure valides. Cette heure locale peut ne pas exister à cause d’un changement d’heure.',
    downloaded: 'Le fichier calendrier est prêt à ouvrir ou à importer.',
    removed: 'Le brouillon calendrier a été effacé. Les copies importées restent inchangées.',
  },
} satisfies Record<Locale, {
  open: string
  close: string
  date: string
  time: string
  alarm: string
  download: string
  remove: string
  zone: (zone: string) => string
  estimated: string
  confirmed: string
  instructions: string
  chooseDate: string
  invalidDate: string
  downloaded: string
  removed: string
}>

export default function Calendar({ locale, date, estimated }: CalendarProps) {
  const [expanded, setExpanded] = useState(false)
  const [eventDate, setEventDate] = useState(date)
  const [eventTime, setEventTime] = useState('')
  const [alarm, setAlarm] = useState(false)
  const [hasDraft, setHasDraft] = useState(Boolean(date))
  const [status, setStatus] = useState('')
  const dateInput = useRef<HTMLInputElement>(null)
  const timeZone = deviceTimeZone()
  const strings = copy[locale]
  const start = eventDate ? localDateTimeToUtc(eventDate, eventTime, timeZone) : null
  const valid = start !== null

  useEffect(() => {
    setEventDate(date)
    setStatus('')
    setHasDraft(Boolean(date))
  }, [date])

  useEffect(() => {
    if (expanded) dateInput.current?.focus()
  }, [expanded])

  function updateDate(value: string) {
    setEventDate(value)
    setHasDraft(true)
    setStatus('')
  }

  function updateTime(value: string) {
    setEventTime(value)
    setHasDraft(true)
    setStatus('')
  }

  function updateAlarm(value: boolean) {
    setAlarm(value)
    if (value) setHasDraft(true)
    setStatus('')
  }

  function download() {
    if (!valid) {
      setStatus(strings.invalidDate)
      return
    }
    const contents = buildCalendarIcs({ date: eventDate, time: eventTime, alarm, locale, timeZone })
    const anchor = document.createElement('a')
    anchor.href = `data:text/calendar;charset=utf-8,${encodeURIComponent(contents)}`
    anchor.download = 'reminder.ics'
    anchor.hidden = true
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    setStatus(strings.downloaded)
  }

  function removeDraft() {
    setEventDate('')
    setEventTime('')
    setAlarm(false)
    setHasDraft(false)
    setStatus(strings.removed)
  }

  return (
    <section className="calendar" aria-label={strings.open}>
      <button
        className="calendar-toggle"
        type="button"
        data-testid="calendar-open"
        aria-expanded={expanded}
        aria-controls="calendar-editor"
        onClick={() => setExpanded((current) => !current)}
      >
        <span>{expanded ? strings.close : strings.open}</span>
        <span aria-hidden="true" className={`calendar-chevron${expanded ? ' is-open' : ''}`}>⌄</span>
      </button>
      {expanded && (
        <div className="calendar-editor" id="calendar-editor">
          {eventDate && estimated && eventDate===date && <p className="calendar-note">{strings.estimated}</p>}
          <div className="calendar-fields">
            <label className="calendar-field" htmlFor="calendar-date">
              <span>{strings.date}</span>
              <input
                ref={dateInput}
                id="calendar-date"
                data-testid="calendar-date"
                type="date"
                value={eventDate}
                onChange={(event) => updateDate(event.target.value)}
                aria-describedby="calendar-hint"
              />
            </label>
            <label className="calendar-field" htmlFor="calendar-time">
              <span>{strings.time}</span>
              <input
                id="calendar-time"
                data-testid="calendar-time"
                type="time"
                value={eventTime}
                onChange={(event) => updateTime(event.target.value)}
                aria-describedby="calendar-hint"
              />
            </label>
          </div>
          <p className="calendar-zone">{strings.zone(timeZone)}</p>
          {start&&<strong className="calendar-preview" aria-live="polite">{new Intl.DateTimeFormat(locale,{timeZone,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'shortOffset'}).format(start)}</strong>}
          <label className="calendar-alarm" htmlFor="calendar-alarm">
            <input
              id="calendar-alarm"
              data-testid="calendar-alarm"
              type="checkbox"
              checked={alarm}
              onChange={(event) => updateAlarm(event.target.checked)}
            />
            <span>{strings.alarm}</span>
          </label>
          <p className="calendar-hint" id="calendar-hint" aria-live="polite">
            {!eventDate || !eventTime ? strings.chooseDate : !valid ? strings.invalidDate : ''}
          </p>
          <p className="calendar-note">{strings.instructions}</p>
          <div className="calendar-actions">
            <button className="calendar-download" type="button" data-testid="calendar-download" onClick={download} disabled={!valid}>
              {strings.download}
            </button>
            {hasDraft && (
              <button className="calendar-remove" type="button" data-testid="calendar-remove" onClick={removeDraft}>
                {strings.remove}
              </button>
            )}
          </div>
          <p
            className="calendar-status"
            role={status === strings.invalidDate ? 'alert' : 'status'}
            aria-live={status === strings.invalidDate ? 'assertive' : 'polite'}
          >
            {status}
          </p>
        </div>
      )}
    </section>
  )
}
