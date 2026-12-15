import { strict as assert } from 'node:assert'
import { readFile, mkdir } from 'node:fs/promises'
import { chromium, webkit, devices } from 'playwright'
import AxeBuilder from '@axe-core/playwright'

const url=process.env.APP_URL??'http://localhost:4176/herramientas/spendsift/'
const captures='output/playwright'
await mkdir(captures,{recursive:true})
const issues=[]
function watch(page){
  page.on('pageerror',err=>issues.push(err.message))
  page.on('request',req=>{
    const u=new URL(req.url())
    if(!['data:','blob:'].includes(u.protocol)){
      assert.ok(req.url().startsWith(url),req.url())
      assert.equal(req.method(),'GET')
      assert.ok(!u.search&&!req.postData()&&!req.url().includes('Sentinel'))
    }
  })
}
async function fit(page) {
  const sizes=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth])
  assert.ok(sizes[0]<=sizes[1],`Overflow ${sizes}`)
}
async function checkA11y(page,state) {
  const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()
  for (const v of result.violations) {
    const nodes=[...new Set(v.nodes.map(n=>n.failureSummary+' '+n.target.join(' ')))]
    issues.push([state,v.id,nodes])
  }
}
async function capture(page,name){
  await page.evaluate(()=>document.fonts.ready)
  await fit(page)
  await page.screenshot({path:captures+'/'+name+'.png',animations:'disabled',scale:'css',fullPage:['resumen-es','overview-en','justificatifs-fr'].includes(name)})
}
async function checkSignature(page,year){
  const signature=page.locator('footer .signature')
  await signature.waitFor()
  await page.evaluate(()=>document.fonts.ready)
  assert.equal(await signature.textContent(),`Made by Yediel Cojuc · Z3ld0 · ${year}`)
  const author=signature.getByRole('link',{name:'Yediel Cojuc'})
  assert.equal(await author.getAttribute('href'),'https://www.ycojuc.dev/')
  assert.equal(await author.getAttribute('target'),'_blank')
  assert.ok(await signature.evaluate(el=>{
    const range=document.createRange()
    range.selectNodeContents(el)
    const rect=range.getBoundingClientRect()
    return rect.left>=0 && rect.right<=innerWidth && rect.height<=parseFloat(getComputedStyle(el).lineHeight)
  }),'the signature must fit on a single line')
}
async function csv(page) {
  const task=page.waitForEvent('download')
  await page.locator('.ds-download-button').click()
  const download=await task
  const file=await readFile(await download.path(),'utf8')
  await download.delete()
  return file
}
const terms={'en-CA':'Expense leak detector','es-MX':'Detector de fugas de gastos','fr-CA':'Détecteur de dépenses superflues'}
const desktop=await chromium.launch()
try {
  const ctx=await desktop.newContext({locale:'de-DE',viewport:{width:1440,height:960},reducedMotion:'reduce'})
  const page=await ctx.newPage()
  const get=id=>page.getByTestId(id)
  const click=id=>get(id).click()
  const pick=code=>page.locator('[data-currency="'+code+'"]').click()
  const locale=async lang=>{
    await get('language').selectOption(lang)
    await page.waitForFunction(lang=>document.documentElement.lang===lang,lang)
    assert.equal(await page.title(),'SpendSift · '+terms[lang])
  }
  watch(page)
  await page.goto(url,{waitUntil:'networkidle'})
  assert.equal(await get('language').inputValue(),'en-CA')
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true))
  const cdp = await ctx.newCDPSession(page)
  const manifest=await cdp.send('Page.getAppManifest')
  assert.equal(manifest.errors.filter(e=>e.critical).length,0)
  const install=await cdp.send('Page.getInstallabilityErrors')
  assert.deepEqual(install.installabilityErrors,[])
  console.log('Chromium accepted the manifest and reported no installability errors.')
  await locale('es-MX')
  await capture(page,'resumen-es')
  await checkA11y(page,'summary')
  await click('currency')
  const choice=page.locator('[data-currency]')
  const codes=await choice.evaluateAll(items=>items.map(i=>i.dataset.currency))
  assert.deepEqual(codes.slice(0,4),['CAD','USD','MXN','EUR'])
  assert.equal(codes.length,Object.keys(JSON.parse(await readFile('src/iso4217.json','utf8')).units).length)
  assert.ok(!codes.includes('XAU')&&!codes.includes('XXX')&&!codes.includes('XTS'))
  await get('currency-search').fill('yen')
  assert.ok(await page.locator('[data-currency="JPY"]').isVisible())
  await page.keyboard.press('Escape')
  if(await get('currency-search').isVisible()) await page.keyboard.press('Escape')
  await get('currency-search').waitFor({state:'detached'})
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.testid),'currency')
  await click('add')
  await checkA11y(page,'import dialog')
  await click('paste')
  await get('table-input').fill('Fecha\tDescripción\tImporte\tMoneda\n01/02/2026\tPrueba\t$1.20\t$')
  assert.equal(await get('import').isDisabled(),true)
  await get('map-sign').selectOption('positive')
  await get('map-order').selectOption('DMY')
  assert.equal(await get('import').isDisabled(),true)
  await click('currency-field')
  await pick('USD')
  assert.equal(await get('import').isEnabled(),true)
  await page.keyboard.press('Escape')
  await click('add')
  const file='\uFEFFFecha;Descripción;Importe;Moneda;Tipo\r\n'+[
    ['"=Sentinel; test"','-12,34','CAD'],['Kiosco','-15,10','USD'],['Metro','-346,99','MXN'],
    ['Mira','-11,98','EUR'],['Mori','-812','JPY'],['Oasis','-3,245','KWD'],['Puerto','-700','CLP'],
  ].map(([name,n,code])=>`03/11/2026;${name};${n};${code};Gasto`).join('\r\n')
  await get('file-input').setInputFiles({name:'ejemplo.csv',mimeType:'text/csv',buffer:Buffer.from(file)})
  await get('map-sign').selectOption('type')
  await get('map-order').selectOption('DMY')
  await get('map-decimal').selectOption(',')
  assert.ok(await get('import').isEnabled())
  await capture(page,'importacion-es')
  await click('import')
  const totals={CAD:'1234',USD:'1510',MXN:'34699',EUR:'1198',JPY:'812',KWD:'3245',CLP:'700'}
  const expectTotals=async()=>{
    await page.waitForFunction(values=>Object.entries(values).every(([code,expected])=>
      document.querySelector('[data-testid="totals-'+code+'"]')?.innerText.replace(/\D/g,'')===expected),totals)
    for(const [code,expected] of Object.entries(totals)){
      const actual=await get('totals-'+code).innerText()
      assert.equal(actual.replace(/\D/g,''),expected,actual)
      assert.ok(actual.includes(code))
    }
  }
  for (const lang of Object.keys(terms)){
    await locale(lang)
    await expectTotals()
    await checkSignature(page,await page.evaluate(()=>new Date().getFullYear()))
    await click('export')
    const result=await csv(page)
    assert.ok(!result.includes('Sentinel')&&result.includes('CAD')&&result.includes('12.34')&&result.includes('3.245'))
    await page.locator('.ds-export-content input[type="checkbox"]').check()
    const detailed=await csv(page)
    assert.ok(detailed.includes("'=Sentinel"))
    await page.keyboard.press('Escape')
  }
  console.log('Same session in all three languages, seven currencies, localized CSV and formula protection.')
  for(const [lang,code,amount,expected] of [['fr-CA','KWD','1,005','4250'],['es-MX','MXN','15.02','36201'],['en-CA','JPY','25','837']]){
    await locale(lang)
    await click('add')
    await click('manual')
    await get('description').fill('Cafe Sentinel')
    await click('currency-field')
    await pick(code)
    await get('amount').fill(amount)
    await click('save-row')
    totals[code]=expected
    await expectTotals()
  }
  await click('currency')
  await pick('EUR')
  await click('convert')
  await get('rate').fill('1.25')
  await click('confirm-change')
  assert.equal(await page.getByRole('alert').count(),1)
  await get('rate-date').fill('2026-11-03')
  await get('source').fill('Test Sentinel')
  await click('confirm-change')
  delete totals.CAD
  totals.EUR='2741'
  await expectTotals()
  assert.equal(await get('totals-CAD').count(),0)
  assert.ok((await page.locator('.fx-log').textContent()).includes('Test Sentinel'))
  await locale('fr-CA')
  await expectTotals()
  const storage=await page.evaluate(async()=>({
    local:Object.entries(localStorage),
    session:Object.entries(sessionStorage),
    db:(await indexedDB.databases()).map(db=>db.name),
    leaked:await Promise.all((await caches.keys()).map(async key=>{
      const cache=await caches.open(key)
      for(const request of await cache.keys()){
        if(request.url.includes('Sentinel') || (await (await cache.match(request)).text()).includes('Sentinel')) return key
      }
      return null
    })),
  }))
  assert.deepEqual(storage.local,[['spendsift.language','fr-CA']])
  assert.deepEqual(storage.session,[])
  assert.deepEqual(storage.db,[])
  assert.ok(storage.leaked.length>0&&storage.leaked.every(v=>v===null))
  await click('clear')
  await click('confirm-reset')
  assert.equal(await page.locator('.ds-movement-row').count(),0)
  for(const [code,input,expected,remaining] of [['JPY','12','12','48'],['KWD','12,005','12005','47995']]){
    await click('currency')
    await pick(code)
    await click('guide')
    await click('guide-finding')
    await click('guide-next')
    await get('guide-amount').fill(input)
    assert.equal((await page.locator('.g-live strong').innerText()).replace(/\D/g,''),remaining)
    await click('guide-confirm')
    const result=await get('guide-value').innerText()
    assert.equal(result.replace(/\D/g,''),expected)
    assert.ok(result.includes(code))
    await page.keyboard.press('Escape')
    await get('guide-dialog').waitFor({state:'detached'})
    assert.equal(await page.locator('.ds-movement-row').count(),0)
  }
  await click('demo')
  await locale('en-CA')
  await capture(page,'overview-en')
  const finding=page.locator('.ds-finding-row').first()
  await finding.click()
  assert.ok(await page.locator('.ds-movement-row--linked').count()>0)
  const cut=page.locator('.ds-cut-control input')
  await cut.fill('7.25')
  await page.locator('.ds-plan-toggle').click()
  for (const lang of Object.keys(terms)){
    await locale(lang)
    assert.equal((await get('savings-CAD').innerText()).replace(/\D/g,''),'725')
  }
  await capture(page,'justificatifs-fr')
  await checkA11y(page,'finding')
  await get('action-note').fill('Réviser mon prochain repas livré')
  const linked=await page.locator('.ds-movement-row--linked').allTextContents()
  await click('guide')
  await click('guide-finding')
  await click('guide-next')
  await get('guide-amount').fill('14,30')
  await click('guide-confirm')
  await click('guide-restart')
  await click('guide-skip')
  assert.equal(await cut.inputValue(),'7,25')
  assert.equal((await get('savings-CAD').innerText()).replace(/\D/g,''),'725')
  assert.equal(await get('action-note').inputValue(),'Réviser mon prochain repas livré')
  assert.deepEqual(await page.locator('.ds-movement-row--linked').allTextContents(),linked)
  await click('plan')
  assert.match(await page.locator('.ds-plan-content').innerText(),/Réviser mon prochain repas livré/)
  assert.ok((await page.locator('.ds-week').count())===4)
  await page.keyboard.press('Escape')
  await page.locator('.ds-protect-button').click()
  await page.waitForFunction(()=>document.querySelector('[data-testid="savings-CAD"]').innerText.replace(/\D/g,'')==='000')
  assert.equal((await get('savings-CAD').innerText()).replace(/\D/g,''),'000')
  await page.locator('.ds-dismiss-button').click()
  await page.locator('.ds-back-button').click()
  await page.locator('.ds-findings-panel .ds-heading-select select').selectOption('dismissed')
  assert.equal(await page.locator('.ds-finding-row').count(),1)
  await page.locator('.ds-findings-panel .ds-heading-select select').selectOption('active')
  await page.locator('.ds-findings-panel .ds-head-controls button').last().click()
  await page.locator('.ds-auto-rules summary').click()
  await page.locator('.ds-auto-rules button').first().click()
  await page.locator('.ds-rule input').nth(1).fill('Atlas custom')
  await page.keyboard.press('Escape')
  assert.ok((await page.locator('.ds-movement-list').innerText()).includes('Atlas custom'))
  console.log('Manual entries, explicit FX, evidence trail, selected cuts, plan, protection and dismissal.')
  const year=await page.evaluate(()=>new Date().getFullYear())
  const yearBoundary=await page.evaluate(y=>new Date(y+1,0,1).getTime(),year)
  await ctx.setOffline(true)
  for (const [time,expected] of [[yearBoundary-1000,year],[yearBoundary,year+1]]){
    await page.clock.setFixedTime(time)
    await page.reload({waitUntil:'domcontentloaded'})
    await checkSignature(page,expected)
  }
  console.log('Offline local year change, author link and signature in all languages.')
  await ctx.close()
} finally {await desktop.close()}
for (const [engine,profile,lang,file] of [[webkit,'iPhone 13','fr-CA','iphone-fr'],[chromium,'Pixel 7','es-MX','android-es']]) {
  const browser=await engine.launch()
  try{
    const page=await browser.newPage({...devices[profile],locale:lang,reducedMotion:'reduce'})
    watch(page)
    await page.goto(url,{waitUntil:'networkidle'})
    assert.equal(await page.getByTestId('language').inputValue(),lang)
    await capture(page,file)
    await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true))
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
    if(engine===webkit){
      await page.getByTestId('install').click()
      assert.match(await page.getByRole('dialog').innerText(),/Partager/)
      await page.locator('.pwaInstall__close').click()
    }
    await page.context().setOffline(true)
    await page.reload({waitUntil:'domcontentloaded'})
    assert.equal(await page.getByTestId('language').inputValue(),lang)
    await page.getByTestId('totals-CAD').waitFor()
    await checkSignature(page,await page.evaluate(()=>new Date().getFullYear()))
    await page.locator('footer').scrollIntoViewIfNeeded()
    await capture(page,file+'-footer')
    const row=page.locator('.ds-finding-row').first()
    await row.focus()
    await row.press('Enter')
    const panel=page.locator('.ds-detail--mobile')
    await panel.waitFor({state:'visible'})
    await capture(page,file+'-detail')
    assert.ok(await panel.evaluate(el=>el.contains(document.activeElement)))
    await page.keyboard.press('Escape')
    await panel.waitFor({state:'detached'})
    await page.waitForFunction(()=>document.activeElement?.matches('.ds-finding-row'))
    console.log(profile,lang,'offline launch, keyboard, bottom sheet and focus return')
  } finally {await browser.close()}
}
assert.deepEqual(issues,[])
