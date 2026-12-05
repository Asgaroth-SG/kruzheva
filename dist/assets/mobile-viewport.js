const viewport = window.visualViewport;
function syncViewport() {
  const root = document.documentElement;
  const height = viewport?.height ?? innerHeight;
  const keyboard = Boolean(document.activeElement?.matches('input:not([type=checkbox]),textarea') && height < root.clientHeight - 100);
  root.classList.toggle('support-keyboard-open', keyboard);
  root.style.setProperty('--visible-height', (viewport?.height ?? window.innerHeight) + 'px');
  root.style.setProperty('--visible-top', (viewport?.offsetTop ?? 0) + 'px');
  root.style.setProperty('--visible-bottom', Math.max(0, window.innerHeight - (viewport?.offsetTop ?? 0) - (viewport?.height ?? innerHeight)) + 'px');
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
    const rect = (field.closest('label') || field).getBoundingClientRect();
    const bottom = Math.min(bounds.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight));
    if (rect.bottom > bottom - 12) scroller.scrollTop += rect.bottom - bottom + 12;
    else if (rect.top < bounds.top + 12) scroller.scrollTop -= bounds.top + 12 - rect.top;
  });
}
document.addEventListener('focusin', () => { syncViewport(); keepFocusedVisible(); });
document.addEventListener('focusout', () => requestAnimationFrame(syncViewport));
viewport?.addEventListener('scroll', keepFocusedVisible);
viewport?.addEventListener('resize', keepFocusedVisible);

const cart = document.querySelector('#cart');
let clearanceFrame;
function syncHelpClearance() {
  cancelAnimationFrame(clearanceFrame);
  clearanceFrame = requestAnimationFrame(() => {
    if (!cart) return;
    const rect = cart.getBoundingClientRect();
    const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight);
    const overlaps = rect.top < bottom - 12 && rect.bottom > bottom - 76;
    document.body.classList.toggle('help-cart-obscures', overlaps);
  });
}
window.addEventListener('scroll', syncHelpClearance, {passive:true});
window.addEventListener('resize', syncHelpClearance);
viewport?.addEventListener('resize', syncHelpClearance);
if (cart && typeof ResizeObserver !== 'undefined') new ResizeObserver(syncHelpClearance).observe(cart);
syncHelpClearance();
