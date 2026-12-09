const el = id => document.getElementById(id)
const status = message => { el('auth-status').textContent = message }
const error = message => { el('auth-error').textContent = message }
const showEmail = email => {
  el('organizer-email').textContent = email
  el('organizer-email').hidden = false
  const currentEmail = el('current-email-display')
  if (currentEmail) currentEmail.textContent = email
}
async function request(path, data) {
  const response = await fetch('/api/organizer/' + path, {
    credentials: 'same-origin', cache: 'no-store',
    ...(data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
  })
  let result
  try { result = await response.json() } catch { result = {} }
  if (!response.ok) throw Object.assign(new Error(result.error || 'Не удалось выполнить запрос. Попробуйте позже.'), { state: result.state })
  return result
}
function wire(form, action) {
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const submit = form.querySelector('button[type=submit]')
    if (submit.disabled) return
    const values = Object.fromEntries(new FormData(form))
    const dialog = form.closest('dialog')
    const notify = (kind, message) => el(dialog ? `${dialog.id}-${kind}` : `auth-${kind}`).textContent = message
    notify('error', ''); notify('status', ''); error(''); status('')
    if (values.password !== values.confirmation) return notify('error', 'Пароли не совпадают.')
    submit.disabled = true
    form.setAttribute('aria-busy', 'true')
    const caption = submit.textContent
    submit.textContent = 'Подождите…'
    try { await action(values) }
    catch (failure) { notify('status', ''); notify('error', failure.message) }
    finally { submit.disabled = false; submit.textContent = caption; form.removeAttribute('aria-busy') }
  })
}
function setPasswordVisibility(toggle, visible) {
  const input = el(toggle.getAttribute('aria-controls'))
  input.type = visible ? 'text' : 'password'
  toggle.setAttribute('aria-pressed', String(visible))
  toggle.setAttribute('aria-label', visible ? 'Скрыть пароль' : 'Показать пароль')
  toggle.title = toggle.getAttribute('aria-label')
}
function resetPasswordVisibility(form) {
  for (const toggle of form.querySelectorAll('[data-password-toggle]')) setPasswordVisibility(toggle, false)
}
for (const toggle of document.querySelectorAll('[data-password-toggle]')) {
  toggle.addEventListener('click', () => setPasswordVisibility(toggle, toggle.getAttribute('aria-pressed') !== 'true'))
}
for (const opener of document.querySelectorAll('[data-dialog]')) {
  const dialog = el(opener.dataset.dialog)
  const form = dialog.querySelector('form')
  const busy = () => form.hasAttribute('aria-busy')
  opener.addEventListener('click', () => {
    error(''); status('')
    dialog.showModal()
  })
  for (const close of dialog.querySelectorAll('[data-close]')) close.addEventListener('click', () => { if (!busy()) dialog.close() })
  dialog.addEventListener('cancel', event => { if (busy()) event.preventDefault() })
  dialog.addEventListener('close', () => {
    form.reset()
    resetPasswordVisibility(form)
    el(`${dialog.id}-error`).textContent = ''
    el(`${dialog.id}-status`).textContent = ''
    opener.focus()
  })
}
async function start() {
  switch (document.body.dataset.page) {
    case 'setup': {
      const token = location.hash.slice(1)
      // No token in logs, URL query, storage, navigation, or history after reading.
      history.replaceState(null, '', location.pathname)
      status('Проверяем ссылку…')
      let detail
      try { detail = await request('link', { token }) }
      catch (failure) {
        status('')
        error(failure.message)
        el('setup-recovery').hidden = failure.state === 'signin'
        return
      }
      status('')
      showEmail(detail.email)
      const form = el('setup-form')
      if (detail.purpose === 'email') {
        document.querySelector('h1').textContent = 'Подтверждение электронной почты'
        document.querySelector('.auth-intro').textContent = 'Подтвердите новый адрес для входа в кабинет.'
        el('setup-submit').textContent = 'Подтвердить адрес'
        el('password-fields').hidden = true
        for (const input of el('password-fields').querySelectorAll('input')) input.disabled = true
      } else if (detail.purpose === 'reset') document.querySelector('h1').textContent = 'Установить новый пароль'
      const consent = el('organizer-consent-checkbox')
      const invite = detail.purpose === 'invite'
      consent.disabled = !invite
      consent.required = invite
      el('organizer-consent-field').hidden = !invite
      form.hidden = false
      wire(form, async values => {
        await request('finish', { ...values, token, consent: invite && consent.checked, consentVersion: invite ? '1.0' : undefined })
        form.reset()
        resetPasswordVisibility(form)
        form.hidden = true
        status(detail.purpose === 'email' ? 'Адрес подтверждён. Войдите с новым адресом.' : 'Пароль сохранён. Теперь можно войти в кабинет.')
      })
      break
    }
    case 'forgot': {
      const form = el('forgot-form')
      wire(form, async values => {
        await request('recovery', values)
        form.hidden = true
        status('Если для этого адреса есть действующая учётная запись, мы отправим письмо со ссылкой.')
      })
      break
    }
    case 'account': {
      status('Загружаем учётную запись…')
      const info = await request('account')
      status('')
      showEmail(info.email)
      el('account-controls').hidden = false
      wire(el('password-form'), async values => {
        await request('account/password', values)
        location.assign('/admin')
      })
      wire(el('email-form'), async values => {
        await request('account/email', values)
        el('email-dialog').close()
        status('Откройте ссылку из письма на новый адрес в этом браузере.')
      })
      wire(el('sessions-form'), async () => {
        await request('account/sessions', {})
        location.assign('/admin')
      })
    }
  }
}
start().catch(failure => { status(''); error(failure.message) })
