import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'
import { SMTPServer } from 'smtp-server'
import { simpleParser } from 'mailparser'
import { organizerOrigin } from './organizer-accounts.mjs'

const root = await mkdtemp(join(tmpdir(), 'kruzheva-organizers-'))
const dbPath = join(root, 'test.sqlite')
const key = join(root, 'smtp.key'), cert = join(root, 'smtp.pem')
const logs = [], inbox = [], childJobs = []
const email = 'organizer@example.test', changedEmail = 'updated@example.test'
const password = 'Изолированный длинный пароль — 松', next = 'Only for the test: another password'
const legacy = 'local-test-old-legacy'
const htmlRoutes = { '/admin':'/admin.html', '/admin/setup':'/admin-setup.html', '/admin/forgot':'/admin-forgot.html', '/admin/account':'/admin-account.html' }
const caddy = await readFile(new URL('../Caddyfile.site.example', import.meta.url), 'utf8')
const csp = caddy.match(/^\s*header Content-Security-Policy "([^"]+)"$/m)[1]
let smtp, front, api, base, db, browser, smtpReject = false
const until = async predicate => {
  for (let i=0;i<140;i++) { const result=await predicate(); if (result) return result; await wait(50) }
  throw Error('Fixture timeout')
}
function capture(child) {
  childJobs.push(child)
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output += data })
  const finished = once(child, 'close').then(([code]) => { logs.push(output); return { code, output } })
  return { child, finished }
}
async function stop(job) {
  if (job?.child.exitCode === null && job.child.signalCode === null) job.child.kill()
  if (job) await job.finished
}
try {
  assert.throws(() => organizerOrigin('https://evil.test/something'))
  assert.throws(() => organizerOrigin('http://evil.test'))
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-addext','subjectAltName=DNS:localhost','-keyout',key,'-out',cert], {stdio:'ignore'})
  smtp = new SMTPServer({ secure:true, key:await readFile(key), cert:await readFile(cert),
    onAuth(auth, _session, callback) {
      if (auth.username === 'sink@example.test' && auth.password === 'fixture-password') callback(null, {user:auth.username})
      else callback(new Error('Invalid credentials'))
    },
    onData(stream, _session, callback) {
      simpleParser(stream).then(mail => {
        if (smtpReject) return callback(new Error('Synthetic SMTP rejection'))
        inbox.push(mail); callback()
      }, callback)
    },
  })
  await new Promise(resolve => smtp.listen(0, '127.0.0.1', resolve))
  const staticRoot = resolve('../dist')
  const mime = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.json':'application/json','.webp':'image/webp','.woff2':'font/woff2' }
  front = createServer(async (req,res) => {
    try {
      const url = new URL(req.url, base)
      if (url.pathname.startsWith('/api/')) {
        const downstream = request({ hostname:'127.0.0.1', port:api.port, method:req.method, path:req.url, headers:req.headers },
          response => { res.writeHead(response.statusCode,response.headers); response.pipe(res) })
        downstream.on('error', () => res.writeHead(502).end())
        return req.pipe(downstream)
      }
      const filename = resolve(staticRoot, '.' + (htmlRoutes[url.pathname] || url.pathname))
      if (!filename.startsWith(staticRoot + sep)) return res.writeHead(404).end()
      const headers = { 'Content-Type':mime[extname(filename)] || 'application/octet-stream',
        'Content-Security-Policy':csp, 'Cache-Control':'no-store','Referrer-Policy':'no-referrer' }
      res.writeHead(200,headers).end(await readFile(filename))
    } catch { if (!res.headersSent) res.writeHead(404); res.end() }
  }).listen(0,'127.0.0.1')
  await once(front,'listening')
  base = 'http://127.0.0.1:' + front.address().port
  const fixture = {
    PATH:process.env.PATH, SITE_ORIGIN:base, DB_PATH:dbPath,
    SMTP_ENABLED:'true', SMTP_HOST:'127.0.0.1', SMTP_TLS_SERVERNAME:'localhost',
    SMTP_PORT:String(smtp.server.address().port), SMTP_SECURE:'true',
    SMTP_USER:'sink@example.test', SMTP_PASSWORD:'fixture-password', SMTP_FROM_NAME:'Кружева',
    SMTP_FROM_EMAIL:'sink@example.test', NODE_EXTRA_CA_CERTS:cert,
  }
  async function launch(mode, siteOrigin = base) {
    const script = `import{once}from'node:events';import{Server}from'node:net';const l=Server.prototype.listen;Server.prototype.listen=function(p,h,c){return l.call(this,0,'127.0.0.1',c)};const{server}=await import('./index.mjs');if(!server.listening)await once(server,'listening');console.log('FIXTURE_PORT='+server.address().port)`
    const job = capture(spawn(process.execPath,['--input-type=module','-e',script],{
      env:{...fixture, SITE_ORIGIN:siteOrigin, PORT:'0', ORGANIZER_AUTH_MODE:mode, ...(mode==='migrate' ? {ADMIN_PASSWORD:legacy} : {})}, stdio:['ignore','pipe','pipe'],
    }))
    let stdout=''
    job.child.stdout.on('data', x => { stdout+=x })
    job.port = Number((await until(() => /FIXTURE_PORT=(\d+)/.exec(stdout)))?.[1])
    return job
  }
  async function cli(command, address, expected=0) {
    const job=capture(spawn(process.execPath,['admin-cli.mjs',command],{
      env:{...fixture, ORGANIZER_AUTH_MODE:'migrate'},stdio:['pipe','pipe','pipe'],
    }))
    job.child.stdin.end(address ? address+'\n' : '')
    const {code,output}=await job.finished
    assert.equal(code,expected, command + ': ' + output)
    return output
  }
  async function call(path, data, cookie, extra={}, port) {
    const response=await fetch((port ? 'http://127.0.0.1:'+port : base)+path,{
      method:data===undefined?'GET':'POST',
      headers:{...(data===undefined?{}:{Origin:base,'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{}),...extra},
      body:data===undefined?undefined:JSON.stringify(data),
    })
    return { status:response.status, body:await response.json(), cookie:response.headers.getSetCookie().find(c=>c.startsWith('kruzheva_organizer='))?.split(';')[0],
      cookies:response.headers.getSetCookie() }
  }
  const route = path => '/api/organizer/'+path
  const details = (token,cookie) => call(route('link'),{token},cookie)
  const finish = (token,pass=password,cookie,port) => call(route('finish'),{token,password:pass,confirmation:pass,consent:true,consentVersion:'1.0'},cookie,{},port)
  const login = (account=email,pass=password,cookie) => call('/api/login',{email:account,password:pass},cookie)
  const latest = async offset => {
    const mail = await until(() => inbox[offset])
    const match = mail.text.match(/http[^\s]+\/admin\/setup#[A-Za-z0-9_-]{43}/)
    assert.ok(match, 'token in text email')
    assert.ok(mail.html.includes(match[0]))
    const link=new URL(match[0])
    assert.equal(link.origin, base); assert.equal(link.search, '')
    return { link, token:link.hash.slice(1), mail }
  }
  api=await launch('migrate')
  const oldLogin=await call('/api/login',{password:legacy})
  assert.equal(oldLogin.status,200)
  const oldCookie=oldLogin.cookies.find(c=>c.startsWith('kruzheva_session='))?.split(';')[0]
  assert.equal((await call('/api/admin/state', undefined,oldCookie)).status,200)
  assert.equal((await call('/api/admin/state')).status,401)
  assert.equal((await call('/api/admin/entry-list')).status,401)
  assert.equal((await call(route('account'))).status,401)
  assert.equal((await call(route('finish'),{token:'bad'},null,{Origin:'https://outside.example.test'})).status,403)
  await cli('invite','not-an-address',1)
  await cli('invite',email)
  const original=await latest(0)
  assert.equal(original.mail.subject,'Кружева — доступ в кабинет организатора')
  assert.match(original.mail.text,/24 часов/)
  db=new DatabaseSync(dbPath)
  db.exec('PRAGMA busy_timeout=5000')
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM organizer_tokens').all()),new RegExp(original.token))
  assert.equal((await login()).status,401)
  await cli('resend',email)
  const active=await latest(1)
  assert.equal((await details(original.token)).body.state,'invalid')
  db.prepare('UPDATE organizer_tokens SET expires=? WHERE invalidated IS NULL').run(Date.now()-1000)
  assert.equal((await details(active.token)).body.state,'expired')
  await cli('resend',email)
  const setup=await latest(2)
  assert.equal((await fetch(setup.link)).status,200) // scanner GET is harmless
  assert.equal((await details(setup.token)).status,200)
  assert.equal((await call(route('finish'),{token:setup.token,password,confirmation:password})).status,400)
  assert.equal((await call(route('finish'),{token:setup.token,password,confirmation:password,consent:true,consentVersion:'old'})).status,400)
  assert.equal((await finish(setup.token,'short')).status,400)
  const otherWorker=await launch('migrate')
  const parallel=await Promise.all([finish(setup.token),finish(setup.token,password,undefined,otherWorker.port)])
  await stop(otherWorker)
  assert.deepEqual(parallel.map(result=>result.status).sort(),[200,410])
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM personal_data_consents WHERE purpose='organizer'").get().n,1)
  assert.equal((await details(setup.token)).body.state,'used')
  const wrong=await login(email,'wrong'), missing=await login('unknown@example.test','wrong')
  assert.equal(wrong.status,401); assert.deepEqual(wrong.body,missing.body)
  const first=(await login()).cookie, second=(await login(email,password,first)).cookie
  assert.ok(first&&second&&first!==second)
  assert.equal((await call('/api/admin/state',undefined,first)).status,401)
  assert.equal((await call('/api/admin/state',undefined,second)).status,200)
  assert.deepEqual((await call(route('account'),undefined,second)).body,{email})
  const executablePath=process.env.TEST_CHROMIUM_PATH
  if (executablePath || process.env.ORGANIZER_BROWSER_TEST==='1') {
    const {chromium}=await import('@playwright/test')
    browser=await chromium.launch({executablePath,args:['--no-sandbox']})
    const page=await browser.newPage({viewport:{width:320,height:740},isMobile:true,hasTouch:true})
    await page.goto(base+'/admin')
    await page.locator('#admin-email').fill(email)
    await page.locator('#admin-password').fill(password)
    await page.getByRole('button',{name:'Войти',exact:true}).click()
    await page.locator('#admin-account-link').waitFor({state:'visible'})
    for (const width of [320, 390, 620, 1024]) {
      await page.setViewportSize({width,height:740})
      const layout = await page.locator('.admin-top').evaluate(el => {
        const rect = node => node.getBoundingClientRect()
        const logo = rect(el.querySelector('.admin-brand img'))
        const title = rect(el.querySelector('.admin-brand span'))
        const actions = rect(el.querySelector('.admin-header-actions'))
        return {height:rect(el).height, logoRight:logo.right, actionsLeft:actions.left,
          actionsRight:actions.right, titleHeight:title.height, titleWidth:title.width,
          viewport:document.documentElement.clientWidth}
      })
      assert.ok(layout.height <= 120, 'compact header at '+width)
      assert.ok(layout.logoRight <= layout.actionsLeft, 'logo does not overlap actions at '+width)
      assert.ok(layout.actionsRight <= layout.viewport, 'actions stay inside viewport at '+width)
      assert.ok(layout.titleHeight <= 50 && layout.titleWidth >= 100, 'readable header title at '+width)
    }
    await page.setViewportSize({width:320,height:740})
    await page.locator('#admin-account-link').click()
    await page.getByText(email,{exact:true}).waitFor()
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
    await page.close()
  }
  assert.equal((await call(route('account/password'),{currentPassword:'wrong',password:next,confirmation:next},second)).status,401)
  assert.equal((await call(route('account/password'),{currentPassword:password,password:next,confirmation:next},second)).status,200)
  assert.equal((await call(route('account'),undefined,second)).status,401)
  const third=(await login(email,next)).cookie
  assert.ok(third)
  assert.equal((await call(route('account/email'),{currentPassword:next,email:changedEmail},third)).status,200)
  const emailLink=await latest(3)
  assert.match(emailLink.mail.text,/30 минут/)
  assert.equal((await details(emailLink.token)).body.state,'signin')
  assert.equal((await details(emailLink.token,third)).body.email,changedEmail)
  assert.equal((await call(route('finish'),{token:emailLink.token},third)).status,200)
  assert.equal((await call(route('account'),undefined,third)).status,401)
  const current=(await login(changedEmail,next)).cookie
  assert.ok(current)
  const absent=await call(route('recovery'),{email:'unknown@example.test'})
  const present=await call(route('recovery'),{email:changedEmail})
  assert.deepEqual([absent.status,absent.body],[present.status,present.body])
  const recovery=await latest(4)
  assert.match(recovery.mail.text,/30 минут/)
  const repeated = await call(route('recovery'),{email:changedEmail})
  assert.deepEqual([repeated.status,repeated.body],[present.status,present.body])
  await wait(1000)
  assert.equal((await details(recovery.token)).status,200)
  assert.equal(inbox.length,5)
  console.log('PASS: repeated recovery preserves existing link')

  if (browser) {
    const page=await browser.newPage({viewport:{width:320,height:740},isMobile:true,hasTouch:true})
    await page.goto(recovery.link.href)
    await page.getByText(changedEmail,{exact:true}).waitFor()
    assert.equal(new URL(page.url()).hash,'')
    await page.getByLabel('Новый пароль',{exact:true}).fill(password)
    await page.getByLabel('Повторите пароль').fill(password)
    await page.locator('[data-password-toggle][aria-controls="auth-password-1"]').click()
    assert.equal(await page.getByLabel('Новый пароль',{exact:true}).getAttribute('type'),'text')
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
    await page.getByRole('button',{name:'Сохранить пароль'}).click()
    await page.getByText('Пароль сохранён. Теперь можно войти в кабинет.').waitFor()
    await page.goto(base+'/admin/forgot')
    await page.getByRole('textbox',{name:'Электронная почта'}).fill('missing@example.test')
    await page.getByRole('button',{name:'Отправить ссылку'}).click()
    await page.getByText('Если для этого адреса есть действующая учётная запись', {exact:false}).waitFor()
    await page.close()
  } else assert.equal((await finish(recovery.token)).status,200)
  assert.equal((await call('/api/admin/state',undefined,current)).status,401)
  const bag=(await login(changedEmail)).cookie
  const bag2=(await login(changedEmail)).cookie
  assert.ok(bag&&bag2)
  assert.equal((await call(route('account/sessions'),{},bag)).status,200)
  assert.equal((await call('/api/admin/state',undefined,bag2)).status,401)
  smtpReject=true
  await cli('reset',changedEmail,1)
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM organizer_tokens WHERE purpose='reset' AND used IS NULL AND invalidated IS NULL").get().count,0)
  smtpReject=false
  await cli('reset',changedEmail)
  const resetByCli=await latest(5)
  assert.equal((await details(resetByCli.token)).status,200)
  // Restart into personal accounts without an ADMIN_PASSWORD; SQLite data stays readable.
  const workspace=db.prepare('SELECT * FROM workspace').get()
  await stop(api)
  api=await launch('accounts')
  assert.deepEqual(db.prepare('SELECT * FROM workspace').get(),workspace)
  assert.equal((await call('/api/login',{password:legacy})).status,401)
  const live=(await login(changedEmail)).cookie
  assert.ok(live)
  const httpsOrigin = 'https://kruzheva.example.test'
  const httpsWorker = await launch('accounts', httpsOrigin)
  const secure = await call('/api/login', {email:changedEmail,password}, null, {Origin:httpsOrigin}, httpsWorker.port)
  await stop(httpsWorker)
  assert.equal(secure.status, 200)
  assert.match(secure.cookies[0], /HttpOnly; SameSite=Strict; Path=\/api; Max-Age=43200; Secure/)
  assert.match(await cli('list'),/updated@example.test\s+active/)
  await cli('revoke',changedEmail)
  assert.equal((await call('/api/admin/state',undefined,live)).status,401)
  assert.equal((await login(changedEmail)).status,401)
  assert.equal((await details(resetByCli.token)).body.state,'invalid')

  await cli('restore',changedEmail)
  const restored=await latest(6)
  assert.match(await cli('list'),/updated@example.test\s+pending/)
  assert.equal((await details(restored.token)).status,200)
  assert.equal((await login(changedEmail,password)).status,401)
  assert.equal((await finish(restored.token,next)).status,200)
  assert.equal((await details(restored.token)).body.state,'used')
  assert.equal((await login(changedEmail,password)).status,401)

  const restoredLogin=await login(changedEmail,next)
  assert.equal(restoredLogin.status,200)
  assert.ok(restoredLogin.cookie)
  assert.equal((await call('/api/admin/state',undefined,live)).status,401)

  await cli('restore',changedEmail,1)
  await cli('revoke',changedEmail)
  assert.equal((await call('/api/admin/state',undefined,restoredLogin.cookie)).status,401)
  assert.ok(logs.every(log => !log.includes(restored.token)))

  console.log('PASS: restore, new password, session revocation')

  // Isolate rate-limit test from earlier authentication scenarios.
  // This database is a temporary test fixture.
  db.prepare('DELETE FROM rate_limits').run()

  let limited
  for (let attempt=0;attempt<11;attempt++) {
    limited=await login('blocked@example.test','wrong')
    assert.equal(limited.status,attempt<10?401:429)
  }
  console.log('PASS: login rate limiting')

  await stop(api)
  api=await launch('accounts')
  assert.equal((await login('blocked@example.test','wrong')).status,429)
  console.log('PASS: rate limits persist after restart')


  await stop(api)
  assert.ok(logs.every(log => ![password,next,original.token,setup.token,recovery.token,resetByCli.token].some(value=>log.includes(value))), 'no token/password in stdout or stderr')
  console.log('Organizer accounts passed: real local SMTP TLS, CLI, legacy migration/cutover, concurrent token use, password/email changes, recovery, logout, revoke, CSRF, storage and logs' + (browser ? ', Chromium 320px.' : '.'))
} finally {
  await browser?.close()
  await stop(api)
  for(const child of childJobs) if (child.exitCode===null && child.signalCode===null) child.kill()
  front?.closeAllConnections(); front?.close()
  if (smtp) await new Promise(resolve=>smtp.close(resolve))
  db?.close()
  await rm(root,{force:true,recursive:true})
}
