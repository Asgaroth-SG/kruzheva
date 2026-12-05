const viewport = window.visualViewport;
function syncViewport() {
  const root = document.documentElement;
  root.style.setProperty('--visible-height', (viewport?.height ?? window.innerHeight) + 'px');
  root.style.setProperty('--visible-top', (viewport?.offsetTop ?? 0) + 'px');
}
viewport?.addEventListener('resize', syncViewport);
viewport?.addEventListener('scroll', syncViewport);
window.addEventListener('resize', syncViewport);
syncViewport();

let focusFrame;
function keepFocusedVisible() {
  cancelAnimationFrame(focusFrame);
  focusFrame = requestAnimationFrame(() => {
    if (!matchMedia('(max-width:760px)').matches) return;
    const field = document.activeElement;
    if (!field?.matches('input:not([type=checkbox]),textarea')) return;
    const scroller = field.closest('.support-chat-body,.mobile-dialog-content,dialog[open]');
    if (!scroller) return;
    const bounds = scroller.getBoundingClientRect();
    const rect = field.getBoundingClientRect();
    const bottom = Math.min(bounds.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight));
    if (rect.bottom > bottom - 12) scroller.scrollTop += rect.bottom - bottom + 12;
    else if (rect.top < bounds.top + 12) scroller.scrollTop -= bounds.top + 12 - rect.top;
  });
}
document.addEventListener('focusin', keepFocusedVisible);
viewport?.addEventListener('resize', keepFocusedVisible);
