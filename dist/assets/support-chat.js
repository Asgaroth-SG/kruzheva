import { showFormValidation, systemCopy, systemMessage, systemMessageFromText } from './system-messages.js?v=1'

const root = document.createElement('div')
root.className = 'support-chat'
root.innerHTML = `
  <button class="support-chat-toggle" type="button" aria-label="Открыть помощь" aria-expanded="false" aria-controls="support-chat-panel">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-3.5-.7L3 21l1.7-5A8.5 8.5 0 1 1 20 11.5Z"/><path d="M8 11h8M8 14h5"/></svg>
    <span>Помощь</span>
  </button>
  <dialog class="support-chat-panel" id="support-chat-panel" role="dialog" aria-label="Помощь посетителям" hidden>
    <div class="support-chat-head">
      <span class="support-chat-brand" aria-hidden="true"><img src="./assets/ensemble-logo-BrhCCwR8.webp" alt=""></span>
      <div class="support-chat-head-copy"><strong>Чем помочь?</strong><small>Концерт и приглашения</small></div>
      <button class="support-chat-close" type="button" aria-label="Закрыть помощь">×</button>
    </div>
    <div class="support-chat-body">
      <div class="support-chat-greeting"><span class="support-chat-avatar" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m12 2 1.6 5.4L19 9l-5.4 1.6L12 16l-1.6-5.4L5 9l5.4-1.6L12 2Z"/><path d="m19 17 .6 1.4L21 19l-1.4.6L19 21l-.6-1.4L17 19l1.4-.6L19 17Z"/></svg></span><p class="support-chat-bubble">Здравствуйте! Подскажу, с чего начать.</p></div>
      <div class="support-chat-options">
        <button type="button" data-topic="tickets">Где найти приглашения?</button>
        <button type="button" data-topic="seats">Как оформить приглашения?</button>
        <button type="button" data-topic="code">Не приходит код подтверждения</button>
        <button type="button" data-topic="recovery">Как получить письмо повторно?</button>
        <button type="button" data-topic="change">Как изменить или отменить приглашение?</button>
      </div>
      <div class="support-chat-answer" role="status" hidden></div>
      <button class="support-chat-write" type="button" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-3.5-.7L3 21l1.7-5A8.5 8.5 0 1 1 20 11.5Z"/><path d="M8 11h8M8 14h5"/></svg><span>Написать организатору</span></button>
      <p class="support-chat-fallback" hidden>Связаться с организатором можно на странице <a href="./contacts.html">«Контакты»</a>.</p>
      <form class="support-chat-form" hidden>
        <label>Ваше имя<input name="name" autocomplete="name" minlength="2" maxlength="80" required></label>
        <label>Электронная почта<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
        <label>Сообщение<textarea name="message" maxlength="2000" required placeholder="Опишите вопрос. Не указывайте пароль и данные банковской карты."></textarea></label>
        <label class="support-chat-consent"><input name="consent" type="checkbox" required><span>Согласен на обработку данных для ответа на обращение. <a href="./privacy.html" target="_blank" rel="noopener">Политика конфиденциальности</a></span></label>
        <div class="support-chat-trap" aria-hidden="true"><label>Сайт<input name="website" tabindex="-1" autocomplete="off"></label></div>
        <p class="support-chat-status" role="status"></p>
        <button type="submit">Отправить сообщение</button>
      </form>
    </div>
  </dialog>`
document.body.append(root)

const toggle = root.querySelector('.support-chat-toggle')
const panel = root.querySelector('.support-chat-panel')
const close = root.querySelector('.support-chat-close')
const answer = root.querySelector('.support-chat-answer')
const write = root.querySelector('.support-chat-write')
const fallback = root.querySelector('.support-chat-fallback')
const form = root.querySelector('.support-chat-form')
const footer = document.createElement('div')
footer.className = 'support-chat-footer'
footer.hidden = true
panel.append(footer)
footer.append(write, fallback)
const status = root.querySelector('.support-chat-status')
const submit = form.querySelector('[type=submit]')
form.id = 'support-contact-form'
submit.setAttribute('form', form.id)
const submitFooter = document.createElement('div')
submitFooter.className = 'support-chat-footer support-submit-footer'
submitFooter.hidden = true
panel.append(submitFooter)
const limitNotice = document.createElement('p')
limitNotice.className = 'support-limit-notice'
limitNotice.hidden = true
submitFooter.append(limitNotice)
let blockedUntil = 0
let sending = false
function refreshSubmit() {
  const seconds = Math.max(0, Math.ceil((blockedUntil - Date.now()) / 1000))
  submit.disabled = sending || seconds > 0
  if (!mobile.matches && seconds) { status.textContent = 'Повторная отправка через ' + Math.floor(seconds / 60) + ' мин. ' + String(seconds % 60).padStart(2,'0') + ' сек.'; status.dataset.limit = 'true' }
  else if (status.dataset.limit) { status.replaceChildren(); delete status.dataset.limit }
  limitNotice.hidden = !seconds
  limitNotice.textContent = seconds ? 'Повторная отправка через ' + Math.floor(seconds / 60) + ' мин. ' + String(seconds % 60).padStart(2,'0') + ' сек.' : ''
}
setInterval(refreshSubmit, 1000)
const errors = {name:'Укажите ваше имя.',email:'Проверьте адрес электронной почты.',message:'Введите сообщение.',consent:'Подтвердите согласие.'}
form.noValidate = true
function validateField(field) {
  const label = field.closest('label')
  if (!label || !errors[field.name]) return true
  const valid = field.validity.valid && (field.type === 'checkbox' || Boolean(field.value.trim()))
  let error = label.querySelector('.support-field-error')
  if (!error) { error = document.createElement('span'); error.className = 'support-field-error'; error.id = 'support-error-' + field.name; label.append(error) }
  error.textContent = valid ? '' : errors[field.name]
  error.hidden = valid
  field.setAttribute('aria-invalid', String(!valid))
  if (!valid) field.setAttribute('aria-describedby', error.id)
  else field.removeAttribute('aria-describedby')
  return valid
}
form.addEventListener('input', event => { if (event.target.getAttribute('aria-invalid') === 'true') validateField(event.target) })
const greeting = root.querySelector('.support-chat-greeting')
const back = document.createElement('button')
back.type = 'button'
back.className = 'support-chat-write support-chat-back'
back.textContent = 'Вернуться к вопросам'
back.hidden = true
form.before(back)
const headBack = document.createElement('button')
headBack.type = 'button'
headBack.className = 'support-chat-head-back'
headBack.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>'
headBack.setAttribute('aria-label','Вернуться к вопросам')
headBack.hidden = true
root.querySelector('.support-chat-head').prepend(headBack)
headBack.addEventListener('click', () => { showScreen('questions'); write.focus() })
const success = document.createElement('div')
success.className = 'support-chat-success'
success.setAttribute('role','status')
success.hidden = true
form.after(success)
let mailAvailable = false
function showScreen(screen) {
  const questions = screen === 'questions'
  greeting.hidden = !questions
  options.hidden = !questions
  footer.hidden = !questions
  write.hidden = !questions || !mailAvailable
  fallback.hidden = !questions || mailAvailable
  form.hidden = screen !== 'form'
  submitFooter.hidden = screen !== 'form' || !mobile.matches
  if (mobile.matches) submitFooter.append(submit)
  else form.append(submit)
  refreshSubmit()
  success.hidden = screen !== 'success'
  panel.dataset.screen = screen
  headBack.hidden = questions || (screen === 'success' && mobile.matches)
  root.querySelector('.support-chat-head-copy strong').textContent = questions ? 'Чем помочь?' : screen === 'success' && mobile.matches ? 'Обращение отправлено' : 'Написать организатору'
  back.hidden = screen !== 'success'
  back.classList.toggle('support-chat-back-primary', screen === 'success')
  if (screen === 'success') success.after(back)
  else form.before(back)
  root.querySelector('.support-chat-body').scrollTop = 0
}
back.addEventListener('click', () => { showScreen('questions'); write.focus() })
let availabilityChecked = false

async function checkAvailability() {
  if (availabilityChecked) return
  availabilityChecked = true
  try {
    const response = await fetch('/api/public', { cache: 'no-store' })
    if (!response.ok) throw new Error('API unavailable')
    const data = await response.json()
    mailAvailable = Boolean(data.mailEnabled)
    showScreen('questions')
  } catch { showScreen('questions') }
}

const mobile = matchMedia('(max-width:760px)')
let locked = null
const viewport = window.visualViewport
const body = panel.querySelector('.support-chat-body')
function syncHelpViewport() {
  if (!mobile.matches || !panel.open) return
  panel.style.setProperty('--help-height', (viewport?.height ?? innerHeight) + 'px')
  panel.style.setProperty('--help-top', (viewport?.offsetTop ?? 0) + 'px')
}
function revealField() {
  requestAnimationFrame(() => {
    const field = document.activeElement
    if (!mobile.matches || !panel.open || !form.contains(field) || !field.matches('input,textarea')) return
    const rect = (field.closest('label') || field).getBoundingClientRect()
    const bounds = body.getBoundingClientRect()
    if (rect.bottom > bounds.bottom - 12) body.scrollTop += rect.bottom - bounds.bottom + 12
    else if (rect.top < bounds.top + 12) body.scrollTop -= bounds.top + 12 - rect.top
  })
}
// Opt-in geometry diagnostics; no form values or personal data collected.
if (new URLSearchParams(location.search).has('helpdebug')) {
  const debug = document.createElement('pre')
  debug.setAttribute('aria-hidden','true')
  debug.style.cssText = 'position:fixed;left:4px;top:4px;z-index:2147483647;margin:0;padding:5px;background:#111e;color:#fff;font:10px/1.2 monospace;pointer-events:none;white-space:pre-wrap;max-width:95vw'
  panel.append(debug)
  const measure = el => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el)
    return [r.top,r.bottom,r.height].map(Math.round).join('/') + ' h=' + s.height + ' d=' + s.display
  }
  setInterval(() => {
    if (!panel.open) return
    const s = getComputedStyle(panel)
    debug.textContent = [
      'inner=' + innerHeight + ' client=' + document.documentElement.clientHeight + ' DPR=' + devicePixelRatio,
      'VV h=' + Math.round(viewport?.height ?? 0) + ' top=' + Math.round(viewport?.offsetTop ?? 0) + ' scale=' + viewport?.scale,
      'panel ' + measure(panel),
      'grid=' + s.gridTemplateRows + ' padding=' + s.padding,
      'body ' + measure(body) + ' scroll=' + body.scrollTop,
      'footer ' + measure(submitFooter),
      'button ' + measure(submit)
    ].join('\n')
  }, 250)
}

let helpViewportFrame
let helpViewportTimer
function viewportChanged() {
  syncHelpViewport()
  cancelAnimationFrame(helpViewportFrame)
  helpViewportFrame = requestAnimationFrame(() => { syncHelpViewport(); revealField() })
  clearTimeout(helpViewportTimer)
  helpViewportTimer = setTimeout(() => { syncHelpViewport(); revealField() }, 300)
}
viewport?.addEventListener('resize', viewportChanged)
viewport?.addEventListener('scroll', viewportChanged)
window.addEventListener('resize', viewportChanged)
panel.addEventListener('focusin', viewportChanged)
panel.addEventListener('focusout', viewportChanged)
function unlock() {
  if (!locked) return
  const saved = locked
  locked = null
  document.documentElement.classList.remove('support-modal-open')
  window.scrollTo(saved.x,saved.y)
}
function configureOpen() {
  if (panel.open) panel.close()
  if (mobile.matches) {
    if (!locked) locked = {x:scrollX,y:scrollY}
    document.documentElement.classList.add('support-modal-open')
    panel.showModal()
    panel.setAttribute('aria-modal','true')
    syncHelpViewport()
  } else {
    unlock()
    panel.show()
    panel.removeAttribute('aria-modal')
  }
  headBack.hidden = panel.dataset.screen !== 'form' && (panel.dataset.screen !== 'success' || mobile.matches)
}
mobile.addEventListener('change', () => { showScreen(panel.dataset.screen || 'questions'); if (!panel.hidden) configureOpen() })
panel.addEventListener('cancel', event => { event.preventDefault(); setOpen(false) })
function setOpen(open, restoreFocus = true) {
  toggle.setAttribute('aria-expanded', String(open))
  toggle.setAttribute('aria-label', open ? 'Закрыть помощь' : 'Открыть помощь')
  if (open) {
    panel.hidden = false
    configureOpen()
    checkAvailability()
    close.focus({preventScroll:true})
  } else {
    if (panel.open) panel.close()
    panel.hidden = true
    unlock()
    if (restoreFocus) toggle.focus({preventScroll:true})
  }
}

toggle.addEventListener('click', () => setOpen(panel.hidden))
close.addEventListener('click', () => setOpen(false))
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !panel.hidden) setOpen(false) })

const onHall = location.pathname.endsWith('/hall.html')
const onInvitation = location.pathname.endsWith('/invitation.html')
const optionIcons = {
  tickets: '<path d="M4 5h16v4a2 2 0 0 0 0 4v6H4v-6a2 2 0 0 0 0-4V5Z"/><path d="M12 5v14" stroke-dasharray="2 3"/>',
  seats: '<path d="M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3"/><path d="M4 11a2 2 0 0 1 2 2v4h12v-4a2 2 0 0 1 2-2 2 2 0 0 1 2 2v6H2v-6a2 2 0 0 1 2-2Z"/>',
  code: '<rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h.1m5.9 0h.1M9 12h.1m5.9 0h.1M9 16h.1m5.9 0h.1"/>',
  recovery: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  change: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L9 17l-4 1 1-4L16.5 3.5Z"/>',
}
root.querySelectorAll('[data-topic]').forEach(button => {
  const label = document.createElement('span')
  label.className = 'support-chat-option-label'
  label.textContent = button.textContent
  const icon = document.createElement('span')
  icon.className = 'support-chat-option-icon'
  icon.setAttribute('aria-hidden', 'true')
  icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${optionIcons[button.dataset.topic]}</svg>`
  const arrow = document.createElement('span')
  arrow.className = 'support-chat-option-arrow'
  arrow.setAttribute('aria-hidden', 'true')
  arrow.textContent = '›'
  button.setAttribute('aria-expanded', 'false')
  button.replaceChildren(icon, label, arrow)
})
const order = onHall ? ['seats', 'code', 'tickets', 'recovery', 'change']
  : onInvitation ? ['tickets', 'recovery', 'change', 'seats', 'code']
    : ['seats', 'tickets', 'code', 'recovery', 'change']
const options = root.querySelector('.support-chat-options')
for (const topic of order) options.append(options.querySelector(`[data-topic="${topic}"]`))
if (onHall) root.querySelector('.support-chat-bubble').textContent = 'Здравствуйте! Помогу выбрать места или найти приглашение.'
if (onInvitation) root.querySelector('.support-chat-bubble').textContent = 'Здравствуйте! Помогу найти приглашение или получить письмо повторно.'

const topics = {
  tickets: {
    title: 'Где найти приглашения?',
    body: 'На схеме зала откройте «Мои приглашения». Там можно открыть или скачать приглашения, оформленные на этом устройстве. Если их там нет, выберите «Найти приглашения по почте».',
    actions: [['Мои приглашения', 'my-tickets'], ['Найти приглашения по почте', 'recover-ticket']],
  },
  seats: {
    title: 'Как оформить приглашения?',
    body: 'Выберите до четырёх свободных мест. Они могут быть в разных рядах. Заполните форму, нажмите «Продолжить» и введите шесть цифр из письма. После подтверждения почты приглашения можно открыть или скачать на сайте.',
    actions: [['Перейти к схеме зала', 'hall']],
  },
  code: {
    title: 'Не приходит код подтверждения',
    body: 'Проверьте адрес на экране ввода кода и папку «Спам». Если в адресе ошибка, закройте окно и начните оформление заново. Когда закончится отсчёт, нажмите «Отправить новый код». Места удерживаются до 10 минут, и новый код не продлевает это время.',
    actions: [['Открыть контакты', 'contacts']],
  },
  recovery: {
    title: 'Как получить письмо повторно?',
    body: 'В «Моих приглашениях» выберите «Найти приглашения по почте» и введите адрес, который указали при оформлении. Если письма нет во «Входящих», проверьте папку «Спам».',
    actions: [['Найти приглашения по почте', 'recover-ticket'], ['Открыть контакты', 'contacts']],
  },
  change: {
    title: 'Как изменить или отменить приглашение?',
    body: 'В «Моих приглашениях» нажмите «Отменить» рядом с нужными местами. Следуйте подсказкам на экране и подтвердите отмену. Если приглашения сохранились только в письме, откройте в нём ссылку «Управлять приглашениями». Чтобы поменять места, отмените ненужные приглашения и оформите новые на свободные места.',
    actions: [['Мои приглашения', 'my-tickets'], ['Найти приглашения по почте', 'recover-ticket']],
  },
}

function openHallDialog(recovery) {
  const launcher = document.querySelector('#open-saved-tickets')
  if (!launcher) return false
  return !launcher.dispatchEvent(new CustomEvent('kruzheva:open-saved-tickets', {
    detail: { recovery },
    cancelable: true,
  }))
}

root.querySelectorAll('[data-topic]').forEach(button => button.addEventListener('click', () => {
  const { title, body, actions } = topics[button.dataset.topic]
  if (!answer.hidden && answer.previousElementSibling === button) { answer.hidden = true; button.setAttribute('aria-expanded','false'); return }
  options.querySelectorAll('[data-topic]').forEach(item => item.setAttribute('aria-expanded',String(item === button)))
  button.after(answer)
  answer.replaceChildren()
  const copy = document.createElement('p')
  copy.textContent = body
  const links = document.createElement('div')
  links.className = 'support-chat-actions'
  const eventId = new URLSearchParams(location.search).get('event')
  for (const [label, action] of actions) {
    const link = document.createElement('a')
    link.textContent = label
    const href = action === 'contacts' ? './contacts.html'
      : action === 'hall' ? './hall.html'
        : `./hall.html#${action}`
    const destination = new URL(href, location.href)
    if (eventId && destination.pathname.endsWith('/hall.html')) destination.searchParams.set('event', eventId)
    link.href = destination.href
    if (onHall && (action === 'my-tickets' || action === 'recover-ticket')) {
    link.addEventListener('click', event => {
        setOpen(false, false)
        if (openHallDialog(action === 'recover-ticket')) event.preventDefault()
    })
    }
    links.append(link)
  }
  answer.append(copy, links)
  answer.hidden = false
  answer.scrollIntoView({ block: 'nearest' })
}))

write.addEventListener('click', () => { showScreen('form'); headBack.focus({preventScroll:true}) })
form.addEventListener('submit', async event => {
  event.preventDefault()
  if (sending || blockedUntil > Date.now()) return
  const invalid = [...form.elements].filter(field => errors[field.name] && !validateField(field))
  if (invalid.length) { invalid[0].focus({preventScroll:true}); revealField(); return }
  sending = true
  refreshSubmit()
  systemMessage(status, 'info', 'Отправляем сообщение', 'Подождите, пока завершится отправка.')
  try {
    const response = await fetch('/api/support', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: form.elements.namedItem("name").value, email: form.elements.namedItem("email").value,
        message: form.elements.namedItem("message").value, trap: form.elements.namedItem("website").value,
        consent: form.elements.namedItem("consent").checked,
        page: location.pathname + location.search,
      }),
    })
    const result = await response.json().catch(() => null)
    if (response.status === 429 && Number(result?.retryAfter) > 0) {
      blockedUntil = Date.now() + Number(result.retryAfter) * 1000
      status.replaceChildren()
      refreshSubmit()
      return
    }
    if (!response.ok) {
      systemMessageFromText(status, 'error', result?.error || 'Не удалось отправить сообщение', systemCopy.retry)
      return
    }
    if (!result?.ok || !result.reference) {
      systemMessage(status, 'error', 'Не удалось подтвердить отправку', 'Проверьте поля и попробуйте ещё раз.')
      return
    }
    form.reset()
    form.querySelectorAll('[aria-invalid]').forEach(el => { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby') })
    form.querySelectorAll('.support-field-error').forEach(el => { el.hidden = true; el.textContent = '' })
    success.replaceChildren()
    const heading = document.createElement('h2')
    heading.textContent = 'Обращение принято'
    const reference = document.createElement('p')
    reference.className = 'support-chat-reference'
    const label = document.createElement('span')
    label.textContent = 'Номер обращения'
    const number = document.createElement('strong')
    number.textContent = result.reference
    reference.append(label, number)
    const notice = document.createElement('div')
    const mark = document.createElement('div')
    mark.className = 'support-success-mark'
    mark.setAttribute('aria-hidden','true')
    mark.innerHTML = '<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4L19 6"/></svg>'
    success.append(mark, heading, reference, notice)
    notice.classList.add(result.confirmationSent ? 'support-mail-confirmed' : 'support-mail-warning')
    systemMessage(notice, result.confirmationSent ? 'success' : 'warning',
      result.confirmationSent ? 'Подтверждение отправлено на вашу почту' : 'Сохраните номер обращения',
      result.confirmationSent ? ''
        : 'Не удалось отправить письмо с номером обращения. Сохраните номер, чтобы уточнить статус.')
    status.replaceChildren()
    showScreen('success')
    back.focus({preventScroll:true})
  } catch { systemMessage(status, 'error', 'Не удалось проверить результат отправки', systemCopy.retry) }
  finally { sending = false; refreshSubmit() }
})
