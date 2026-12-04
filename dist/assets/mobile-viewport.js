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
