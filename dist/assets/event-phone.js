export function setEventPhone(link, value) {
  const number = typeof value === "string" ? value.trim() : ""
  const dial = number.replace(/[^+\d]/g, "")
  const available = /\d/.test(dial)
  const label = link.querySelector("span") || link
  label.textContent = available ? number : ""
  link.hidden = !available
  if (available) {
    link.href = "tel:" + dial
    link.setAttribute("aria-label", "Позвонить: " + number)
  } else {
    link.removeAttribute("href")
    link.removeAttribute("aria-label")
  }
  return available
}
