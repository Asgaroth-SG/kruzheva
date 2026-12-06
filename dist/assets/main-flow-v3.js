import { systemCopy, systemMessage } from "./system-messages.js?v=1";
import { homeEventId, publicEventContacts } from "./demo-events-flow-v3.js";
import { setEventPhone } from "./event-phone.js";
import { eventStatusLabels, formatConcertDate, getEventStatus, getEventTiming, watchEventStatus } from "./event-status.js";
import { eventTimeZone } from "./demo-events-flow-v3.js";
import{i as S,$ as o,m as N}from"./ui-CaFGTS1W.js";import{i as R,a as y,G as _,H as b,c as A,I as x,J as I,K as q,L as T,w as H}from"./demo-events-flow-v3.js";
const pendingPage = o("[data-event-pending]");
const loadingNotice = o("#event-page-loading");
function finishPageLoading() {
  pendingPage?.removeAttribute("data-event-pending");
  pendingPage?.classList.add("public-content-ready");
  document.querySelectorAll(".public-skeleton").forEach((node) => node.classList.add("is-resolved"));
}

async function initializePublicPage() {
  await R();
  const eventSnapshotReceivedAt = performance.now();
  const navTicketLink=document.querySelector("#nav-tickets-link");if(navTicketLink){const selectedEventId=new URLSearchParams(location.search).get("event")||homeEventId(A());const refreshNavTickets=()=>{let tickets=[];try{tickets=JSON.parse(localStorage.getItem("kruzheva-my-tickets-v1-"+selectedEventId)||"[]")}catch{}navTicketLink.hidden=!selectedEventId||!Array.isArray(tickets)||!tickets.some(ticket=>ticket&&typeof ticket.id==="string"&&typeof ticket.guest==="string"&&Array.isArray(ticket.places))};if(selectedEventId)navTicketLink.href="./hall.html?event="+encodeURIComponent(selectedEventId)+"#my-tickets";refreshNavTickets();addEventListener("kruzheva:tickets-changed",refreshNavTickets);addEventListener("storage",event=>{if(event.key==="kruzheva-my-tickets-v1-"+selectedEventId)refreshNavTickets()})}if(y()){document.querySelectorAll(".footer-note").forEach(n=>{for(const r of n.childNodes)r.nodeType===Node.TEXT_NODE&&(r.textContent=r.textContent.replace("Демо-сайт","Сайт"))});const t=document.querySelector("#guest-form .form-note");t&&(t.textContent="После оформления здесь можно будет открыть и скачать приглашения.")}document.querySelectorAll("[data-icon]").forEach(t=>{t.outerHTML=S(t.dataset.icon)});const h=o(".hero");addEventListener("resize",_);function w(){const t=o(".hero-copy"),e=document.createElement("h1");e.className="missing-event-title",e.textContent="Событие недоступно";const n=document.createElement("p");n.className="missing-event-copy",n.textContent="Вернитесь на главную, чтобы посмотреть доступные события.";const r=document.createElement("a");r.className="gold-button hero-cta",r.href="./index.html",r.textContent="На главную",t.replaceChildren(e,n,r),t.classList.add("system-state"),t.dataset.systemKind="info",o(".event-facts").hidden=!0,document.title="Событие недоступно — Кружева"}if(h){const t=new URLSearchParams(location.search),e=["lastName","firstName","middleName","phone","email","website","consent"];if(e.some(n=>t.has(n))){const n=new URL(location.href);for(const r of e)n.searchParams.delete(r);history.replaceState(history.state,"",n)}if(t.has("preview"))document.body.classList.add("design-preview"),addEventListener("message",n=>{if(n.origin===location.origin&&n.source===window.parent&&n.data?.type==="kruzheva-design-preview"){b(n.data.event);o(".hero-photo").dataset.photoReady=""}}),window.parent.postMessage({type:"kruzheva-page-preview-ready"},location.origin);else try{const n=A(),r=t.get("event")||homeEventId(n),a=r&&x(r);a?b(a):(t.has("event")||y())&&w()}catch{(t.has("event")||y())&&w()}!h.hasAttribute("data-custom")&&!t.has("preview")&&I(),t.has("preview")||(o(".hero-photo").dataset.photoReady="")}const v=o(".contact-hero-photo");if(v){try{const t=new URLSearchParams(location.search).get("event"),e=t?x(t):q();if(e){v.style.backgroundImage='url("'+T(e.theme).replaceAll('"',"%22")+'")',v.style.backgroundPosition=Number(e.theme.photoPosition??60)+"% center",o("#contact-title").textContent=e.venue.name,o("#contact-venue-subtitle").textContent="Концертный зал",o("#contact-date").textContent=H(e),o("#contact-address").textContent=e.venue.address||"Адрес уточняется",o("#contact-hall-link").href="./hall.html?event="+encodeURIComponent(e.id),o("#contact-seat-link").href="./hall.html?event="+encodeURIComponent(e.id);for(const a of document.querySelectorAll('.page-header a[href="./"]'))a.href="./index.html?event="+encodeURIComponent(e.id);const n=publicEventContacts(e);setEventPhone(o(".page-header .phone"),n.phone);o("#contact-phone-link").closest(".contact-method").hidden=!setEventPhone(o("#contact-phone-link"),n.phone);o("#contact-venue-vk-label").textContent="Группа площадки ВКонтакте",o("#contact-venue-vk-link").href=n.venueVk||"#",o("#contact-venue-vk-link").textContent=e.venue.name,o("#contact-venue-vk-link").closest(".contact-method").hidden=!n.venueVk,o("#contact-ensemble-vk-link").href=n.ensembleVk||"#",o("#contact-ensemble-vk-link").closest(".contact-method").hidden=!n.ensembleVk,document.title="Контакты — "+e.title}else(t||y())&&(o("#contact-title").textContent="Событие недоступно",o("#contact-date").textContent="—",o("#contact-address").textContent="—",o("#contact-seat-link").hidden=!0,o(".contact-methods").hidden=!0)}catch{}v.dataset.photoReady=""}const k=o(".ornament-layer");h?.addEventListener("pointermove",t=>{if(N.matches||t.pointerType==="touch")return;const e=h.getBoundingClientRect();k.style.setProperty("--px",((t.clientX-e.left)/e.width-.5)*34+"px"),k.style.setProperty("--py",((t.clientY-e.top)/e.height-.5)*30+"px")});h?.addEventListener("pointerleave",()=>{k.style.removeProperty("--px"),k.style.removeProperty("--py")});if(h){const e={"#hall":"./hall.html","#contacts":"./contacts.html"}[location.hash];e&&location.replace(e)}if (o("#seat-plan")) {
  const page = await import("./demo-hall-flow-v3.js?v=perf-snapshot");
  if (await page.prepareHall(eventSnapshotReceivedAt)) {
    const hall = o("#hall");
    const event = page.currentEvent;
    if (event) {
      const timing = page.hallEventTiming(event);
      if (getEventStatus(timing, timing.evaluatedAt) === "finished") {
        page.applyHallStatus(event, "finished");
        hall.hidden = false;
        finishPageLoading();
      }
    }
    await import("./booking-flow-v3.js?v=perf-snapshot");
    hall.hidden = false;
  }
}
const bookingStatus = o("#hero-booking-status");
const finishedNotice = o("#hero-finished");
const contactSeatLink = o("#contact-seat-link");
const contactStatus = o("#contact-event-status");
const params = new URLSearchParams(location.search);
let stopWatchingEvent;
function showEventStatus(event) {
  stopWatchingEvent?.();
  if (!event) return;
  stopWatchingEvent = watchEventStatus(event.timing ?? getEventTiming(event, eventTimeZone), status => {
    const closed = status !== "planned";
    const finished = status === "finished";
    const hallLink = "./hall.html?event=" + encodeURIComponent(event.id);
    const facts = o(".event-facts");
    if (facts) facts.hidden = finished || event.theme?.facts === false;
    if (bookingStatus) {
      h.toggleAttribute("data-booking-closed", closed);
      bookingStatus.hidden = status !== "booking-closed";
      if (finishedNotice) {
        finishedNotice.hidden = !finished;
        o("#hero-finished-date").textContent = formatConcertDate(event.date);
      }
      if (closed) {
        const link = h.querySelector(".hero-cta");
        link.href = hallLink + "#my-tickets";
        link.textContent = "Мои приглашения";
      }
    }
    if (contactSeatLink && closed) {
      contactSeatLink.href = finished ? hallLink + "#my-tickets" : hallLink;
      contactSeatLink.textContent = finished ? "Мои приглашения" : "Посмотреть схему зала";
      if (contactStatus) {
        o("#contact-event-status-title").textContent = eventStatusLabels[status];
        o("#contact-event-status-description").hidden = !finished;
        contactStatus.hidden = false;
      }
      if (finished) o("#contact-date-label").textContent = "Дата проведения";
    }
  });
}
if (bookingStatus || contactSeatLink) {
  if (params.has("preview")) {
    addEventListener("message", ({ origin, source, data }) => {
      if (origin === location.origin && source === window.parent && data?.type === "kruzheva-design-preview") {
        showEventStatus(data.event);
        finishPageLoading();
      }
    });
  } else {
    const eventId = params.get("event") || homeEventId(A());
    showEventStatus(eventId && x(eventId));
  }
}
const P=new IntersectionObserver(t=>{for(const e of t)e.isIntersecting&&(e.target.classList.add("seen"),P.unobserve(e.target))},{threshold:.09});document.body.classList.add("reveal-ready");document.querySelectorAll(".reveal").forEach(t=>P.observe(t));
  if (!(bookingStatus && params.has("preview"))) finishPageLoading();
}

try {
  await initializePublicPage();
} catch {
  console.error("Не удалось загрузить публичную страницу");
  if (loadingNotice) {
    pendingPage?.setAttribute("data-event-pending", "");
    document.querySelectorAll(".public-skeleton").forEach((node) => { if (node !== loadingNotice) node.hidden = true; });
    loadingNotice.classList.add("public-load-error");
    loadingNotice.classList.remove("is-resolved");
    loadingNotice.replaceChildren();
    const errorNotice = document.createElement("p");
    loadingNotice.append(errorNotice);
    loadingNotice.setAttribute("role", "alert");
    systemMessage(errorNotice, "error",
      o("#seat-plan") ? "Не удалось загрузить схему зала" : "Не удалось загрузить сведения о концерте",
      systemCopy.reload);
  }
}
