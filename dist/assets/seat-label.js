import { seatSectionName } from "./seat-section-name.js"

export function seatLocation({ section, row }) {
  return `${seatSectionName(section)} · ряд ${row}`
}

export function seatLabel(place) {
  return `${seatLocation(place)} · место ${place.number}`
}
