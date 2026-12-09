const marks = { success: '✓', info: 'i', warning: '!', error: '×' };

export const systemCopy = Object.freeze({
  checkMail: 'Проверьте электронную почту',
  recovery: 'Если на указанный адрес оформлены приглашения, мы отправим письмо для их восстановления',
  cancellation: 'Если вы указали тот же адрес, что и при оформлении, мы отправим ссылку для отмены приглашений.',
  spam: 'Если письмо не появилось во «Входящих», проверьте папку «Спам»',
  retry: 'Проверьте подключение к интернету и попробуйте ещё раз.',
  reload: 'Обновите страницу. Если проблема повторится, попробуйте позже.',
});

export function systemMessage(target, kind, title, description = '', hint = '') {
  target.replaceChildren();
  if (!title) return;
  const doc = target.ownerDocument;
  const part = (tag, cls, text) => {
    const element = doc.createElement(tag);
    element.className = cls;
    element.textContent = text;
    return element;
  };
  const mark = part('span', 'system-message-icon', marks[kind]);
  mark.setAttribute('aria-hidden', 'true');
  const content = part(target.tagName === 'DIV' ? 'div' : 'span', 'system-message-content', '');
  const heading = part('strong', 'system-message-title', title.trim().replace(/[.!…]+$/u, ''));
  if (target.classList.contains('system-message-centered')) {
    const header = part('span', 'system-message-header', '');
    header.append(mark, heading);
    content.append(header);
  } else {
    target.append(mark);
    content.append(heading);
  }
  if (description) content.append(part('span', 'system-message-description', description));
  if (hint) content.append(part('span', 'system-message-hint', hint));
  target.classList.add('system-message');
  target.dataset.systemKind = kind;
  target.hidden = false;
  target.append(content);
}

// Keep detailed explanations from existing validation and server responses.
export function systemMessageFromText(target, kind, text, fallback = '') {
  if (!text) return systemMessage(target, kind, '');
  const match = /^(.*?)[.:]\s+(.+)$/su.exec(text);
  if (match) return systemMessage(target, kind, match[1], match[2]);
  return systemMessage(target, kind, text, fallback);
}

export function showFormValidation(form, target, descriptions) {
  let first = true;
  let validationNotice = false;
  form.addEventListener('invalid', event => {
    if (!first) return;
    first = false;
    queueMicrotask(() => { first = true; });
    const field = event.target;
    const description = field.validity.customError ? field.validationMessage : descriptions[field.name];
    systemMessage(target, 'warning', 'Проверьте данные в форме', description || 'Проверьте отмеченное поле.');
    validationNotice = true;
  }, true);
  form.addEventListener('input', () => {
    if (validationNotice && target.dataset.systemKind === 'warning') target.replaceChildren();
    validationNotice = false;
  });
}
