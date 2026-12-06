import { systemCopy, systemMessage, systemMessageFromText } from "./system-messages.js?v=1";
import { M as claimInvitation } from "./demo-events-flow-v3.js";
import { eventStatusLabels, watchEventStatus } from "./event-status.js";
import { readLocalInvitation } from "./invitation-navigation.js?v=manage-booking";
import {
  downloadInvitation, drawInvitationQr, invitationEventLine, invitationPalette, invitationTitleFont, loadInvitationPhoto, seatLocation,
} from "./invitation-design.js?v=entry-copy";

const get = id => document.getElementById(id);
const lastTicketKey = "kruzheva-last-emailed-ticket-v1";
let current;
let renderVersion = 0;
let stopWatchingConcert;
const preview = window.parent !== window && new URLSearchParams(location.search).has("preview");

function rememberInvitation(data) {
  try {
    localStorage.setItem(lastTicketKey, JSON.stringify(data));
    const key = "kruzheva-my-tickets-v1-" + data.event.id;
    const saved = JSON.parse(localStorage.getItem(key) || "[]");
    const { id, bookingId, guest, places } = data.ticket;
    const previous = Array.isArray(saved) ? saved.filter(ticket => ticket.id !== id) : [];
    localStorage.setItem(key, JSON.stringify([{ id, bookingId, guest, places }, ...previous].slice(0, 20)));
  } catch {
    // The invitation remains available even if browser storage is disabled.
  }
}

async function showInvitation(data) {
  const version = ++renderVersion;
  const { ticket, event } = data;
  const { background, accent, text, heading } = invitationPalette(event.theme);
  const card = get("invitation-ticket");
  const [titleFont, photo] = await Promise.all([invitationTitleFont(event), loadInvitationPhoto(event.theme)]);
  if (version !== renderVersion) return;
  for (const [name, value] of Object.entries({ background, accent, text, heading })) {
    card.style.setProperty("--invitation-" + name, value);
  }
  const details = card.querySelector(".concert-invitation-details");
  details.classList.toggle("has-invitation-photo", Boolean(photo));
  details.style.removeProperty("--invitation-heading");
  details.style.removeProperty("color");
  if (photo) {
    const palette = invitationPalette(event.theme, true);
    details.style.setProperty("--invitation-photo", `url("${photo.image.src}")`);
    details.style.setProperty("--invitation-photo-position", `${photo.position}%`);
    details.style.setProperty("--invitation-heading", palette.heading);
    details.style.color = palette.text;
  }
  card.style.setProperty("--invitation-title-family", titleFont.family);
  card.style.setProperty("--invitation-title-weight", String(titleFont.weight));
  card.style.setProperty("--invitation-title-style", titleFont.style || "normal");
  get("invitation-title").textContent = event.title || "Кружева";
  get("invitation-event").textContent = invitationEventLine(event);
  get("invitation-guest").textContent = ticket.guest;
  get("invitation-seats").replaceChildren(...ticket.places.map(place => {
    const item = document.createElement("li");
    const number = document.createElement("strong");
    const location = document.createElement("span");
    number.textContent = "Место " + place.number;
    location.textContent = seatLocation(place);
    item.append(number, location);
    return item;
  }));
  get("invitation-code").textContent = "№ " + ticket.id;
  drawInvitationQr(get("invitation-qr"), ticket, event);
  current = data;
  stopWatchingConcert?.();
  const concertStatus = get("invitation-concert-status");
  if (concertStatus) concertStatus.hidden = true;
  if (concertStatus && !preview && event.timing) {
    stopWatchingConcert = watchEventStatus(event.timing, status => {
      if (status !== "planned") systemMessage(concertStatus, "info", eventStatusLabels[status]);
    });
  }
  get("invitation-status").hidden = true;
  get("invitation-content").hidden = false;
  document.title = "Приглашение — " + (event.title || "Кружева");
  if (!preview && document.activeElement === document.body) {
    get("invitation-title").focus({ preventScroll: true });
  }
}

const verificationTimeout = () => AbortSignal.timeout(12000);
const requestError = (message, status) => Object.assign(new Error(message), { status });
const verificationError = "Не удалось проверить приглашение.";
const invalidInvitation = "Это приглашение больше недоступно. Проверьте раздел «Мои приглашения».";

async function validateSavedInvitation(data, signal) {
  let server = data.server;
  if (typeof server !== "boolean") {
    const mode = await fetch("./server-mode.json", { cache: "no-store", signal });
    const configuration = mode.ok ? await mode.json().catch(() => null) : null;
    if (typeof configuration?.server !== "boolean") throw requestError(verificationError, 503);
    server = configuration.server;
  }
  if (!server) return;
  const { ticket, event } = data;
  const response = await fetch("/api/public/seats?event=" + encodeURIComponent(event.id), {
    cache: "no-store", signal,
  });
  if (response.status === 404 || response.status === 410) throw requestError(invalidInvitation, response.status);
  if (!response.ok) throw requestError(verificationError, response.status);
  const { reservations, timing } = await response.json().catch(() => ({}));
  if (!Array.isArray(reservations)) throw requestError(verificationError, 503);
  const booking = reservations.find(item => item.id === (ticket.bookingId || ticket.id));
  if (!booking || !ticket.places.every(place => booking.places?.some(active => active.id === place.id))) {
    throw requestError(invalidInvitation, 404);
  }
  if (timing) event.timing = timing;
}

async function openInvitation() {
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  let checking = false;
  const signal = verificationTimeout();
  try {
    if (location.hash === "#local") {
      const data = readLocalInvitation();
      if (!data) throw new Error("Снова откройте приглашение со страницы выбора мест.");
      checking = true;
      await validateSavedInvitation(data, signal);
      await showInvitation(data);
      return;
    }
    if (token) {
      checking = true;
      const data = await claimInvitation(token, signal);
      data.server = true;
      await showInvitation(data);
      rememberInvitation(data);
      history.replaceState(history.state, "", location.pathname + location.search);
      return;
    }
    const saved = JSON.parse(localStorage.getItem(lastTicketKey) || "null");
    if (saved?.ticket?.id && saved?.event?.id) {
      checking = true;
      await validateSavedInvitation(saved, signal);
      await showInvitation(saved);
      return;
    }
    throw new Error("Откройте ссылку из письма или запросите приглашение ещё раз на странице выбора мест.");
  } catch (error) {
    get("invitation-status").hidden = true;
    const notice = get("invitation-error");
    const expired = [400, 404, 410].includes(error.status);
    get("invitation-retry").hidden = !checking || expired;
    if (error instanceof TypeError || ["AbortError", "TimeoutError"].includes(error.name) || error.status >= 500) {
      systemMessage(notice, "error", "Не удалось открыть приглашение", systemCopy.retry);
    } else {
      systemMessageFromText(notice, "error", error.message || "Не удалось открыть приглашение",
        "Откройте ссылку из письма или найдите приглашение на странице выбора мест.");
    }
  }
}

get("invitation-retry").addEventListener("click", () => location.reload());

get("invitation-save").addEventListener("click", async event => {
  const button = event.currentTarget;
  if (!current || button.disabled) return;
  const status = get("invitation-save-status");
  status.textContent = "";
  button.disabled = true;
  try {
    await downloadInvitation(current.ticket, current.event);
  } catch {
    systemMessage(status, "error", "Не удалось скачать приглашение", "Попробуйте ещё раз или откройте приглашение из письма.");
  } finally {
    button.disabled = false;
  }
});

if (preview) {
  document.body.classList.add("ticket-editor-preview");
  new ResizeObserver(() => {
    window.parent.postMessage({
      type: "kruzheva-ticket-preview-size",
      height: Math.ceil(get("invitation-ticket").getBoundingClientRect().height),
    }, location.origin);
  }).observe(get("invitation-ticket"));
  window.addEventListener("message", ({ origin, source, data }) => {
    if (origin !== location.origin || source !== window.parent || data?.type !== "kruzheva-ticket-preview") return;
    showInvitation(data).catch(() => {
      console.error("Ошибка предпросмотра приглашения");
      get("invitation-status").hidden = true;
      systemMessage(get("invitation-error"), "error", "Предпросмотр недоступен", "Обновите страницу и откройте предпросмотр снова.");
    });
  });
  window.parent.postMessage({ type: "kruzheva-ticket-preview-ready" }, location.origin);
} else {
  openInvitation();
}
