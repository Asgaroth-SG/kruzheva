import { systemCopy, systemMessage } from './system-messages.js?v=1';

export function setupInvitationEmail(eventId) {
  const section = document.getElementById('ticket-email-verification');
  const dialog = section.closest('dialog');
  const formView = document.getElementById('booking-form-view');
  const ticketView = document.getElementById('ticket-view');
  const seatView = document.getElementById('ticket-seat-view');
  const seatHeading = document.getElementById('ticket-heading');
  const heading = document.getElementById('ticket-email-heading');
  const kickerText = document.getElementById('ticket-email-kicker-text');
  const icon = document.getElementById('ticket-email-icon');
  const launcher = document.getElementById('ticket-open-email');
  const addressForm = document.getElementById('ticket-email-address-form');
  const codeForm = document.getElementById('ticket-email-code-form');
  const email = addressForm.elements.email;
  const code = codeForm.elements.code;
  const send = addressForm.querySelector('button');
  const confirm = codeForm.querySelector('button');
  const edit = document.getElementById('ticket-edit-email');
  const resend = document.getElementById('ticket-resend-code');
  const resendArea = document.getElementById('ticket-email-resend');
  const countdownValue = document.getElementById('ticket-email-countdown-value');
  const recipient = document.getElementById('ticket-code-recipient');
  const recipientLine = recipient.closest('p');
  const checkoutSummary = document.getElementById('ticket-checkout-summary');
  const checkoutPlaces = document.getElementById('ticket-checkout-places');
  const checkoutTime = document.getElementById('ticket-checkout-time');
  const status = document.getElementById('ticket-email-verification-status');
  const pending = new Map();
  let bookingId;
  let single = false;
  let active;
  let revision = 0;
  let busy = false;
  let sendingButton;
  let timer;
  let continueCancellation;
  let checkout;
  let recovery;
  let holdDeadline;
  let checkingStatus = false;

  const key = id => 'kruzheva-invitation-email:' + eventId + ':' + id;
  function get(id) {
    if (pending.has(id)) return pending.get(id);
    try { return JSON.parse(localStorage.getItem(key(id))); } catch { return null; }
  }
  function save(id, data) {
    pending.set(id, data);
    try {
      if (data) localStorage.setItem(key(id), JSON.stringify(data));
      else localStorage.removeItem(key(id));
    } catch {}
  }

  function showSeats() {
    revision += 1;
    clearInterval(timer);
    active = null;
    continueCancellation = null;
    checkout = null;
    recovery = null;
    edit.hidden = false;
    checkoutSummary.hidden = true;
    seatView.hidden = false;
    section.hidden = true;
    dialog.removeAttribute('data-email-view');
    dialog.setAttribute('aria-labelledby', seatHeading.id);
    launcher.hidden = !get(bookingId);
  }

  function prepare(id, count, enabled) {
    bookingId = enabled && id ? id : null;
    single = count === 1;
    showSeats();
    return !launcher.hidden;
  }

  function setHeading(title, caption, symbol) {
    heading.textContent = title;
    kickerText.textContent = caption;
    icon.setAttribute('href', './assets/invitation-flow-icons.svg?v=2#' + symbol);
  }

  function showAddress() {
    const title = continueCancellation ? 'Подтвердите почту для отмены'
      : single ? 'Получить приглашение на почту' : 'Получить приглашения на почту';
    setHeading(title, continueCancellation ? cancellationLabel() : 'Электронная почта', 'mail');
    email.value = active.email;
    addressForm.hidden = false;
    codeForm.hidden = status.hidden = true;
    renderTimer();
  }

  function cancellationLabel() {
    return single ? 'Отмена приглашения' : 'Отмена приглашений';
  }

  function open(onCancellation = null) {
    const data = get(bookingId);
    if (!data) return;
    continueCancellation = onCancellation;
    revision += 1;
    active = { id: bookingId, ...data };
    seatView.hidden = true;
    section.hidden = false;
    dialog.setAttribute('data-email-view', '');
    dialog.setAttribute('aria-labelledby', heading.id);
    dialog.scrollTop = 0;
    status.hidden = true;
    setBusy(false);
    if (Date.now() - active.sentAt < 600000) showCode();
    else showAddress();
    clearInterval(timer);
    timer = setInterval(renderTimer, 200);
    heading.focus();
  }

  function remainingSeconds() {
    const deadline = active?.resendAfter ?? ((active?.sentAt ?? 0) + 60000);
    return Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  }

  function renderTimer() {
    const seconds = remainingSeconds();
    const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    const showCountdown = seconds > 0 && sendingButton !== resend;
    resendArea.toggleAttribute('data-counting', showCountdown);
    if (showCountdown && countdownValue.textContent !== time) countdownValue.textContent = time;

    send.disabled = resend.disabled = busy || seconds > 0;
    if (checkout) {
      const left = Math.max(0, Math.ceil((holdDeadline - Date.now()) / 1000));
      const label = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
      if (checkoutTime.textContent !== label) checkoutTime.textContent = label;
      confirm.disabled = busy || !active.codeSent || left === 0;
      resend.disabled ||= left === 0 || active.sending;
      if (!busy && !checkingStatus && (!left || active.sending)) updateCheckout('status');
    }
    const sendLabel = sendingButton === send ? 'Отправляем код…'
      : seconds > 0 ? 'Повторная отправка через ' + time.padStart(5, '0') : 'Отправить код';
    const resendLabel = sendingButton === resend ? 'Отправляем код…' : 'Отправить новый код';
    if (send.textContent !== sendLabel) send.textContent = sendLabel;
    if (resend.textContent !== resendLabel) resend.textContent = resendLabel;
  }

  function setBusy(value, button) {
    if (sendingButton) {
      sendingButton.removeAttribute('data-sending');
      sendingButton.removeAttribute('aria-busy');
    }
    busy = value;
    sendingButton = button;
    if (sendingButton) {
      sendingButton.setAttribute('data-sending', '');
      sendingButton.setAttribute('aria-busy', 'true');
    }
    for (const control of [confirm, edit, email, code]) control.disabled = busy;
    renderTimer();
  }

  function showCode() {
    setHeading('Введите код из письма', recovery ? 'ВОССТАНОВЛЕНИЕ ПРИГЛАШЕНИЙ'
      : continueCancellation ? cancellationLabel() : 'Подтверждение электронной почты', 'keypad');
    recipientLine.firstChild.textContent = checkout && !(active.codeMailAccepted ?? active.codeSent) ? 'Электронная почта: ' : 'Код отправлен на ';
    recipient.textContent = active.email;
    addressForm.hidden = true;
    codeForm.hidden = false;
    code.value = '';
    renderTimer();
  }

  function applyCheckoutState(data, started) {
    if (data.result !== 'pending') {
      checkout.finish(data);
      return;
    }
    active = { ...data, resendAfter: started + data.resendInMs };
    holdDeadline = started + data.remainingMs;
    recipientLine.firstChild.textContent = (data.codeMailAccepted ?? data.codeSent) ? 'Код отправлен на ' : 'Электронная почта: ';
    renderTimer();
  }

  async function updateCheckout(action, payload, button) {
    if (!checkout || busy || checkingStatus) return;
    const version = revision;
    const background = action === 'status';
    checkingStatus = true;
    if (!background) {
      setBusy(true, button);
      status.hidden = true;
    }
    try {
      const data = await checkout.request(action, payload);
      if (version !== revision || !dialog.open) return;
      applyCheckoutState(data, Date.now());
      if (version !== revision || !dialog.open) return;
      if (data.error) systemMessage(status, 'error',
        action === 'confirm' ? 'Не удалось подтвердить почту' : 'Не удалось отправить код', data.error);
      else if (action === 'resend' && data.codeSent) code.value = '';
    } catch (error) {
      if (version === revision && dialog.open) {
        systemMessage(status, 'error', 'Не удалось проверить оформление', error.message || systemCopy.retry);
      }
    } finally {
      checkingStatus = false;
      if (version === revision && dialog.open && !background) {
        setBusy(false);
        if (action === 'resend') code.focus();
      }
    }
  }

  function openCheckout(data, started, { request, finish, places }) {
    showSeats();
    checkout = { request, finish };
    seatView.hidden = true;
    section.hidden = false;
    edit.hidden = true;
    checkoutSummary.hidden = false;
    checkoutPlaces.textContent = places;
    dialog.setAttribute('data-email-view', '');
    dialog.setAttribute('aria-labelledby', heading.id);
    status.hidden = true;
    applyCheckoutState(data, started);
    showCode();
    setHeading('Введите код из письма', 'Оформление приглашений', 'keypad');
    setBusy(false);
    if (data.error) systemMessage(status, 'error', 'Не удалось отправить код', data.error);
    timer = setInterval(renderTimer, 1000);
    heading.focus();
  }

  function openRecovery({ requestId, email: address, retryAfter }, onVerified) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(requestId || '')) return;
    showSeats();
    formView.hidden = true;
    ticketView.hidden = false;
    recovery = { requestId, onVerified };
    active = { email: address, resendAfter: Date.now() + retryAfter * 1000, codeSent: true };
    seatView.hidden = true;
    section.hidden = false;
    checkoutSummary.hidden = true;
    edit.hidden = true;
    status.hidden = true;
    dialog.setAttribute('data-email-view', '');
    dialog.setAttribute('aria-labelledby', heading.id);
    showCode();
    setBusy(false);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    clearInterval(timer);
    timer = setInterval(renderTimer, 1000);
    heading.focus();
  }

  async function submitRecovery(action, button) {
    if (!recovery || busy) return;
    if (action === 'resend' && remainingSeconds()) return;
    const version = revision;
    const current = recovery;
    setBusy(true, button);
    status.hidden = true;
    try {
      const response = await fetch('/api/tickets/recovery', {
        method: action === 'confirm' ? 'PATCH' : 'POST',
        signal: AbortSignal.timeout(45000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: current.requestId, ...(action === 'confirm' ? { code: code.value } : {}) }),
      });
      const result = await response.json().catch(() => null);
      if (version !== revision || !dialog.open) return;
      if (response.status === 429 && Number.isFinite(result?.retryAfter)) active.resendAfter = Date.now() + result.retryAfter * 1000;
      if (!response.ok || !result?.ok || (action === 'confirm' && !Array.isArray(result.bookings)))
        throw new Error(result?.error || systemCopy.retry);
      if (action === 'confirm') {
        recovery = null;
        active = null;
        clearInterval(timer);
        await current.onVerified(result.bookings);
      } else {
        active.resendAfter = Date.now() + result.retryAfter * 1000;
        code.value = '';
        code.focus();
      }
    } catch (error) {
      if (version === revision && dialog.open) systemMessage(status, 'error',
        action === 'confirm' ? 'Не удалось подтвердить почту' : 'Не удалось отправить код',
        error instanceof TypeError || error.name === 'TimeoutError' ? systemCopy.retry : error.message);
    } finally {
      if (version === revision) { setBusy(false); if (dialog.open && recovery) code.focus(); }
    }
  }

  async function submit(method, payload, onSuccess, button) {
    const request = active;
    if (!request || busy || (method === 'POST' && remainingSeconds())) return;
    const version = revision;
    setBusy(true, button);
    status.hidden = true;
    try {
      const response = await fetch('/api/bookings/email-verification', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: request.id, token: request.token, ...payload }),
      });
      const result = await response.json().catch(() => null);
      if (method === 'POST' && response.status === 429 && Number.isFinite(result?.retryAfter)) {
        const updated = { ...request, resendAfter: Date.now() + result.retryAfter * 1000 };
        const resume = result.codeEmail === payload.email.trim().toLowerCase() && result.codeExpiresIn > 0;
        if (resume) {
          updated.email = result.codeEmail;
          updated.sentAt = Date.now() - (600 - result.codeExpiresIn) * 1000;
        }
        save(request.id, updated);
        if (revision === version) {
          active = updated;
          if (resume && codeForm.hidden) showCode();
        }
      }
      if (!response.ok || !result?.ok) throw new Error(result?.error || systemCopy.retry);
      if (method === 'PATCH' || result.verified) {
        save(request.id, null);
      } else {
        const sentAt = Date.now();
        const updated = { token: request.token, email: payload.email, sentAt, resendAfter: sentAt + (result.retryAfter ?? 60) * 1000 };
        save(request.id, updated);
        if (revision === version) active = { id: request.id, ...updated };
      }
      if (revision === version) {
        if (continueCancellation && (method === 'PATCH' || result.verified)) {
          if (dialog.open) continueCancellation(result.cancellationToken, payload.email ?? request.email);
        } else if (result.verified) showConfirmed(result);
        else onSuccess(result);
      }
    } catch (error) {
      if (revision === version) systemMessage(status, 'error',
        method === 'POST' ? 'Не удалось отправить код' : 'Не удалось подтвердить почту',
        error instanceof TypeError ? systemCopy.retry : error.message);
    } finally {
      if (revision === version) {
        setBusy(false);
        if (!codeForm.hidden) code.focus();
      }
    }
  }

  function showConfirmed(result) {
    active = null;
    clearInterval(timer);
    addressForm.hidden = codeForm.hidden = true;
    if (result.emailSent) {
      setHeading(single ? 'Приглашение отправлено на почту' : 'Приглашения отправлены на почту',
        'Подтверждение электронной почты', 'check');
      systemMessage(status, 'success', 'Почта подтверждена', 'Если письма нет во «Входящих», проверьте папку «Спам».');
    } else {
      setHeading('Почта подтверждена', 'Электронная почта', 'mail');
      systemMessage(status, result.pending ? 'info' : 'warning', result.pending ? 'Письмо ещё отправляется' : 'Письмо не отправилось',
        result.pending ? 'Приглашения по-прежнему доступны на сайте.'
          : 'Приглашения можно скачать или запросить по подтверждённому адресу.');
    }
    status.focus();
  }

  launcher.addEventListener('click', () => open());
  dialog.addEventListener('close', () => { if (!dialog.open) clearInterval(timer); });
  edit.addEventListener('click', () => {
    showAddress();
    email.focus();
  });
  addressForm.addEventListener('submit', event => {
    event.preventDefault();
    submit('POST', { email: email.value.trim() }, showCode, send);
  });
  resend.addEventListener('click', () => {
    if (!active) return;
    if (recovery) return submitRecovery('resend', resend);
    if (checkout) return updateCheckout('resend', {}, resend);
    submit('POST', { email: active.email }, showCode, resend);
  });
  codeForm.addEventListener('submit', event => {
    event.preventDefault();
    if (recovery) return submitRecovery('confirm', confirm);
    const payload = { code: code.value };
    if (checkout) return updateCheckout('confirm', payload);
    if (continueCancellation) payload.intent = 'cancel-invitations';
    submit('PATCH', payload, showConfirmed);
  });

  return { get, save, prepare, open, openCheckout, openRecovery, checkoutBusy: () => Boolean(checkout && busy), reset: showSeats };
}
