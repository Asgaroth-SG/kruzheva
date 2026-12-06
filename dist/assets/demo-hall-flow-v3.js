import { systemMessage } from "./system-messages.js?v=1";
import { homeEventId, publicEventContacts, timingReceipt } from "./demo-events-flow-v3.js";
import { setEventPhone } from "./event-phone.js";
import { eventTimeZone, t as mailEnabled } from "./demo-events-flow-v3.js";
import { eventStatusLabels, formatConcertDate, getEventTiming } from "./event-status.js";

let hallSnapshotReceivedAt;

export function hallEventTiming(event) {
  const timing = event.timing ?? getEventTiming(event, eventTimeZone);
  const received = timingReceipt(timing) ?? (event === l && event.timing ? hallSnapshotReceivedAt : undefined);
  if (Number.isFinite(received) && Number.isFinite(timing.evaluatedAt)) {
    return { ...timing, evaluatedAt: timing.evaluatedAt + Math.max(0, performance.now() - received) };
  }
  return timing;
}

export function applyHallStatus(event, status) {
  const closed = status !== "planned";
  const finished = status === "finished";
  const unavailable = C() && !mailEnabled();
  const notice = e("#booking-closed");
  const title = e("#booking-closed-title");
  const date = e("#booking-closed-date");
  e("#hall-heading").hidden = finished;
  e("#hall").setAttribute("aria-labelledby", finished ? title.id : "hall-title");
  e("#hall-title").textContent = closed || unavailable ? "Места в зале" : "Выберите места";
  e("#hall-title + p").hidden = closed || unavailable;
  e("#booking-unavailable").hidden = closed || !unavailable;
  if (unavailable) {
    e("#booking-unavailable-contact").href = e("#hall-contact-link").href;
    e("#checkout").setAttribute("aria-describedby", "booking-unavailable-title");
  }
  notice.hidden = !closed;
  notice.toggleAttribute("data-event-finished", finished);
  title.textContent = eventStatusLabels[finished ? "finished" : "booking-closed"];
  if (finished) {
    title.setAttribute("role", "heading");
    title.setAttribute("aria-level", "1");
  } else {
    title.removeAttribute("role");
    title.removeAttribute("aria-level");
  }
  date.hidden = !finished;
  date.textContent = finished ? formatConcertDate(event.date) : "";
  e("#booking-closed-description").textContent = finished
    ? "Оформление новых приглашений недоступно. Ранее полученные приглашения можно посмотреть в разделе «Мои приглашения»."
    : "Здесь можно посмотреть схему зала и открыть ранее полученные приглашения.";
  e(".booking-grid").hidden = finished;
  e("#cart").hidden = closed;
}
import{$ as e}from"./ui-CaFGTS1W.js";import{c as v,I as p,a as C,x as b,w as y}from"./demo-events-flow-v3.js";const k=new URLSearchParams(location.search),h=k.get("event"),m=k.get("venue");let l,n,venueError;async function S(snapshotReceivedAt){hallSnapshotReceivedAt=snapshotReceivedAt;try{if(m){if(C()){const response=await fetch("/api/admin/venue?venue="+encodeURIComponent(m),{credentials:"same-origin",cache:"no-store"});if(response.ok)n=(await response.json()).venue;else venueError=response.status===401?"Войдите в кабинет организатора и откройте схему ещё раз.":"Сохранённая площадка не найдена."}else n=v().venues.find(o=>o.id===m)}else if(h)l=p(h);else{const o=v();if(l=p(homeEventId(o)),l){const r=new URL(location.href);r.searchParams.set("event",l.id),history.replaceState(null,"",r)}}}catch{if(m)venueError="Не удалось загрузить схему. Обновите страницу."}if(!l&&!h&&!m&&!C())return !0;const c=e("#demo-event-summary");if(c.hidden=!1,n)return document.title="Схема зала — "+n.name,e("#demo-event-title").textContent=n.name,e("#demo-event-meta").textContent=[n.address,"Мест на схеме: "+b(n)].filter(Boolean).join(" · "),e("#demo-event-back").href="./admin.html?venue="+encodeURIComponent(n.id),e("#demo-event-back").textContent="В кабинет организатора",e("#hall-title").textContent="Предпросмотр схемы",e("#hall-title + p").textContent="Нажмите на кресло, чтобы посмотреть ряд и номер.",e(".booking-grid").classList.add("venue-preview"),e("#cart").hidden=!0,f(n),!0;
if(!l){
  e("#demo-event-title").hidden=true;
  const back=e("#demo-event-back");
  back.href=m?"./admin.html":"./index.html";
  back.textContent=m?"Открыть кабинет":"На главную";
  const title=m?"Схема зала недоступна":h?"Событие недоступно":"Нет доступных событий";
  const detail=venueError||(m?"Проверьте, сохранена ли площадка в кабинете.":"На главной странице появятся опубликованные события.");
  systemMessage(e("#demo-event-meta"),m?"warning":"info",title,detail);
  e("#hall").hidden=true;
  return false;
}
const t=l;e("#hall-contact-link").href="./contacts.html?event="+encodeURIComponent(t.id);for(const o of document.querySelectorAll('.page-header a[href="./"]'))o.href="./index.html?event="+encodeURIComponent(t.id);const d=publicEventContacts(t);setEventPhone(e(".page-header .phone"),d.phone),setEventPhone(e("#hall-phone"),d.phone),e("#hall-ensemble-vk").href=d.ensembleVk||"#",e("#hall-ensemble-vk").hidden=!d.ensembleVk,e("#hall-venue-vk").href=d.venueVk||"#",e("#hall-venue-vk").hidden=!d.venueVk;const u=y(t)+" · "+t.venue.name;document.title="Схема зала — "+t.title,e("#demo-event-title").textContent=t.title,e("#demo-event-meta").textContent=u,e("#demo-event-back").href="./index.html?event="+encodeURIComponent(t.id),f(t.venue);
  return true;
}function f(c){e(".map-header h3").textContent=c.name,e(".map-header p").textContent=c.address||"Концертный зал",e("#hall-footer-venue").textContent=c.name}export{l as currentEvent,S as prepareHall,n as venuePreview};
