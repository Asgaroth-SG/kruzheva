(() => {
 const cart = document.getElementById('cart'), toggle = document.getElementById('mobile-cart-toggle');
 if (!cart || !toggle) return;
 const mobile = matchMedia('(max-width: 760px)');
 const measure = () => {
  const active = mobile.matches && cart.classList.contains('mobile-cart');
  document.body.style.setProperty('--mobile-cart-height', active ? cart.getBoundingClientRect().height + 'px' : '0px');
  if (!active && cart.classList.contains('cart-expanded')) { cart.classList.remove('cart-expanded'); toggle.setAttribute('aria-expanded','false'); toggle.setAttribute('aria-label','Показать выбранные места'); toggle.textContent='⌃'; }
 };
 const map = document.getElementById('map-scroll');
 let lastSeat = null;
 let frame = 0;
 function revealSeat() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
   if (!mobile.matches || !cart.classList.contains('mobile-cart') || !lastSeat?.isConnected || !lastSeat.getClientRects().length) return;
   const viewportBottom = (window.visualViewport?.offsetTop ?? 0) + (window.visualViewport?.height ?? innerHeight);
   const limit = Math.min(viewportBottom, cart.getBoundingClientRect().top) - 16;
   const row = lastSeat.closest('.seat-row') || lastSeat;
   const bounds = map.getBoundingClientRect();
   let rect = row.getBoundingClientRect();
   if (rect.bottom > bounds.bottom - 8) map.scrollTop += rect.bottom - bounds.bottom + 8;
   else if (rect.top < bounds.top + 8) map.scrollTop -= bounds.top + 8 - rect.top;
   rect = row.getBoundingClientRect();
   const delta = Math.ceil(rect.bottom - limit);
   if (delta > 0) window.scrollBy({top:delta,behavior:'instant'});
  });
 }
 map?.addEventListener('click', event => {
  const seat = event.target.closest('button.seat');
  if (!mobile.matches || !seat || seat.disabled) return;
  lastSeat = seat;
  revealSeat();
 });
 toggle.addEventListener('click', () => {
  const expanded = cart.classList.toggle('cart-expanded');
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.setAttribute('aria-label', expanded ? 'Свернуть выбранные места' : 'Показать выбранные места');
  toggle.textContent = expanded ? '⌄' : '⌃';
  measure();
  if (expanded) revealSeat();
 });
 if (typeof ResizeObserver !== 'undefined') new ResizeObserver(measure).observe(cart);
 new MutationObserver(measure).observe(cart,{attributes:true,attributeFilter:['class']});
 window.addEventListener('resize',measure);
 measure();
})();
