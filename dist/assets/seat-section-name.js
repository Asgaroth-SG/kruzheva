export function seatSectionName(section) {
  return typeof section === 'string'
    ? section.replace(/\s*·\s*ряды\s+\d+\s*[-–—]\s*\d+\s*$/iu, '')
    : section
}
