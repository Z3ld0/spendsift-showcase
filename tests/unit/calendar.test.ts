import { describe, expect, it } from 'vitest'
import { appCalendarUrl, buildCalendarIcs, foldIcsLine, localDateTimeToUtc } from '../../src/followup/ics'

const fixedStamp = new Date('2024-06-01T12:00:00.000Z')

describe('calendar reminders', () => {
  it('writes a UTF-8 RFC 5545 event with CRLF lines and a neutral title and file URL', () => {
    const content = buildCalendarIcs({
      date: '2024-07-15',
      time: '12:34',
      timeZone: 'America/Toronto',
      locale: 'es-MX',
      alarm: false,
      createdAt: fixedStamp,
      uid: 'unit-test@www.ycojuc.dev',
      baseUrl: '/spendsift/',
    })

    expect(content).toContain('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')
    expect(content).toContain('DTSTAMP:20240601T120000Z\r\n')
    expect(content).toContain('DTSTART:20240715T163400Z\r\n')
    expect(content).toContain('SUMMARY:Recordatorio\r\n')
    expect(content).toContain('URL:https://www.ycojuc.dev/spendsift/\r\n')
    expect(content).toMatch(/END:VCALENDAR\r\n$/)
    expect(content).not.toMatch(/(?<!\r)\n/)
    expect(content).not.toContain('BEGIN:VALARM')
    expect(new TextDecoder('utf-8', { fatal: true }).decode(new TextEncoder().encode(content))).toBe(content)
    expect(content).not.toMatch(/(?:amount|merchant|transaction|charge|personal|email|netflix|\$\d)/i)
    expect('reminder.ics').not.toMatch(/(?:amount|merchant|transaction|charge|personal|\$\d)/i)
  })

  it('uses the earlier valid instant in an ambiguous hour and rejects a missing daylight-saving time', () => {
    expect(localDateTimeToUtc('2024-11-03', '01:30', 'America/New_York')?.toISOString())
      .toBe('2024-11-03T05:30:00.000Z')
    expect(localDateTimeToUtc('2024-03-10', '02:30', 'America/New_York')).toBeNull()
    expect(localDateTimeToUtc('2024-02-30', '09:00', 'America/New_York')).toBeNull()
  })

  it('adds an optional display alarm at the event start without including charge details', () => {
    const content = buildCalendarIcs({
      date: '2024-07-15',
      time: '12:34',
      timeZone: 'America/Toronto',
      locale: 'fr-CA',
      alarm: true,
      createdAt: fixedStamp,
      uid: 'unit-test@www.ycojuc.dev',
    })
    expect(content).toContain('BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Rappel\r\nTRIGGER:PT0S\r\nEND:VALARM\r\n')
    expect(content.match(/BEGIN:VALARM/g)).toHaveLength(1)
    expect(content).toContain('SUMMARY:Rappel\r\n')
    expect(content).not.toMatch(/(?:amount|merchant|transaction|charge|email|@[^\r\n]*\.(?:com|ca|mx))/i)
  })

  it('folds content lines at 75 UTF-8 octets without splitting multibyte characters', () => {
    const line = `SUMMARY:${'é'.repeat(50)}`
    const folded = foldIcsLine(line)
    const physicalLines = folded.split('\r\n')
    expect(folded.replace(/\r\n /g, '')).toBe(line)
    expect(physicalLines.every((part) => new TextEncoder().encode(part).length <= 75)).toBe(true)
    expect(physicalLines.slice(1).every((part) => part.startsWith(' '))).toBe(true)
  })

  it('keeps the application link on the canonical host and drops query and fragment values', () => {
    expect(appCalendarUrl('/app/?session=private#details')).toBe('https://www.ycojuc.dev/app/')
  })
})
