async function requestHold(method, data, keepalive = false) {
  const response = await fetch('/api/holds', {
    method, keepalive,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(8000),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

export function setupSeatHold({ event, form, onExpire }) {
  let pendingSeats = []
  let hold = null
  let deadline = 0
  let canExtend = true
  let lastRenewal = 0
  let renewalTimer
  let ticker
  let renewing = false
  let submitting = false
  let openedWhenLeaving = false

  function clear(release = true) {
    const token = hold?.token
    hold = null
    clearInterval(ticker)
    clearTimeout(renewalTimer)
    if (release && token) requestHold('DELETE', { token }, true).catch(() => {})
  }

  function expire() {
    if (!hold || submitting) return
    clear()
    onExpire()
  }

  function checkExpiry() {
    if (!renewing && Date.now() >= deadline) expire()
  }

  async function renew() {
    if (!hold || renewing || submitting) return
    const currentHold = hold
    const started = Date.now()
    lastRenewal = started
    renewing = true
    try {
      const result = await requestHold('PATCH', { token: currentHold.token })
      if (hold !== currentHold) return
      if (result.result === 'held') {
        deadline = started + result.remainingMs
        canExtend = result.canExtend
      } else deadline = 0
    } catch {
      // The last confirmed deadline still applies if the connection drops.
    } finally {
      renewing = false
      checkExpiry()
    }
  }

  function activity() {
    if (!hold || submitting || !canExtend) return
    clearTimeout(renewalTimer)
    const wait = deadline - Date.now() <= 60_000 ? 0 : Math.max(0, lastRenewal + 5000 - Date.now())
    renewalTimer = setTimeout(renew, wait)
  }

  form.addEventListener('input', activity)
  form.addEventListener('change', activity)
  addEventListener('pagehide', () => {
    openedWhenLeaving = Boolean(hold) && !submitting
    if (openedWhenLeaving) clear()
  })
  addEventListener('pageshow', event => {
    if (event.persisted && openedWhenLeaving) onExpire()
    openedWhenLeaving = false
  })
  document.addEventListener('visibilitychange', checkExpiry)

  return {
    async acquire(seats) {
      pendingSeats = seats
      const started = Date.now()
      try {
        const layout = JSON.stringify([event.venue.id, event.venue.sections.map(section =>
          [section.key, section.name, section.rowLayout || [section.rows, section.width, section.aisle]])])
        const result = await requestHold('POST', { eventId: event.id, layout, seats })
        if (result.result === 'held') {
          hold = { token: result.token, seats }
          deadline = started + result.remainingMs
          canExtend = true
          lastRenewal = started
          ticker = setInterval(checkExpiry, 250)
        }
        return result
      } finally {
        pendingSeats = []
      }
    },
    owns(id) { return pendingSeats.includes(id) || Boolean(hold?.seats.includes(id)) },
    token() {
      checkExpiry()
      return hold?.token
    },
    setSubmitting(value) {
      submitting = value
      if (value) clearTimeout(renewalTimer)
      checkExpiry()
    },
    expire() { deadline = 0; expire() },
    clear,
  }
}
