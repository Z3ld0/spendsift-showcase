import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { chromium, devices, webkit } from 'playwright'
import { AxeBuilder } from '@axe-core/playwright'

const url = process.env.APP_URL ?? 'http://localhost:4176/herramientas/spendsift/'
const folder = 'output/playwright'
await mkdir(folder, {recursive:true})
const passphrase = 'une clé pour la prueba de respaldo'
const original = ['03/01/2024;NETFLIX.COM STMTPRIVATE;50.00;MXN;Gasto','15/01/2024;Devolución NETFLIX;5.00;MXN;Devolución']
const february = (...rows) => ['01/02/2024;Kiosco;3.00;MXN;Gasto', ...rows, '29/02/2024;Bus;1.00;MXN;Gasto']
const renamed = february('04/02/2024;Video Nuevo;30.00;MXN;Gasto')
const fixture = rows => ({name:'privado.csv',mimeType:'text/csv',buffer:Buffer.from('\uFEFFFecha;Descripción;Importe;Moneda;Tipo\r\n'+rows.join('\r\n'))})
const statusText = {
  'es-MX':['Bajó', 'Volvió a aparecer', 'No apareció durante el periodo esperado', 'Datos insuficientes'],
  'en-CA':['Went down', 'Reappeared', 'Did not appear', 'Insufficient data'],
  'fr-CA':['Le montant a baissé', 'Le débit est réapparu', 'Aucun débit pendant la période prévue', 'Données insuffisantes'],
}
async function run(engine,locale,profile) {
  const browser=await engine.launch()
  const ctx=await browser.newContext({...(profile?devices[profile]:{viewport:{width:1440,height:960}}),locale,reducedMotion:'reduce',acceptDownloads:true})
  const p=await ctx.newPage()
  const id=name=>p.getByTestId(name)
  const click=async name=>id(name).click()
  const problems=[],downloads=[]
  p.on('pageerror',e=>problems.push(e.message))
  p.on('download',d=>downloads.push(d.suggestedFilename()))
  ctx.on('request',r=>{
    if(r.url().startsWith('blob:')||r.url().startsWith('data:'))return
    if(!r.url().startsWith(url)||r.method()!=='GET'||r.postData()||new URL(r.url()).search||/stmtprivate|privado|\.csv|\.spendsift/i.test(r.url()))problems.push(r.url())
  })
  async function capture(name){
    const bounds=await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('dialog[open]')].map(el=>[el.scrollWidth,el.clientWidth]))
    for(const [width,visible] of bounds)assert.ok(width<=visible,JSON.stringify({name,bounds}))
    await p.screenshot({path:folder+'/'+name+'-'+locale+'.png',scale:'css',animations:'disabled'})
  }
  async function audit(){
    const result=await new AxeBuilder({page:p}).include('dialog[open]:last-of-type').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()
    for(const v of result.violations)problems.push([v.id,v.nodes.map(node=>node.target)])
  }
  async function upload(button,rows){
    await click(button)
    await id('file-input').setInputFiles(fixture(rows))
    await id('map-order').selectOption('DMY')
    await id('map-sign').selectOption('type')
    await id('map-decimal').selectOption('.')
    await click('import')
    await id('import').waitFor({state:'detached'})
    if(button==='statement-upload')await id('coverage-start').waitFor()
  }
  async function close(testId){
    await p.keyboard.press('Escape')
    await id(testId).waitFor({state:'detached'})
  }
  async function check(state){
    const result=id('statement-result')
    assert.equal(await result.getAttribute('data-status'),state,await result.innerText())
    assert.ok((await result.innerText()).includes(statusText[locale][['lower','returned','absent','insufficient'].indexOf(state)]),await result.innerText())
  }
  const amount=async (element,expected)=>assert.equal((await element.innerText()).replace(/\D/g,''),expected)
  async function lower(){
    await upload('statement-upload',renamed)
    await check('insufficient')
    await id('coverage-complete').check()
    await id('statement-match').selectOption('row-2')
    await check('insufficient')
    await id('statement-alias').check()
    await check('lower')
    await amount(id('statement-result').locator('b'),'1500')
    assert.match(await id('statement-check').innerText(),/STMTPRIVATE/)
    assert.match(await id('statement-check').innerText(),/Video Nuevo/i)
  }
  async function editRules(){
    await p.locator('.ds-head-controls').first().locator('button').last().click()
    await p.locator('.ds-auto-rules').waitFor()
  }
  async function closeRules(){
    await p.keyboard.press('Escape')
    await p.locator('.ds-auto-rules').waitFor({state:'detached'})
  }
  async function openRestore(){
    await click('backup-open')
    await id('backup-create-tab').press('ArrowRight')
    await id('backup-file').waitFor()
    assert.equal(await id('backup-password').inputValue(),'')
  }
  async function unlock(buffer,password=passphrase,valid=true){
    await id('backup-file').setInputFiles({name:'ejemplo.spendsift',mimeType:'application/octet-stream',buffer})
    await id('backup-password').fill(password)
    await click('backup-unlock')
    if(valid){
      await id('backup-preview').waitFor()
      assert.match(await id('backup-preview').innerText(),/Cine Azul/)
      assert.equal(await id('backup-confirm').isVisible(),true)
    }else{
      await p.locator('#backup-restore-panel [role=alert]').waitFor()
      assert.equal(await id('backup-confirm').count(),0)
    }
  }
  async function history(expected){
    await click('follow-history')
    await p.locator('.follow-total-reported').waitFor()
    await amount(p.locator('.follow-total-reported'),expected)
    assert.equal(await id('follow-edit').count(),1)
  }
  async function privacy(){
    const data=await p.evaluate(async()=>({
      keys:Object.keys(localStorage),session:Object.keys(sessionStorage),
      cached:(await Promise.all((await caches.keys()).map(async k=>(await (await caches.open(k)).keys()).map(r=>r.url)))).flat(),
    }))
    assert.deepEqual(data.keys,['spendsift.language'])
    assert.deepEqual(data.session,[])
    assert.ok(data.cached.length)
    for(const path of data.cached)assert.ok(path.startsWith(url)&&!/stmtprivate|privado|\.csv|\.spendsift|\?/i.test(path),path)
    assert.deepEqual(problems,[])
  }
  try{
    await p.goto(url,{waitUntil:'networkidle'})
    await id('language').selectOption(locale)
    await p.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
    await ctx.setOffline(true)
    await p.reload({waitUntil:'domcontentloaded'})
    await id('backup-open').waitFor()
    await p.waitForFunction(expected=>document.documentElement.lang===expected,locale)
    assert.equal(await p.locator('html').getAttribute('lang'),locale)
    await click('backup-open')
    await id('backup-prepare').waitFor()
    assert.ok(await id('backup-prepare').isDisabled())
    await click('backup-cancel')
    await upload('add',original)
    await id('totals-MXN').waitFor()
    await p.locator('.ds-finding-row').first().click()
    await click('follow-review')
    await amount(id('follow-net'),'4500')
    await id('follow-period').selectOption('month')
    await id('follow-potential').fill('12')
    await click('follow-reduced')
    await id('follow-reported').fill('8')
    await click('follow-save')
    if(await p.locator('.ds-back-button').isVisible())await p.locator('.ds-back-button').click()
    await history('800')
    await click('statement-open')
    console.log(locale,'offline import + follow-up')
    await upload('statement-upload',february().slice(0,1).concat('14/02/2024;Netflix;20.00;MXN;Gasto'))
    await id('coverage-complete').check()
    await id('statement-match').selectOption('row-2')
    await check('insufficient')
    await upload('statement-upload',february('04/02/2024;Netflix;15.00;USD;Gasto'))
    await id('coverage-complete').check()
    await id('statement-match').selectOption('absent')
    await check('insufficient')
    assert.match(await id('statement-check').innerText(),/USD/)
    await upload('statement-upload',february())
    await id('coverage-complete').check()
    await id('statement-match').selectOption('absent')
    await check('absent')
    assert.ok(await id('statement-result').locator('small').isVisible())
    await upload('statement-upload',['01/03/2024;Netflix;50.00;MXN;Gasto','31/03/2024;Netflix;50.00;MXN;Gasto'])
    await id('coverage-complete').check()
    await id('statement-target').fill('2024-03-01')
    await check('insufficient')
    assert.equal(await p.locator('.st-right .st-charge').count(),2)
    await id('statement-match').selectOption('row-1')
    await check('returned')
    await lower()
    await lower()
    await id('statement-result').evaluate(el=>el.scrollIntoView({block:'center'}))
    await capture('statement')
    if(!profile)await audit()
    await close('statement')
    await amount(p.locator('.follow-total-reported'),'800')
    await close('follow-list')
    await amount(id('totals-MXN'),'4500')
    assert.equal(await p.locator('.ds-movement-row').count(),2)
    console.log(locale,'four states, renamed merchant, currencies, refund, repeated import')
    await editRules()
    await p.locator('.ds-auto-rules summary').click()
    await p.locator('.ds-auto-rules button').first().click()
    const alias=p.locator('.ds-rule').first().locator('input').nth(1)
    await alias.fill('Cine Azul')
    await p.locator('.ds-add-rule').click()
    await p.locator('.ds-rule').last().locator('input').first().fill('Excluir')
    await closeRules()
    await click('backup-open')
    await id('backup-rule').nth(1).uncheck()
    await id('backup-followups').uncheck()
    assert.ok(!await id('backup-followup').isChecked())
    await id('backup-followup').check()
    await capture('backup')
    await id('backup-password').fill(passphrase)
    await id('backup-repeat').fill(passphrase)
    await click('backup-prepare')
    await id('backup-download').waitFor()
    assert.deepEqual(downloads,[])
    const [download]=await Promise.all([p.waitForEvent('download'),click('backup-download')])
    assert.match(download.suggestedFilename(),/\.spendsift$/)
    const bytes=await readFile(await download.path())
    await download.delete()
    const envelope=JSON.parse(bytes)
    assert.equal(envelope.app,'SpendSift')
    assert.equal(envelope.version,1)
    assert.doesNotMatch(bytes.toString(),/STMTPRIVATE|Cine Azul|NETFLIX|privado\.csv/)
    const {ciphertext,...header}=envelope
    const material=await crypto.subtle.importKey('raw',Buffer.from(passphrase),'PBKDF2',false,['deriveKey'])
    const key=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:Buffer.from(header.kdf.salt,'base64'),iterations:header.kdf.iterations},material,{name:'AES-GCM',length:256},false,['decrypt','encrypt'])
    async function encryptedFixture(data){
      const iv=crypto.getRandomValues(new Uint8Array(12))
      const fresh={...header,cipher:{...header.cipher,iv:Buffer.from(iv).toString('base64')}}
      const body=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:Buffer.from(JSON.stringify(fresh))},key,Buffer.from(JSON.stringify(data)))
      return Buffer.from(JSON.stringify({...fresh,ciphertext:Buffer.from(body).toString('base64')}))
    }
    const plain=Buffer.from(await crypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(header.cipher.iv,'base64'),additionalData:Buffer.from(JSON.stringify(header))},key,Buffer.from(ciphertext,'base64'))).toString()
    assert.doesNotMatch(plain,/STMTPRIVATE|NETFLIX|privado\.csv|Excluir|row-1|description|2024-01-03/i)
    const payload=JSON.parse(plain)
    assert.deepEqual(Object.keys(payload).sort(),['followups','rules'])
    assert.equal(payload.followups.length,1)
    assert.equal(payload.rules.length,1)
    assert.equal(payload.rules[0].merchant,'Cine Azul')
    await click('backup-cancel')
    await editRules()
    await alias.fill('Actual')
    await closeRules()
    await history('800')
    await click('follow-edit')
    await id('follow-reported').fill('6')
    await click('follow-save')
    await close('follow-list')
    await openRestore()
    await unlock(bytes,'incorrect',false)
    for(const change of [{app:'Other'},{version:2},{ciphertext:(ciphertext[0]==='a'?'b':'a')+ciphertext.slice(1)}]){
      await unlock(Buffer.from(JSON.stringify({...envelope,...change})),passphrase,false)
    }
    await unlock(await encryptedFixture({...payload,rows:original}),passphrase,false)
    await unlock(bytes)
    await id('backup-confirm').evaluate(el=>el.scrollIntoView({block:'center'}))
    await capture('restore')
    if(!profile)await audit()
    await click('backup-cancel')
    await history('600')
    await close('follow-list')
    await editRules()
    assert.equal(await alias.inputValue(),'Actual')
    await closeRules()
    await openRestore()
    await unlock(await encryptedFixture({rules:payload.rules}))
    await click('backup-confirm')
    await history('600')
    await close('follow-list')
    await editRules()
    assert.equal(await alias.inputValue(),'Cine Azul')
    await closeRules()
    await openRestore()
    await unlock(bytes)
    await click('backup-confirm')
    await history('800')
    await close('follow-list')
    await editRules()
    assert.equal(await p.locator('.ds-rule').count(),1)
    assert.equal(await alias.inputValue(),'Cine Azul')
    assert.equal(await p.locator('.ds-rule input').first().inputValue(),'')
    await closeRules()
    await privacy()
    await p.reload({waitUntil:'domcontentloaded'})
    await click('follow-history')
    await id('follow-empty').waitFor()
    await close('follow-list')
    await openRestore()
    await unlock(bytes)
    await click('backup-confirm')
    await click('follow-history')
    await click('statement-open')
    await id('statement-prior').waitFor()
    assert.equal(await id('statement-upload').count(),0)
    await upload('statement-prior',original)
    await upload('statement-upload',renamed)
    await id('coverage-complete').check()
    await id('statement-match').selectOption('row-2')
    await id('statement-alias').check()
    await check('lower')
    await close('statement')
    await close('follow-list')
    await upload('add',original)
    await id('totals-MXN').waitFor()
    assert.match(await p.locator('.ds-movement-row').allInnerTexts().then(a=>a.join(' ')),/Cine Azul/)
    await history('800')
    await privacy()
    assert.equal(downloads.length,1)
    console.log(locale,engine.name(),p.viewportSize(),'offline selection, encryption, rejection, cancel, replacement, reload and relink OK')
  }catch(error){
    console.error(locale,problems,(await p.locator('dialog[open]').last().innerText({timeout:1000}).catch(()=>p.locator('body').innerText())).slice(-650))
    await p.screenshot({path:folder+'/error-'+locale+'.png',scale:'css'})
    throw error
  }finally{await browser.close()}
}
const cases=[[chromium,'es-MX'],[webkit,'fr-CA','iPhone 13'],[chromium,'en-CA','Pixel 7']]
const results=await Promise.allSettled(cases.filter(([,locale])=>!process.env.TEST_LOCALE||locale===process.env.TEST_LOCALE).map(args=>run(...args)))
for(const result of results)if(result.status==='rejected'){console.error(result.reason);process.exitCode=1}
