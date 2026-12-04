import { seatLabel } from './seat-label.js'

export function invitationSeatLabel(place) {
  return seatLabel(place).replace(' · ряд ', ' · Ряд ').replace(' · место ', ' · Место ')
}

export function seatInvitations(booking) {
  if (booking.bookingId) return [booking]
  return booking.places.map((place, index) => ({
    id: booking.id + '-' + (index + 1),
    bookingId: booking.id,
    guest: booking.guest,
    places: [place],
  }))
}

export function invitationQrPayload(ticket, eventId) {
  return ticket.bookingId
    ? JSON.stringify(['KRUZHEVA', ticket.id, eventId, ticket.places[0].id])
    : 'KRUZHEVA DEMO ' + ticket.id + ' ' + eventId + ' ' + ticket.places.map(place => place.id).join(',')
}
