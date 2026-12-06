import { systemCopy, systemMessage, systemMessageFromText } from './system-messages.js?v=1'
import { seatLocation } from './seat-label.js'
import { eventStatusLabels, watchEventStatus } from './event-status.js'

const get = id => document.getElementById(id)
const heading = get('manage-heading')
const stepIcon = get('manage-step-icon')
const status = get('manage-status')
const eventName = get('manage-event')
const form = get('manage-seats')
const next = get('manage-next')
const selectedCount = get('manage-count')
const confirmationCount = get('manage-selected-count')
const confirmation = get('manage-confirm')
const result = get('manage-result')
const keep = get('manage-keep')
const accept = get('manage-accept')
const error = get('manage-error')
const more = get('manage-more')
const back = get('manage-back')
const recovery = get('manage-recovery')
const token = new URLSearchParams(location.hash.slice(1)).get('token')
const listFormat = new Intl.ListFormat('ru', { type: 'conjunction' })
const pluralRules = new Intl.PluralRules('ru')
let current
let selection = []
let pending = false

async function request(method, seats) {
  const response = await fetch('/api/bookings/manage', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, seats }),
  }).catch(() => { throw new Error(systemCopy.retry) })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data?.event) {
    throw Object.assign(new Error(data?.error || systemCopy.retry), { status: response.status })
  }
  return data
}

function show(step, title, focus = false) {
  for (const section of [form, confirmation, result]) section.hidden = section !== step
  heading.textContent = title
  const icon = step === confirmation || step === form ? 'checklist' : step === result && current.cancelled.length ? 'check' : 'ticket'
  stepIcon.setAttribute('href', './assets/invitation-flow-icons.svg#' + icon)
  if (focus) heading.focus()
}

function countLabel(count) {
  const unit = { one: 'место', few: 'места', many: 'мест', other: 'места' }[pluralRules.select(count)]
  return count + ' ' + unit
}

function groupSeats(places) {
  const groups = new Map()
  for (const place of places) {
    const location = seatLocation(place)
    if (!groups.has(location)) groups.set(location, [])
    groups.get(location).push(place)
  }
  return groups
}

function fillSummary(element, places) {
  element.replaceChildren(...Array.from(groupSeats(places), ([location, seats]) => {
    const item = document.createElement('li')
    const numbers = seats.map(place => place.number).sort((a, b) => a - b).map(String)
    const unit = numbers.length === 1 ? 'место' : 'места'
    item.textContent = `${location} · ${unit} ${listFormat.format(numbers)}`
    return item
  }))
  element.hidden = !places.length
}

function updateSelection() {
  const ids = new Set(new FormData(form).getAll('seat'))
  selection = current.places.filter(place => ids.has(place.id))
  next.disabled = !selection.length
  selectedCount.textContent = selection.length ? 'Выбрано ' + countLabel(selection.length) : 'Ничего не выбрано'
}

function showSelection(focus = false, reuse = false) {
  if (!reuse) {
    const groups = Array.from(groupSeats(current.places), ([location, seats]) => {
      const fieldset = document.createElement('fieldset')
      const legend = document.createElement('legend')
      legend.textContent = location
      fieldset.append(legend)
      for (const place of seats) {
        const label = document.createElement('label')
        label.className = 'manage-place'
        const name = document.createElement('strong')
        name.textContent = 'Место ' + place.number
        const checkbox = document.createElement('input')
        checkbox.type = 'checkbox'
        checkbox.name = 'seat'
        checkbox.value = place.id
        label.append(checkbox, name)
        fieldset.append(label)
      }
      return fieldset
    })
    get('manage-places').replaceChildren(...groups)
  }
  updateSelection()
  show(form, 'Выберите места для отмены', focus)
}

function showConfirmation(focus = false) {
  status.hidden = true
  error.hidden = true
  fillSummary(get('manage-selected'), selection)
  confirmationCount.textContent = 'Выбрано ' + countLabel(selection.length)
  keep.textContent = current.places.length === 1 ? 'Оставить приглашение' : 'Изменить выбор'
  show(confirmation, 'Подтвердите отмену', focus)
}

function showCancellationStep(focus = false) {
  if (current.places.length === 1) {
    selection = current.places
    showConfirmation(focus)
  } else {
    showSelection(focus)
  }
}

function showResult(focus = false) {
  const { cancelled, places } = current
  const partial = places.length > 0
  const title = cancelled.length === 0 ? 'Действующих приглашений нет'
    : cancelled.length === 1 ? 'Приглашение отменено' : 'Приглашения отменены'
  get('manage-result-message').dataset.systemKind = cancelled.length ? 'success' : 'info'
  get('manage-result-icon').textContent = cancelled.length ? '✓' : 'i'
  get('manage-freed-note').textContent = cancelled.length ? 'Освобождённые места' : 'На схеме зала можно выбрать другие места.'
  fillSummary(get('manage-freed'), cancelled)
  fillSummary(get('manage-remaining'), places)
  get('manage-remaining-panel').hidden = !partial
  more.hidden = !partial
  show(result, title, focus)
}

form.addEventListener('change', updateSelection)
form.addEventListener('submit', event => {
  event.preventDefault()
  if (!selection.length) return
  showConfirmation(true)
})
keep.addEventListener('click', () => {
  if (current.places.length === 1) location.assign(back.href)
  else showSelection(true, true)
})
more.addEventListener('click', () => showCancellationStep(true))

accept.addEventListener('click', async () => {
  if (pending) return
  pending = accept.disabled = keep.disabled = true
  accept.textContent = 'Отменяем…'
  confirmation.setAttribute('aria-busy', 'true')
  error.hidden = true
  try {
    current = await request('DELETE', selection.map(place => place.id))
    if (!current.cancelled.length && current.places.length) {
      showCancellationStep(true)
      systemMessage(status, 'info', 'Эти приглашения уже отменены', 'Проверьте список оставшихся мест.')
    } else {
      showResult(true)
    }
  } catch (failure) {
    systemMessage(error, 'error', 'Не удалось подтвердить отмену', failure.message)
    if (failure.status === 404) recovery.hidden = false
  } finally {
    pending = accept.disabled = keep.disabled = false
    accept.textContent = 'Подтвердить отмену'
    confirmation.removeAttribute('aria-busy')
  }
})

async function load() {
  if (!token) {
    systemMessage(status, 'info', 'Нужна ссылка из письма', 'Откройте письмо с приглашениями или запросите его повторно.')
    recovery.hidden = false
    return
  }
  try {
    current = await request('POST')
    eventName.textContent = current.event.title
    eventName.hidden = false
    const concertStatus = get('manage-concert-status')
    if (concertStatus && current.event.timing) watchEventStatus(current.event.timing, state => {
      if (state !== 'planned') systemMessage(concertStatus, 'info', eventStatusLabels[state])
    })
    const hall = new URL('./hall.html', location.href)
    hall.searchParams.set('event', current.event.id)
    back.href = hall.href
    hall.hash = 'recover-ticket'
    recovery.href = hall.href
    status.hidden = true
    if (current.places.length) showCancellationStep()
    else showResult()
    history.replaceState(history.state, '', location.pathname + location.search)
  } catch (failure) {
    get('manage-retry').hidden = [400, 404, 410].includes(failure.status)
    systemMessageFromText(status, 'error', failure.status ? failure.message : 'Не удалось открыть приглашения. ' + systemCopy.retry)
    recovery.hidden = false
  }
}

get('manage-retry').addEventListener('click', () => location.reload())

systemMessage(status, 'info', 'Загружаем приглашения', 'Подождите немного.')
load()
