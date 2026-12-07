import { watchEventStatus } from './event-status.js';

export function watchBookingDeadline(event, onClose) {
  if (!Number.isFinite(event?.bookingClosesInMs)) return;
  watchEventStatus({ startsAt: Date.now() + event.bookingClosesInMs }, status => {
    if (status !== 'planned') onClose();
  });
}
