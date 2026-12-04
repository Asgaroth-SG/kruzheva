export function seatLocation({ section, row }) {
  const name = section.replace(/\s*·\s*ряды\s+\d+\s*[-–—]\s*\d+\s*$/iu, '')
  return `${name} · ряд ${row}`
}

export function seatLabel(place) {
  return `${seatLocation(place)} · место ${place.number}`
}
