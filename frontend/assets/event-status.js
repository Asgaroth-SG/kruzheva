export const DEFAULT_EVENT_TIME_ZONE = 'Europe/Ulyanovsk';

export const eventStatusLabels = Object.freeze({
  planned: 'Мероприятие запланировано',
  'booking-closed': 'Оформление приглашений завершено',
  finished: 'Концерт состоялся',
});

const offsetFormatters = new Map();
const dateFormatter = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeZone: 'UTC' });

function calendarDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? parsed : null;
}

function eventTimestamp(date, time, timeZone) {
  if (!calendarDate(date) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  if (!offsetFormatters.has(timeZone)) {
    offsetFormatters.set(timeZone, new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'longOffset' }));
  }
  const formatter = offsetFormatters.get(timeZone);
  const offsetAt = (timestamp) => {
    const name = formatter.formatToParts(timestamp).find(part => part.type === 'timeZoneName').value;
    const match = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(name);
    if (!match) return 0;
    const [, sign, hours, minutes, seconds = '0'] = match;
    return (sign === '-' ? -1 : 1) * (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000;
  };
  const localAsUtc = Date.parse(`${date}T${time}:00Z`);
  const firstOffset = offsetAt(localAsUtc);
  const offset = offsetAt(localAsUtc - firstOffset);
  const timestamp = localAsUtc - offset;
  return offsetAt(timestamp) === offset ? timestamp : null;
}

export function getEventTiming(event, timeZone = DEFAULT_EVENT_TIME_ZONE) {
  const startsAt = eventTimestamp(event?.date, event?.time, timeZone);
  const end = eventTimestamp(event?.endDate, event?.endTime, timeZone);
  return {
    startsAt,
    endsAt: startsAt !== null && end !== null && end > startsAt ? end : null,
    bookingClosed: event?.bookingClosed === true,
  };
}

export function eventEndError(event, timeZone) {
  if (!event.endDate && !event.endTime) return null;
  if (!event.endDate) return ['endDate', 'Укажите дату окончания концерта.'];
  if (!event.endTime) return ['endTime', 'Укажите время окончания концерта.'];
  if (!calendarDate(event.endDate)) return ['endDate', 'Укажите корректную дату окончания концерта.'];
  const timing = getEventTiming(event, timeZone);
  if (timing.startsAt === null) return ['date', 'Укажите корректную дату и время начала концерта.'];
  if (eventTimestamp(event.endDate, event.endTime, timeZone) === null) return ['endTime', 'Укажите корректное местное время окончания.'];
  if (timing.endsAt === null) return ['endTime', 'Окончание концерта должно быть позже начала.'];
  return null;
}

export function getEventStatus(timing, now = Date.now()) {
  if (Number.isFinite(timing.endsAt) && timing.endsAt <= now) return 'finished';
  if (getBookingDeadline(timing) <= now) return 'booking-closed';
  return 'planned';
}

export function getBookingDeadline(timing) {
  return timing.bookingClosed ? -Infinity : timing.startsAt ?? Infinity;
}

export function watchEventStatus(timing, onChange) {
  const start = performance.now();
  const evaluatedAt = timing.evaluatedAt ?? Date.now();
  let previous;
  let timer;
  function update() {
    const now = evaluatedAt + (performance.now() - start);
    const status = getEventStatus(timing, now);
    if (previous !== status) {
      previous = status;
      onChange(status);
    }
    const next = [timing.startsAt, timing.endsAt].filter(time => Number.isFinite(time) && time > now);
    if (next.length) timer = setTimeout(update, Math.min(Math.ceil(Math.min(...next) - now), 2_147_483_647));
  }
  update();
  return () => clearTimeout(timer);
}

export function formatConcertDate(date, time = '') {
  const parsed = calendarDate(date);
  if (!parsed) return '';
  const label = dateFormatter.format(parsed).replace(/\sг\.$/, ' года');
  return time ? `${label} в ${time}` : label;
}
