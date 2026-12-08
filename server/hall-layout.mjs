function rowsFor(section) {
  if (section.rowLayout?.length) return section.rowLayout
  const left = Math.ceil(section.width / 2)
  const groups = section.aisle && section.width > 1 ? [left, section.width - left] : [section.width]
  return Array.from({ length: section.rows }, (_, index) => ({ label: index + 1, groups }))
}

export function seatMap(venue, geometry) {
  const seats = new Map()
  for (const section of venue.sections) {
    for (const row of rowsFor(section)) {
      let number = 0
      for (const [group, width] of row.groups.entries()) {
        for (let offset = 1; offset <= width; offset++) {
          const seat = { id: `${section.key}-${row.label}-${++number}`, section: section.name, row: row.label, number }
          seats.set(seat.id, seat)
          geometry?.set(seat.id, { sectionKey: section.key, row: String(row.label), group, offset })
        }
      }
    }
  }
  return seats
}

export function publishedLayoutIsValid(venue) {
  if (!venue || typeof venue.id !== 'string' || !venue.id || !Array.isArray(venue.sections) || !venue.sections.length) return false
  const sectionKeys = new Set()
  const seatIds = new Set()
  for (const section of venue.sections) {
    if (!section || typeof section.key !== 'string' || !section.key || sectionKeys.has(section.key) ||
        typeof section.name !== 'string' || !section.name.trim()) return false
    sectionKeys.add(section.key)
    if (section.rowLayout !== undefined && section.rowLayout !== null && !Array.isArray(section.rowLayout)) return false
    if (!section.rowLayout?.length &&
        ![section.rows, section.width].every(size => Number.isInteger(size) && size >= 1 && size <= 1500)) return false
    const labels = new Set()
    for (const row of rowsFor(section)) {
      if (!row || !['number', 'string'].includes(typeof row.label) || !String(row.label).trim() ||
          !Array.isArray(row.groups) || !row.groups.length) return false
      const label = String(row.label)
      if (labels.has(label)) return false
      labels.add(label)
      let count = 0
      for (const width of row.groups) {
        if (!Number.isInteger(width) || width < 1 || width > 1500) return false
        count += width
      }
      if (count > 1500 - seatIds.size) return false
      for (let number = 1; number <= count; number++) {
        const id = `${section.key}-${label}-${number}`
        if (seatIds.has(id)) return false
        seatIds.add(id)
      }
    }
  }
  return true
}

export function sameSeat(place, seat) {
  return Boolean(place && seat && place.id === seat.id && place.section === seat.section &&
    String(place.row) === String(seat.row) && String(place.number) === String(seat.number))
}

// Insertions and removals are fine; moving a retained row or section past another changes its position.
function movedItems(before, after) {
  const order = new Map(after.map((key, index) => [key, index]))
  const retained = before.filter(key => order.has(key))
  const moved = new Set()
  let max = -1
  for (const key of retained) {
    const index = order.get(key)
    if (index < max) moved.add(key)
    max = Math.max(max, index)
  }
  let min = Infinity
  for (const key of retained.reverse()) {
    const index = order.get(key)
    if (index > min) moved.add(key)
    min = Math.min(min, index)
  }
  return moved
}

export function compareLayouts(before, after) {
  const previousGeometry = new Map()
  const nextGeometry = new Map()
  const previous = publishedLayoutIsValid(before) ? seatMap(before, previousGeometry) : new Map()
  const next = after ? seatMap(after, nextGeometry) : new Map()
  const sameVenue = Boolean(after && before && before.id === after.id &&
    (before.name || '') === (after.name || '') && (before.address || '') === (after.address || ''))
  const movedSections = sameVenue && previous.size
    ? movedItems(before.sections.map(section => section.key), after.sections.map(section => section.key)) : new Set()
  const movedRowsBySection = new Map()
  if (sameVenue && previous.size) {
    const afterSections = new Map(after.sections.map(section => [section.key, section]))
    for (const section of before.sections) {
      const current = afterSections.get(section.key)
      if (!current) continue
      movedRowsBySection.set(section.key, movedItems(
        rowsFor(section).map(row => String(row.label)),
        rowsFor(current).map(row => String(row.label)),
      ))
    }
  }
  return {
    previous,
    preserves(id) {
      const from = previousGeometry.get(id)
      const to = nextGeometry.get(id)
      return Boolean(sameVenue && from && to && sameSeat(previous.get(id), next.get(id)) &&
        from.sectionKey === to.sectionKey && from.group === to.group && from.offset === to.offset &&
        !movedSections.has(from.sectionKey) && !movedRowsBySection.get(from.sectionKey)?.has(from.row))
    },
  }
}
