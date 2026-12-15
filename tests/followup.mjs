import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFile, mkdir, mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

const url = process.env.APP_URL ?? 'http://localhost:4176/herramientas/spendsift/'
const appOrigin = new URL(url).origin
const captures = 'output/playwright'
const issues = []
const csv = Buffer.from('\uFEFFFecha;Descripción;Importe;Moneda;Tipo\r\n01/11/2026;NETFLIX.COM;50.00;MXN;Gasto\r\n15/11/2026;Devolución NETFLIX;5.00;MXN;Devolución', 'utf8')
const csvName = 'follow-ficticio.csv'
const fixtureRoot=await mkdtemp(join(tmpdir(),'spendsift-follow-'))
const fixture=join(fixtureRoot,csvName)
await writeFile(fixture,csv)

await mkdir(captures, { recursive: true })

function watch(page) {
  page.on('pageerror', error => issues.push(error.message))
  page.on('request', request => {
    const requestUrl = new URL(request.url())
    assert.equal(requestUrl.origin, appOrigin, request.url())
    assert.equal(request.method(), 'GET')
    assert.equal(requestUrl.search, '')
    assert.equal(request.postData(), null)
  })
}

async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.locator('dialog[open]').evaluateAll(dialogs=>dialogs.every(d=>d.scrollWidth<=d.clientWidth)),true,name)
  const [width, viewport] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
  assert.ok(width <= viewport, `Overflow ${width}px in ${viewport}px viewport`)
  await page.screenshot({ path: `${captures}/${name}.png`, animations: 'disabled', scale: 'css' })
}

async function prepareOffline(page, context, language) {
  await page.goto(url, { waitUntil: 'networkidle' })
  const languagePicker = page.getByTestId('language')
  await languagePicker.selectOption(language)
  await page.waitForFunction(expected => document.documentElement.lang === expected, language)
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByTestId('follow-history').waitFor({ state: 'visible' })
  assert.equal(await languagePicker.inputValue(), language)
}

async function importTransactions(page) {
  await page.getByTestId('add').click()
  await page.getByTestId('file-input').setInputFiles(fixture)
  await page.getByTestId('map-order').selectOption('DMY')
  await page.getByTestId('map-sign').selectOption('type')
  await page.getByTestId('map-decimal').selectOption('.')
  assert.equal(await page.getByTestId('import').isEnabled(), true)
  await page.getByTestId('import').click()
  await page.getByTestId('totals-MXN').waitFor()
  await page.waitForFunction(() => document.querySelector('[data-testid="totals-MXN"]')?.innerText.replace(/\D/g, '') === '4500')
  const rows = page.locator('.ds-movement-row')
  await rows.first().waitFor()
  assert.equal(await rows.count(), 2)
  assert.equal(await page.locator('.ds-refund-link').count(), 2)
  const total = await page.getByTestId('totals-MXN').innerText()
  assert.ok(total.includes('MXN'), total)
  assert.equal(total.replace(/\D/g, ''), '4500', total)
}

async function downloadFindingCsv(page) {
  await page.getByTestId('export').click()
  await page.locator('.ds-export-content input[type="checkbox"]').check()
  const downloadPromise = page.waitForEvent('download')
  await page.locator('.ds-download-button').click()
  const download = await downloadPromise
  const bytes = await readFile(await download.path())
  await download.delete()
  await page.keyboard.press('Escape')
  await page.locator('.ds-export-content').waitFor({ state: 'detached' })
  return bytes
}

async function downloadFollowCsv(page) {
  const downloadPromise = page.waitForEvent('download')
  await page.getByTestId('follow-csv').click()
  const download = await downloadPromise
  assert.match(download.suggestedFilename(), /\.csv$/i)
  const bytes = await readFile(await download.path())
  await download.delete()
  return bytes
}

async function assertFollowCsv(page, expectedRecords = 1) {
  const bytes = await downloadFollowCsv(page)
  const contents = bytes.toString('utf8').replace(/^\uFEFF/, '')
  const records = contents.split(/\r?\n/).filter(Boolean)
  assert.equal(records.length, expectedRecords + 1, contents)
  assert.ok(contents.includes('MXN'), contents)
  assert.doesNotMatch(contents, /NETFLIX|50\.00|50,00/i)
  return bytes
}

function minorDigits(amount, currency = 'MXN') {
  const precision = new Intl.NumberFormat('en-CA', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits
  return String(amount * 10 ** precision).padStart(precision + 1, '0')
}

async function assertFollowAmount(locator, amount, currency = 'MXN') {
  const text = await locator.innerText()
  assert.ok(text.includes(currency), text)
  assert.equal(text.replace(/\D/g, ''), minorDigits(amount, currency), text)
}

async function openHistory(page, language, { potential, reported, empty = false, screenshot } = {}) {
  assert.equal(await page.locator('html').getAttribute('lang'),language)
  assert.equal(await page.evaluate(() => document.documentElement.lang), language)
  await page.getByTestId('follow-history').click()
  const list = page.getByTestId('follow-list')
  await list.waitFor({ state: 'visible' })
  if (empty) {
    await page.getByTestId('follow-empty').waitFor({ state: 'visible' })
  } else {
    await page.getByTestId('follow-empty').waitFor({ state: 'detached' })
    await assertFollowAmount(page.locator('.follow-total-potential'), potential)
    await assertFollowAmount(page.locator('.follow-total-reported'), reported)
    await assertFollowCsv(page)
  }
  if (screenshot) await capture(page, screenshot)
  await page.keyboard.press('Escape')
  await list.waitFor({ state: 'detached' })
}

async function getFollowAction(page) {
  const review = page.getByTestId('follow-review')
  if (await review.isVisible()) return review
  const change = page.getByTestId('follow-change')
  await change.waitFor({ state: 'visible' })
  return change
}

async function openFollowEditor(page) {
  await (await getFollowAction(page)).click()
  const editor = page.getByTestId('follow-editor')
  await editor.waitFor({ state: 'visible' })
  return editor
}

async function configureFollow(page, { reported = '5', persist = false, calendar = false } = {}) {
  const editor = await openFollowEditor(page)
  const uncertainDate = page.getByTestId('follow-date')
  assert.equal(await uncertainDate.inputValue(), '')
  await assertFollowAmount(page.getByTestId('follow-net'),45)
  await page.getByTestId('follow-potential').fill('50')
  await page.getByTestId('follow-save').click()
  await editor.getByRole('alert').waitFor({state:'visible'})
  await page.getByTestId('follow-potential').fill('45')
  await page.getByTestId('follow-period').selectOption('month')

  await page.getByTestId('follow-cancelled').click()
  await page.getByTestId('follow-reported').waitFor({ state: 'visible' })
  await page.getByTestId('follow-reported').fill('45')
  await page.getByTestId('follow-kept').click()
  await page.getByTestId('follow-reported').waitFor({ state: 'hidden' })
  await page.getByTestId('follow-reduced').click()
  const reportedInput = page.getByTestId('follow-reported')
  await reportedInput.waitFor({ state: 'visible' })
  await reportedInput.fill(reported)

  if (calendar) {
    await capture(page, 'follow-es-refund')
    await page.getByTestId('calendar-open').click()
    const calendarDate = page.getByTestId('calendar-date')
    const calendarTime = page.getByTestId('calendar-time')
    await calendarDate.waitFor({ state: 'visible' })
    await calendarDate.fill('2027-01-10')
    await calendarTime.fill('09:30')
    assert.equal(await page.getByTestId('calendar-alarm').isChecked(), false)

    const downloadPromise = page.waitForEvent('download')
    await page.getByTestId('calendar-download').click()
    const download = await downloadPromise
    assert.match(download.suggestedFilename(), /\.ics$/i)
    const calendarFile = (await readFile(await download.path(), 'utf8')).replace(/^\uFEFF/, '')
    await download.delete()
    assert.doesNotMatch(calendarFile, /NETFLIX|MXN|\$45|45[,.]00|5[,.]00|VALARM/i)
    assert.match(calendarFile,/SUMMARY:Recordatorio\r\n/)
    assert.ok(calendarFile.includes('URL:https://www.ycojuc.dev'+new URL(url).pathname+'\r\n'))
    await page.getByTestId('calendar-alarm').check()
    await capture(page,'follow-es-calendar')
    const downloadWithAlarm=page.waitForEvent('download')
    await page.getByTestId('calendar-download').click()
    const reminder=await downloadWithAlarm
    assert.match(await readFile(await reminder.path(),'utf8'),/BEGIN:VALARM\r\n/)
    await reminder.delete()
    await page.getByTestId('calendar-remove').click()
  }

  const persistControl = page.getByTestId('follow-persist')
  await persistControl.waitFor({ state: 'visible' })
  assert.equal(await persistControl.isChecked(), false)
  if (persist) await persistControl.check()
  await capture(page, `follow-${persist ? 'optin' : 'no-optin'}-${calendar ? 'calendar' : 'editor'}`)
  return editor
}

async function saveFollow(page, editor) {
  await page.getByTestId('follow-save').click()
  await editor.waitFor({ state: 'detached' })
}

async function assertLocalStorage(page, expectedLanguage, expectedOptIn = false) {
  const entries = await page.evaluate(() => Object.entries(localStorage))
  const sorted = entries.map(([key]) => key).sort()
  const expected = ['spendsift.language', ...(expectedOptIn ? ['spendsift.followups.v1'] : [])].sort()
  assert.deepEqual(sorted, expected, JSON.stringify(entries))
  assert.equal(entries.find(([key]) => key === 'spendsift.language')?.[1], expectedLanguage)

  if (expectedOptIn) {
    const value = entries.find(([key]) => key === 'spendsift.followups.v1')?.[1] ?? ''
    assert.ok(value)
    assert.doesNotMatch(value, /NETFLIX|follow-ficticio\.csv|50\.00|50,00|"5000"/i)
  }
}

const browser = await chromium.launch()
try {
  const desktopContext = await browser.newContext({ locale: 'es-MX', viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce', acceptDownloads: true })
  const desktop = await desktopContext.newPage()
  watch(desktop)
  await prepareOffline(desktop, desktopContext, 'es-MX')
  await capture(desktop, 'follow-es-desktop-empty')
  await openHistory(desktop, 'es-MX', { empty: true, screenshot: 'follow-es-desktop-history-empty' })
  await importTransactions(desktop)
  await capture(desktop, 'follow-es-desktop-imported')

  const beforeMovements = await desktop.locator('.ds-movement-row').allTextContents()
  const beforeTotal = await desktop.getByTestId('totals-MXN').innerText()
  const beforeCsv = await downloadFindingCsv(desktop)
  assert.ok(beforeCsv.toString('utf8').includes('NETFLIX.COM'))
  const finding = desktop.locator('.ds-finding-row').first()
  await finding.click()
  assert.equal(await desktop.locator('.ds-movement-row--linked').count(),2)
  await desktop.locator('.ds-dismiss-button').click()
  await desktop.locator('.ds-detail').waitFor({ state: 'visible' })
  assert.equal(await desktop.locator('.ds-finding-row').count(), 0)
  assert.equal(await desktop.locator('.ds-movement-row').count(), 2)
  assert.deepEqual(await desktop.locator('.ds-movement-row').allTextContents(), beforeMovements)
  assert.equal(await desktop.getByTestId('totals-MXN').innerText(), beforeTotal)
  const afterCsv = await downloadFindingCsv(desktop)
  assert.equal(beforeCsv.toString('utf8').replace(',Activo,',',Descartado,'),afterCsv.toString('utf8'))
  assert.equal(createHash('sha256').update(csv).digest('hex'), createHash('sha256').update(await readFile(fixture)).digest('hex'))
  const restore = desktop.locator('.ds-detail-actions button').last()
  await restore.click()
  await desktop.locator('.ds-finding-row').first().waitFor({ state: 'attached' })
  await assertLocalStorage(desktop, 'es-MX')

  let editor = await configureFollow(desktop, { calendar: true })
  await saveFollow(desktop, editor)
  await assertLocalStorage(desktop, 'es-MX')
  await openHistory(desktop, 'es-MX', { potential: 45, reported: 5, screenshot: 'follow-es-desktop-history-no-optin' })

  await desktop.getByTestId('follow-change').click()
  editor=desktop.getByTestId('follow-editor')
  assert.equal(await desktop.getByTestId('follow-potential').inputValue(), '45.00')
  assert.equal(await desktop.getByTestId('follow-date').inputValue(), '')
  await desktop.getByTestId('follow-reported').fill('8')
  const persistControl = desktop.getByTestId('follow-persist')
  assert.equal(await persistControl.isChecked(), false)
  await persistControl.check()
  await saveFollow(desktop, editor)
  await assertLocalStorage(desktop, 'es-MX', true)
  await openHistory(desktop, 'es-MX', { potential: 45, reported: 8, screenshot: 'follow-es-desktop-history-optin' })

  await desktop.reload({ waitUntil: 'domcontentloaded' })
  await desktop.getByTestId('follow-history').waitFor({ state: 'visible' })
  await assertLocalStorage(desktop, 'es-MX', true)
  await openHistory(desktop, 'es-MX', { potential: 45, reported: 8, screenshot: 'follow-es-desktop-offline-history' })
  await desktop.getByTestId('language').selectOption('en-CA')
  await desktop.waitForFunction(() => document.documentElement.lang === 'en-CA')
  await openHistory(desktop, 'en-CA', { potential: 45, reported: 8, screenshot: 'follow-en-desktop-history' })
  await importTransactions(desktop)
  await desktop.getByTestId('follow-history').click()
  await desktop.getByTestId('follow-edit').click()
  assert.equal(await desktop.getByTestId('follow-reported').inputValue(),'8.00')
  assert.equal(await desktop.getByTestId('follow-persist').isChecked(),true)
  await desktop.keyboard.press('Escape')
  await desktop.getByTestId('follow-editor').waitFor({state:'detached'})
  await desktop.keyboard.press('Escape')
  await desktop.getByTestId('follow-list').waitFor({state:'detached'})

  await desktop.evaluate(() => localStorage.setItem('followup.test.keep', 'preserve-me'))
  await desktop.getByTestId('follow-history').click()
  await desktop.getByTestId('follow-list').waitFor({ state: 'visible' })
  await desktop.getByTestId('follow-clear').click()
  await desktop.getByTestId('follow-clear-confirm').click()
  await desktop.getByTestId('follow-empty').waitFor({ state: 'visible' })
  const clearedStorage = await desktop.evaluate(() => ({
    language: localStorage.getItem('spendsift.language'),
    followups: localStorage.getItem('spendsift.followups.v1'),
    unrelated: localStorage.getItem('followup.test.keep'),
  }))
  assert.equal(clearedStorage.language, 'en-CA')
  assert.equal(clearedStorage.followups, null)
  assert.equal(clearedStorage.unrelated, 'preserve-me')
  await capture(desktop, 'follow-en-desktop-cleared')
  const privacy=await desktop.evaluate(async()=>{
    const stored=[]
    for(const cacheName of await caches.keys()){
      const cache=await caches.open(cacheName)
      for(const request of await cache.keys()){
        if((await (await cache.match(request)).text()).includes('Devolución NETFLIX'))stored.push(request.url)
      }
    }
    return {stored, session:Object.keys(sessionStorage), db:await indexedDB.databases()}
  })
  assert.deepEqual(privacy,{stored:[],session:[],db:[]})
  await desktopContext.close()

  const mobileContext = await browser.newContext({ locale: 'fr-CA', viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion: 'reduce', acceptDownloads: true })
  const mobile = await mobileContext.newPage()
  watch(mobile)
  await prepareOffline(mobile, mobileContext, 'fr-CA')
  await capture(mobile, 'follow-fr-mobile-empty')
  await openHistory(mobile, 'fr-CA', { empty: true })
  await importTransactions(mobile)
  await capture(mobile, 'follow-fr-mobile-imported')
  await mobile.locator('.ds-finding-row').first().click()
  await mobile.locator('.ds-detail--mobile').waitFor({ state: 'visible' })
  await capture(mobile, 'follow-fr-mobile-detail')
  editor = await configureFollow(mobile, { reported: '5', persist: true })
  await saveFollow(mobile, editor)
  await assertLocalStorage(mobile, 'fr-CA', true)
  await mobile.locator('.ds-back-button').click()
  await mobile.locator('.ds-detail--mobile').waitFor({ state: 'detached' })
  await openHistory(mobile, 'fr-CA', { potential: 45, reported: 5, screenshot: 'follow-fr-mobile-history' })
  await mobile.reload({ waitUntil: 'domcontentloaded' })
  await mobile.getByTestId('follow-history').waitFor({ state: 'visible' })
  await assertLocalStorage(mobile, 'fr-CA', true)
  await openHistory(mobile, 'fr-CA', { potential: 45, reported: 5, screenshot: 'follow-fr-mobile-offline-history' })
  await mobileContext.close()

  const enContext=await browser.newContext({locale:'en-CA',viewport:{width:1366,height:900},reducedMotion:'reduce'})
  const en=await enContext.newPage()
  watch(en)
  await prepareOffline(en,enContext,'en-CA')
  const get=id=>en.getByTestId(id)
  const open=async (text,action)=>{
    await en.locator('.ds-finding-row').filter({hasText:text}).first().click()
    await get('follow-'+action).press('Enter')
    await get('follow-editor').waitFor({state:'visible'})
  }
  await open('Spotify','review')
  assert.equal(await get('follow-status').innerText(),'Estimated')
  assert.equal(await get('follow-date').inputValue(),'2026-12-02')
  await capture(en,'follow-en-estimate')
  await get('follow-date').fill('2027-01-04')
  await get('follow-confirm-date').press('Enter')
  assert.equal(await get('follow-status').innerText(),'Confirmed')
  await get('follow-period').selectOption('month')
  await get('follow-potential').fill('12.99')
  await get('follow-cancelled').click()
  await get('follow-reported').fill('12.99')
  await saveFollow(en,get('follow-editor'))
  await en.locator('.ds-back-button').click()
  await open('Subscriptions','change')
  assert.equal(await get('follow-charge').inputValue(),'D14')
  assert.equal(await get('follow-reported').inputValue(),'12.99')
  assert.equal(await get('follow-date').inputValue(),'2027-01-04')
  assert.equal(await get('follow-status').innerText(),'Confirmed')
  await get('follow-kept').click()
  await saveFollow(en,get('follow-editor'))
  await get('follow-history').click()
  await assertFollowAmount(en.locator('.follow-total-reported'),0,'CAD')
  await assertFollowAmount(en.locator('.follow-total-potential'),12.99,'CAD')
  assert.equal(await en.locator('.fu-record').count(),1)
  await en.reload({waitUntil:'domcontentloaded'})
  await openHistory(en,'en-CA',{empty:true})
  await enContext.close()
} finally {
  await browser.close()
  await unlink(fixture)
  await rmdir(fixtureRoot)
}

assert.deepEqual(issues, [])
console.log('Offline follow-ups passed in ES, FR and EN. Tested renewal, refunds, shared evidence, calendar, CSV, opt-in and selective deletion.')
