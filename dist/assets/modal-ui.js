export function setActionPending(button, pending) {
  button.disabled = pending;
  button.toggleAttribute('data-pending', pending);
  if (pending) button.setAttribute('aria-busy', 'true');
  else button.removeAttribute('aria-busy');
}

export function showFieldErrors(form, messages) {
  const errors = new Map();
  form.addEventListener('invalid', event => {
    const field = event.target;
    if (!Object.hasOwn(messages, field.name)) return;
    if (!errors.has(field)) {
      const error = document.createElement('span');
      error.className = 'modal-field-error';
      error.id = (field.id || form.id + '-' + field.name) + '-error';
      error.setAttribute('role', 'alert');
      (field.closest('label') || field).after(error);
      errors.set(field, error);
    }
    const error = errors.get(field);
    const ids = new Set((field.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    ids.add(error.id);
    field.setAttribute('aria-describedby', [...ids].join(' '));
    field.setAttribute('aria-invalid', 'true');
    error.hidden = false;
    error.textContent = field.validity.customError ? field.validationMessage : messages[field.name];
  }, true);

  function clear(field, error) {
    const ids = (field.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== error.id);
    if (ids.length) field.setAttribute('aria-describedby', ids.join(' '));
    else field.removeAttribute('aria-describedby');
    field.removeAttribute('aria-invalid');
    error.hidden = true;
    error.textContent = '';
  }
  form.addEventListener('input', ({ target }) => {
    if (errors.has(target)) clear(target, errors.get(target));
  });
  form.addEventListener('reset', () => {
    for (const [field, error] of errors) clear(field, error);
  });
}
const viewport = window.visualViewport;
if (viewport) {
  const updateViewport = () => {
    const style = document.documentElement.style;
    if (viewport.scale > 1.05) {
      for (const property of ['--modal-viewport-height', '--modal-visible-top', '--modal-visible-bottom']) {
        style.removeProperty(property);
      }
    } else {
      const bottom = document.documentElement.clientHeight - (viewport.height + viewport.offsetTop);
      style.setProperty('--modal-viewport-height', viewport.height + 'px');
      style.setProperty('--modal-visible-top', Math.max(0, viewport.offsetTop) + 'px');
      style.setProperty('--modal-visible-bottom', Math.max(0, bottom) + 'px');
    }
  };
  viewport.addEventListener('resize', updateViewport);
  viewport.addEventListener('scroll', updateViewport);
  updateViewport();
}

