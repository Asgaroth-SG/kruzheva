const legend = document.querySelector('#hall-legend')
let active
let closeTimer

function close() {
  clearTimeout(closeTimer)
  if (active) active.tip.hidden = true
  active = undefined
}

function position() {
  if (!active) return
  const { button, tip } = active
  const bounds = button.getBoundingClientRect()
  const { clientWidth, clientHeight } = document.documentElement
  if (bounds.bottom <= 0 || bounds.top >= clientHeight) {
    close()
    return
  }
  const margin = 10
  const centered = bounds.left + (bounds.width - tip.offsetWidth) / 2
  const left = Math.max(margin, Math.min(centered, clientWidth - tip.offsetWidth - margin))
  const above = bounds.top - tip.offsetHeight - 6
  const top = above >= margin ? above : bounds.bottom + 6
  tip.style.left = `${left}px`
  tip.style.top = `${top}px`
}

function open(button, tip, pinned = false) {
  close()
  active = { button, tip, pinned }
  tip.hidden = false
  position()
}

function closeAfterHover(button) {
  if (active?.button !== button || active.pinned || button.matches(':focus-visible')) return
  clearTimeout(closeTimer)
  closeTimer = setTimeout(close, 180)
}

for (const button of legend.querySelectorAll('button[aria-describedby]')) {
  const tip = document.getElementById(button.getAttribute('aria-describedby'))
  button.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'mouse') return
    clearTimeout(closeTimer)
    if (active?.button !== button) open(button, tip)
  })
  button.addEventListener('pointerleave', () => closeAfterHover(button))
  button.addEventListener('focus', () => {
    if (button.matches(':focus-visible')) open(button, tip)
  })
  button.addEventListener('blur', () => {
    if (active?.button === button) close()
  })
  button.addEventListener('click', () => {
    if (active?.button === button && active.pinned) close()
    else open(button, tip, true)
  })
  tip.addEventListener('pointerenter', () => clearTimeout(closeTimer))
  tip.addEventListener('pointerleave', () => closeAfterHover(button))
}

document.addEventListener('pointerdown', event => {
  if (active && !active.button.contains(event.target) && !active.tip.contains(event.target)) close()
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') close()
})
window.addEventListener('scroll', position, { passive: true })
window.addEventListener('resize', position)
