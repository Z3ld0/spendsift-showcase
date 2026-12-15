import type { Locale } from '../contracts'

const CANONICAL_ORIGIN = 'https://www.ycojuc.dev'
const DEFAULT_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const formatters = new Map<string, Intl.DateTimeFormat>()

function dateFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA-u-ca-gregory-nu-latn', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    formatters.set(timeZone, formatter)
  }
  return formatter
}

function utcEpoch(year: number, month: number, day: number, hour: number, minute: number, second = 0): number {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(hour, minute, second, 0)
  return date.getTime()
}

function zonedParts(epoch: number, timeZone: string): number[] | null {
  try {
    const parts = dateFormatter(timeZone).formatToParts(new Date(epoch))
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    return ['year', 'month', 'day', 'hour', 'minute', 'second'].map((key) => Number(values[key]))
  } catch {
    return null
  }
}

function offsetAt(epoch: number, timeZone: string): number | null {
  const parts = zonedParts(epoch, timeZone)
  if (!parts || parts.some((part) => !Number.isFinite(part))) return null
  return utcEpoch(parts[0], parts[1], parts[2], parts[3], parts[4], parts[5]) - epoch
}

/** Convert a wall-clock date and time in an IANA time zone to its UTC instant.
 * Ambiguous times during a fall-back change use the earlier instant.
 * Non-existent times during a spring-forward change return null.
 */
export function localDateTimeToUtc(date: string, time: string, timeZone = DEFAULT_TIME_ZONE): Date | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(time)
  if (!dateMatch || !timeMatch) return null

  const [, yearText, monthText, dayText] = dateMatch
  const [, hourText, minuteText] = timeMatch
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const hour = Number(hourText)
  const minute = Number(minuteText)
  const wallClock = utcEpoch(year, month, day, hour, minute)
  const check = new Date(wallClock)
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day ||
      hour > 23 || minute > 59) return null

  const offsets = new Set<number>()
  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    const offset = offsetAt(wallClock + hours * 60 * 60 * 1000, timeZone)
    if (offset === null) return null
    offsets.add(offset)
  }

  const matches: number[] = []
  for (const offset of offsets) {
    const candidate = wallClock - offset
    const parts = zonedParts(candidate, timeZone)
    if (parts && parts[0] === year && parts[1] === month && parts[2] === day &&
        parts[3] === hour && parts[4] === minute && parts[5] === 0) matches.push(candidate)
  }
  if (matches.length === 0) return null
  return new Date(Math.min(...matches))
}

export function deviceTimeZone(): string {
  return DEFAULT_TIME_ZONE
}

function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;')
}

/** Fold an iCalendar content line without splitting UTF-8 characters. */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder()
  let result = ''
  let column = 0
  for (const character of line) {
    const length = encoder.encode(character).length
    if (column + length > 75) {
      result += '\r\n '
      column = 1
    }
    result += character
    column += length
  }
  return result
}

export function appCalendarUrl(baseUrl = import.meta.env.BASE_URL): string {
  const path = new URL(baseUrl, `${CANONICAL_ORIGIN}/`).pathname
  const url = new URL(path, `${CANONICAL_ORIGIN}/`)
  url.search = ''
  url.hash = ''
  return url.href
}

const titles: Record<Locale, string> = {
  'en-CA': 'Reminder',
  'es-MX': 'Recordatorio',
  'fr-CA': 'Rappel',
}

export type CalendarIcsOptions = {
  date: string
  time: string
  alarm: boolean
  locale: Locale
  createdAt?: Date
  uid?: string
  timeZone?: string
  baseUrl?: string
}

function createUid(): string {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `${random}@www.ycojuc.dev`
}

function formatUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** Build a neutral RFC 5545 calendar event containing no charge details. */
export function buildCalendarIcs(options: CalendarIcsOptions): string {
  const start = localDateTimeToUtc(options.date, options.time, options.timeZone)
  if (!start) throw new RangeError('Invalid local calendar date or time')
  const createdAt = options.createdAt ?? new Date()
  if (Number.isNaN(createdAt.getTime())) throw new RangeError('Invalid calendar creation time')
  const uid = options.uid ?? createUid()
  if (!/^[\w.-]+@www\.ycojuc\.dev$/i.test(uid)) throw new RangeError('Invalid calendar UID')

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//www.ycojuc.dev//Reminder//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatUtc(createdAt)}`,
    `DTSTART:${formatUtc(start)}`,
    `SUMMARY:${escapeText(titles[options.locale])}`,
    `URL:${appCalendarUrl(options.baseUrl)}`,
  ]
  if (options.alarm) {
    lines.push(
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeText(titles[options.locale])}`,
      'TRIGGER:PT0S',
      'END:VALARM',
    )
  }
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`
}
