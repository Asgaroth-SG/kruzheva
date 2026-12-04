const link = document.querySelector("#nav-tickets-link");
const prefix = "kruzheva-my-tickets-v1-";

function savedEventIds() {
  const ids = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const tickets = JSON.parse(localStorage.getItem(key) || "[]");
      if (Array.isArray(tickets) && tickets.some(ticket =>
        ticket && typeof ticket.id === "string" &&
        typeof ticket.guest === "string" && Array.isArray(ticket.places)
      )) ids.push(key.slice(prefix.length));
    }
  } catch {}
  return ids;
}

function refresh() {
  if (!link) return;
  const ids = savedEventIds();
  let eventId = ids[0];
  try {
    const previous = new URL(document.referrer);
    const referredEvent = previous.origin === location.origin
      ? previous.searchParams.get("event") : null;
    if (referredEvent && ids.includes(referredEvent)) eventId = referredEvent;
  } catch {}
  link.hidden = !eventId;
  if (eventId) link.href = `./hall.html?event=${encodeURIComponent(eventId)}#my-tickets`;
}

refresh();
addEventListener("storage", event => {
  if (event.key?.startsWith(prefix)) refresh();
});
