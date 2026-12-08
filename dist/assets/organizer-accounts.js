const el = id => document.getElementById(id)
const status = message => { el('auth-status').textContent = message }
const error = message => { el('auth-error').textContent = message }
const showEmail = email => {
  el('organizer-email').textContent = email
  el('organizer-email').hidden = false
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
    error(''); status('')
    if (values.password !== values.confirmation) return error('Пароли не совпадают.')
    submit.disabled = true
    form.setAttribute('aria-busy', 'true')
    status('Подождите…')
    try { await action(values) }
    catch (failure) { status(''); error(failure.message) }
    finally { submit.disabled = false; form.removeAttribute('aria-busy') }
  })
}
for (const toggle of document.querySelectorAll('[data-show]')) {
  const fields = [...toggle.closest('form').querySelectorAll('input[type=password]')]
  toggle.addEventListener('change', () => fields.forEach(input => { input.type = toggle.checked ? 'text' : 'password' }))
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
        el('setup-submit').textContent = 'Подтвердить адрес'
        el('password-fields').hidden = true
        for (const input of el('password-fields').querySelectorAll('input')) input.disabled = true
      } else if (detail.purpose === 'reset') document.querySelector('h1').textContent = 'Установить новый пароль'
      form.hidden = false
      wire(form, async values => {
        await request('finish', { ...values, token })
        form.reset()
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
      const info = await request('account')
      showEmail(info.email)
      el('account-controls').hidden = false
      wire(el('password-form'), async values => {
        await request('account/password', values)
        location.assign('/admin')
      })
      wire(el('email-form'), async values => {
        await request('account/email', values)
        el('email-form').reset()
        status('Откройте ссылку из письма на новый адрес в этом браузере.')
      })
      wire(el('sessions-form'), async () => {
        await request('account/sessions', {})
        location.assign('/admin')
      })
    }
  }
}
start().catch(failure => error(failure.message))
