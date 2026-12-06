import { seatLabel } from './seat-label.js'

export function invitationSeatLabel(place) {
  return seatLabel(place).replace(' · ряд ', ' · Ряд ').replace(' · место ', ' · Место ')
}

export function seatInvitations(booking) {
  if (booking.bookingId) return [booking]
  return booking.places.map((place, index) => {
    const savedOrdinal = booking.seatOrdinals?.[place.id]
    const ordinal = Number.isSafeInteger(savedOrdinal) && savedOrdinal > 0 ? savedOrdinal : index + 1
    return {
      id: booking.id + '-' + ordinal,
      bookingId: booking.id,
      guest: booking.guest,
      places: [place],
    }
  })
}

export function invitationQrPayload(ticket, eventId) {
  return ticket.bookingId
    ? JSON.stringify(['KRUZHEVA', ticket.id, eventId, ticket.places[0].id])
    : 'KRUZHEVA DEMO ' + ticket.id + ' ' + eventId + ' ' + ticket.places.map(place => place.id).join(',')
}
