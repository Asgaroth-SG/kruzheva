import { showFormValidation, systemCopy, systemMessage, systemMessageFromText } from "./system-messages.js?v=ux-copy-3";
import { openLocalInvitation } from "./invitation-navigation.js?v=manage-booking";
import { invitationSeatLabel, seatInvitations } from "./seat-invitation.js?v=stable-seat-number";
import { seatLabel, seatLocation } from "./seat-label.js";
import { setupInvitationEmail } from "./invitation-email.js?v=ux-copy-4";
import { watchEventStatus } from "./event-status.js";
import { I as findPublishedEvent, j as refreshServerSeats } from "./demo-events-flow-v3.js";

function formatGuestPhone(value) {
  const phone = value.trim();
  if (!/^\+?[\d\s().\-–—]*$/.test(phone)) return phone;
  const digits = phone.replace(/\D/g, "");
  let national;
  if (/^\+7/.test(phone) || (!phone.startsWith("+") && /^[78]/.test(digits))) {
    national = digits.slice(1);
  } else if (!phone.startsWith("+") && /^9/.test(digits)) {
    national = digits;
  } else {
    return phone;
  }
  if (national.length > 10) return phone;
  return "+7" +
    (national.length ? " (" + national.slice(0, 3) : "") +
    (national.length >= 3 ? ")" : "") +
    (national.length > 3 ? " " + national.slice(3, 6) : "") +
    (national.length > 6 ? "-" + national.slice(6, 8) : "") +
    (national.length > 8 ? "-" + national.slice(8) : "");
}

document.querySelector("#guest-phone").addEventListener("input", event => {
  if (event.isComposing) return;
  const field = event.currentTarget;
  const { value, selectionStart } = field;
  const formatted = formatGuestPhone(value);
  if (formatted === value) return;
  const digitsAfterCaret = value.slice(selectionStart).replace(/\D/g, "").length;
  field.value = formatted;
  let caret = formatted.length;
  for (let remaining = digitsAfterCaret; remaining && caret > 0;) {
    if (/\d/.test(formatted[--caret])) remaining--;
  }
  if (event.inputType === "deleteContentBackward" && caret > 0) {
    while (caret > 0 && /\D/.test(formatted[caret - 1])) caret--;
  }
  field.setSelectionRange(caret, caret);
});
import{$ as o,i as E,m as gt}from"./ui-CaFGTS1W.js";import{currentEvent as a,venuePreview as $,applyHallStatus,hallEventTiming}from"./demo-hall-flow-v3.js?v=perf-snapshot";import{h as Pt,z as jt,a as A,t as et,N as ut,j as Y,O as Rt,D as Ot,s as qt,o as vt,q as Jt}from"./demo-events-flow-v3.js";const T=a?.venue.sections??$?.sections??[{key:"P",name:"Партер",rows:10,width:16,aisle:!0},{key:"A",name:"Амфитеатр",rows:4,width:18,aisle:!0}],nt=o("#map-scroll"),R=o("#seat-plan"),w=o("#seat-tip"),It=o("#seat-list"),P=o("#checkout"),Vt=o("#cart"),k=o("#booking-dialog"),ot=o("#guest-form"),st=o("#booking-form-view"),yt=o("#ticket-view"),X=o("#toast"),it=a?Pt(a.id):"kruzheva-demo-occupied-v1",Dt=a?jt(a.id):"",l=new Map,L=new Map,S=new Set,K=new Set,at=T.some(t=>t.rowLayout?.length),bt=at?10:15;let z;const wt=matchMedia("(max-width: 760px)");let j="auto",v,ft,xt=0;const mt="kruzheva-demo-ticket-attempts",rt="kruzheva-my-tickets-v1-"+(a?.id||"demo"),ct=o("#saved-tickets-dialog"),ht=o("#saved-tickets-list"),_=o("#recover-ticket-form"),lt=o("#open-saved-tickets");let x=[];try{const t=JSON.parse(localStorage.getItem(rt)||"[]");Array.isArray(t)&&(x=t.filter(e=>e&&typeof e.id=="string"&&typeof e.guest=="string"&&Array.isArray(e.places)).slice(0,20))}catch{}lt.disabled=!1;o("#ticket-recovery-section").hidden=!A();_.querySelector('[type="submit"]').disabled=!et();A()&&!et()&&systemMessage(o("#recover-ticket-status"),"info","Отправка писем недоступна","Свяжитесь с организатором, чтобы получить приглашения.");function d(t,e,n){const s=document.createElement(t);return e&&(s.className=e),n&&(s.textContent=n),s}const y = seatLabel;
let bookingInProgress = false;
const invitationEmail = setupInvitationEmail(a?.id || "demo");
const temporarilyHeld = new Set();
const expiredDialog = o("#seat-hold-expired");
const serverCheckout = !$ && A() && a;
const bookingUnavailable = Boolean(serverCheckout && !et());
let bookingClosed = false;
let hallEventStatus;
let stopWatchingHallEvent;
const checkoutKey = "kruzheva-checkout:" + a?.id;
let checkoutAccess;
let checkoutSeats = new Set();
let mailStatusVersion = 0;

const bookingClosedNotice = o("#booking-closed");
const closedTicketsButton = o("#booking-closed-tickets");

function renderHallStatus(status, event = a) {
  if (hallEventStatus === status) return;
  hallEventStatus = status;
  bookingClosed = status !== "planned";
  const finished = status === "finished";
  const grid = o(".booking-grid");
  const focusWillBeHidden = Vt.contains(document.activeElement) || (finished && grid.contains(document.activeElement));
  if (!finished || !bookingClosedNotice.hasAttribute("data-event-finished")) applyHallStatus(event, status);
  if (!finished) mountSeatMap();
  if (focusWillBeHidden && bookingClosed) bookingClosedNotice.focus();
  if (bookingClosed) for (const seat of [...l.values()]) Q(seat);
  F();
  if (bookingClosed && k.open && (!st.hidden || checkoutAccess) && !bookingInProgress && !invitationEmail.checkoutBusy()) k.close();
}

function watchHallEvent(event) {
  stopWatchingHallEvent?.();
  if (event) stopWatchingHallEvent = watchEventStatus(hallEventTiming(event), status => renderHallStatus(status, event));
}

function rememberCheckout(access) {
  checkoutAccess = access;
  try {
    if (access) sessionStorage.setItem(checkoutKey, JSON.stringify(access));
    else sessionStorage.removeItem(checkoutKey);
  } catch {}
}

async function checkoutRequest(path, payload) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(45000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || systemCopy.retry);
  return result;
}

function checkoutAction(access, action, payload) {
  return checkoutRequest("/api/bookings/checkout", { ...access, action, ...payload });
}

function clearCheckout() {
  rememberCheckout(null);
  checkoutSeats.clear();
}

function finishCheckout(data) {
  const access = checkoutAccess;
  clearCheckout();
  if (data.result === "saved") {
    const ticket = { ...data.ticket, emailSent: data.emailSent, mailDelivery: data.mailDelivery };
    Wt(ticket);
    for (const place of ticket.places) {
      S.add(place.id);
      if (l.has(place.id)) Q(l.get(place.id));
      else if (L.has(place.id)) O(L.get(place.id));
    }
    Et(ticket);
    if (access && data.mailDelivery === "pending") watchCheckoutMail(access, mailStatusVersion);
  } else {
    if (data.result === "closed" && !bookingClosed) renderHallStatus("booking-closed");
    invitationEmail.reset();
    if (k.open) k.close();
    for (const seat of [...l.values()]) Q(seat);
    if (!bookingClosed && !expiredDialog.open) expiredDialog.showModal();
  }
  Y(a.id).catch(() => {});
}

function renderCheckoutMail(status, delivery, sent) {
  if (delivery === "pending") {
    systemMessage(status, "info", "Отправляем письмо с приглашениями", "Вы уже можете открыть и скачать приглашения. Если отправить письмо не удастся, мы попробуем ещё раз.");
  } else if (delivery === "accepted" || sent === true) {
    systemMessage(status, "success", "Приглашения отправлены на почту", "Если письма нет во «Входящих», проверьте папку «Спам». Приглашения также доступны в разделе «Мои приглашения».");
  } else if (delivery === "failed" || (sent === false && A())) {
    systemMessage(status, "warning", "Не удалось подтвердить отправку письма", "Приглашения доступны здесь. Чтобы запросить их повторно, в разделе «Мои приглашения» выберите «Найти приглашения по почте».");
  } else {
    systemMessage(status, "info", "Приглашения на этом устройстве", "Чтобы открыть их позже, перейдите в раздел «Мои приглашения».");
  }
}

function watchCheckoutMail(access, version) {
  const active = () => k.open && k.getAttribute("aria-labelledby") === "ticket-heading" && version === mailStatusVersion;
  const poll = async () => {
    if (!active()) return;
    try {
      const data = await checkoutAction(access, "status");
      if (!active()) return;
      if (data.result === "saved" && data.mailDelivery !== "pending") {
        renderCheckoutMail(o("#ticket-mail-status"), data.mailDelivery, data.emailSent);
        return;
      }
      if (data.result !== "saved") return;
    } catch { /* Leave invitations available; a temporary connection error does not cancel them. */ }
    if (active()) setTimeout(poll, 5000);
  };
  setTimeout(poll, 3000);
}

function showCheckout(data, access) {
  if (data.result !== "pending") return finishCheckout(data);
  checkoutSeats = new Set(data.places.map(place => place.id));
  st.hidden = true;
  yt.hidden = false;
  if (!k.open) k.showModal();
  invitationEmail.openCheckout(data, Date.now(), {
    request: (action, payload) => checkoutAction(access, action, payload),
    finish: finishCheckout,
    places: savedSeatDescriptions([{ places: data.places }]).map(row => row.textContent).join(" / "),
  });
}

expiredDialog.addEventListener("close", () => o("#hall-title").focus({ preventScroll: true }));
function kt(){if(!$)try{if(a){const e=vt(a.id);S.clear(),K.clear(),temporarilyHeld.clear();for(const n of e)for(const s of n.places)L.has(s.id)&&S.add(s.id);for (const seat of Jt(a.id)) {
  if (!L.has(seat.id)) continue;
  if (seat.held) {
    if (!checkoutSeats.has(seat.id)) temporarilyHeld.add(seat.id);
  } else K.add(seat.id);
}return}const t=JSON.parse(localStorage.getItem(it)||"[]");if(Array.isArray(t))for(const e of t)L.has(e)&&S.add(e)}catch{}}function Gt(){let t=927814;const e=[];for(const s of T){const i=d("div","sector");i.dataset.sector=s.key;const c=d("h4","",s.name);i.append(c);const u=s.rowLayout,m=u||Array.from({length:s.rows},(p,h)=>({label:h+1,groups:[s.width]})),f=qt(m);for(const p of m){const h=d("div",u?"seat-row seat-row-detailed":"seat-row"),g=()=>{const J=d("span","row-number",String(p.label));return J.setAttribute("aria-hidden","true"),J};h.append(g());let r=0;const B=p.groups.length>1?f:p.groups;for(const[J,Mt]of B.entries()){const Z=u?d("div","seat-band"):h;u&&(Z.style.setProperty("--band-width",String(Mt)),h.append(Z));for(let dt=0;dt<(p.groups[J]||0);dt++){r++;const N=s.key+"-"+p.label+"-"+r,M=d("button","seat");M.type="button",M.tabIndex=-1,M.textContent=String(r),M.dataset.seat=N,!u&&s.aisle&&r===Math.ceil(s.width/2)+1&&(M.dataset.aisle="");const zt={id:N,section:s.name,row:p.label,number:r,button:M};L.set(N,zt),t=Math.imul(t,1664525)+1013904223>>>0,e.push([N,t]),Z.append(M)}}h.append(g()),i.append(h)}o("#sections").append(i)}const n=new Set(a||$?[]:e.sort((s,i)=>s[1]-i[1]).slice(0,86).map(([s])=>s));kt();for(const s of L.values())s.initiallyOccupied=n.has(s.id),O(s)}function O(t){const e=t.initiallyOccupied||S.has(t.id),n=!e&&K.has(t.id),held=!e&&!n&&temporarilyHeld.has(t.id);const chosen=l.has(t.id),state=(e?1:0)|(n?2:0)|(held?4:0)|(chosen?8:0);
  if(t.renderedState===state)return;
  t.renderedState=state;
  t.button.disabled=e||n||held,t.button.classList.toggle("occupied",e),t.button.classList.toggle("blocked",n),t.button.classList.toggle("seat-on-hold",held),t.button.classList.toggle("chosen",l.has(t.id)),t.button.setAttribute("aria-label",y(t)+(e?" · занято":n?" · недоступно":held?" · временно занято":"")),e||n||held?t.button.removeAttribute("aria-pressed"):t.button.setAttribute("aria-pressed",String(l.has(t.id)))}function Ht(t,kind="warning"){clearTimeout(ft),systemMessageFromText(X,kind,t),X.classList.add("visible"),ft=setTimeout(()=>X.classList.remove("visible"),2800)}function comparePlaces(first, second) {
  const rank = place => { const index = T.findIndex(section => section.name === place.section); return index < 0 ? T.length : index; };
  const natural = (a, b) => { const x = Number(a), y = Number(b); return Number.isFinite(x) && Number.isFinite(y) ? x - y : String(a).localeCompare(String(b), 'ru', { numeric: true }); };
  return rank(first) - rank(second) || natural(first.section, second.section) || natural(first.row, second.row) || natural(first.number, second.number);
}
function groupByRow(items, getPlace = item => item) {
  const groups = new Map();
  for (const item of Array.from(items).sort((a, b) => comparePlaces(getPlace(a), getPlace(b)))) {
    const place = getPlace(item);
    const key = JSON.stringify([place.section, String(place.row)]);
    if (!groups.has(key)) groups.set(key, { place, items: [] });
    groups.get(key).items.push(item);
  }
  return groups.values();
}

function updateBookingSummary() {
  o("#form-seats").textContent = Array.from(groupByRow(l.values()), ({ place, items }) => {
    const seats = items.length === 1 ? "место " + place.number : "места " + items.map(item => item.number).join(", ");
    return seatLocation(place) + " · " + seats;
  }).join(" / ");
  const submit = ot.querySelector('[type="submit"]');
  submit.textContent = serverCheckout ? "Получить код" : l.size === 1 ? "Оформить приглашение" : "Оформить приглашения";
}
function F() {
  o("#empty-cart").hidden = l.size > 0;
  const count = o("#cart-count");
  const countText = "Выбрано " + l.size + " из 4 мест";
  if (count.textContent !== countText) count.textContent = countText;
  P.disabled = bookingClosed || bookingUnavailable || l.size === 0 || bookingInProgress;
  if (bookingUnavailable) P.textContent = "Оформление недоступно";
  else P.textContent = l.size > 1 ? "Оформить приглашения" : "Оформить приглашение";
  Vt.classList.toggle("mobile-cart", wt.matches && l.size > 0);
  if (k.open && !st.hidden) updateBookingSummary();
}
wt.addEventListener("change",F);function Ut(t){l.set(t.id,t);const e=d("li","cart-item"),n=d("button","icon-button");n.type="button",n.innerHTML=E("close"),n.setAttribute("aria-label","Убрать "+y(t)),n.addEventListener("click",()=>{Q(t),t.button.focus({preventScroll:!0})}),e.append(d("span","",y(t)),n),t.cartItem=e,It.append(e),[...l.values()].sort(comparePlaces).forEach(seat=>It.append(seat.cartItem)),O(t),F()}function Q(t, render=true){l.delete(t.id);const e=t.cartItem;e.querySelector("button").disabled=!0,e.setAttribute("aria-hidden","true"),gt.matches?e.remove():e.animate([{maxHeight:e.offsetHeight+"px",opacity:1},{maxHeight:"0px",opacity:0,paddingBlock:"0px",marginTop:"-7px",transform:"translateX(8px)"}],{duration:210,easing:"ease-in",fill:"forwards"}).finished.then(()=>e.remove()).catch(()=>e.remove()),O(t),render&&F()}function Lt(t){if(t.disabled)return;const e=L.get(t.dataset.seat);w.textContent=y(e),w.hidden=!1;const n=t.getBoundingClientRect(),s=Math.max(7,Math.min(innerWidth-w.offsetWidth-7,n.left+(n.width-w.offsetWidth)/2));w.style.left=s+"px",w.style.top=(n.top>42?n.top-w.offsetHeight-7:n.bottom+7)+"px"}
const sectorFilter = o("#sector-filter");
const overviewButton = o("#hall-overview");
let lastSector = T[0];
let sectorButtons = [];
let seatMapMounted = false;
let tabSeat = null;
const availableSeat = button => !button.disabled && !button.closest(".sector")?.hidden;
function setTabSeat(button) {
  if (tabSeat && tabSeat !== button) tabSeat.tabIndex = -1;
  tabSeat = button;
  if (tabSeat) tabSeat.tabIndex = 0;
}
function rowSeats(row) {
  return row ? [...row.querySelectorAll("button.seat")].filter(availableSeat) : [];
}
function nearestSeat(choices, reference) {
  const number = Number(reference.textContent);
  return choices.reduce((best, item) =>
    Math.abs(Number(item.textContent) - number) < Math.abs(Number(best.textContent) - number) ? item : best);
}
function refreshSeatTabStop(previousFocus) {
  if (!tabSeat || !availableSeat(tabSeat)) {
    const local = rowSeats(tabSeat?.closest(".seat-row"));
    const first = () => {
      for (const seat of L.values()) if (availableSeat(seat.button)) return seat.button;
      return null;
    };
    setTabSeat(local.length ? nearestSeat(local, tabSeat) : first());
  }
  if (previousFocus && !availableSeat(previousFocus)) {
    (tabSeat || o("#hall-title")).focus({ preventScroll: true });
  }
}
function seatFocus() {
  const active = document.activeElement;
  return active?.matches("button.seat") && R.contains(active) ? active : null;
}
R.addEventListener("focusin", () => {
  const button = seatFocus();
  if (button && availableSeat(button)) setTabSeat(button);
});
R.addEventListener("keydown", event => {
  const current = seatFocus();
  if (!current || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const row = current.closest(".seat-row");
  const seats = rowSeats(row);
  const position = seats.indexOf(current);
  let next;
  switch (event.key) {
    case "ArrowLeft": next = seats[position - 1]; break;
    case "ArrowRight": next = seats[position + 1]; break;
    case "Home": next = seats[0]; break;
    case "End": next = seats.at(-1); break;
    case "ArrowUp":
    case "ArrowDown": {
      const rows = [...R.querySelectorAll(".sector:not([hidden]) .seat-row")];
      const step = event.key === "ArrowUp" ? -1 : 1;
      for (let index = rows.indexOf(row) + step; index >= 0 && index < rows.length; index += step) {
        const choices = rowSeats(rows[index]);
        if (!choices.length) continue;
        next = nearestSeat(choices, current);
        break;
      }
      break;
    }
    default: return;
  }
  event.preventDefault();
  next?.focus();
});
let pinchScale = null, pinch = null, suppressMapClickUntil = 0;
function mountSeatMap() {
  if (seatMapMounted) return;
  seatMapMounted = true;
  Gt();
  sectorButtons = T.map(section => {
    const button = d("button", "", section.name);
    button.type = "button";
    button.addEventListener("click", () => selectSector(section));
    sectorFilter.append(button);
    return button;
  });
  sectorFilter.hidden = T.length < 2;
  selectSector(undefined);
  new ResizeObserver(q).observe(nt);
}
function selectSector(section) {
  const previousFocus = seatFocus();
  z = section;
  if (section) lastSector = section;
  j = "auto";
  pinchScale = null;
  overviewButton.setAttribute("aria-pressed", String(!section));
  for (const element of o("#sections").children) {
    element.hidden = Boolean(section && element.dataset.sector !== section.key);
  }
  sectorButtons.forEach((button, index) => {
    button.setAttribute("aria-pressed", String(T[index] === section));
  });
  nt.scrollLeft = nt.scrollTop = 0;
  q();
  refreshSeatTabStop(previousFocus);
}
overviewButton.addEventListener("click", () => selectSector(wt.matches ? undefined : z ? undefined : lastSector));
function updateMapHint() {
  const hint = o("#seat-pan-help");
  if (hint) hint.textContent = wt.matches && !z && j === "auto" && pinchScale === null
    ? "Нажмите на нужную область или разведите два пальца, чтобы увеличить схему."
    : "Прокрутите схему, чтобы увидеть другие места.";
}
R.addEventListener("click", event => {
  if (wt.matches && event.detail !== 0 && (pinch || performance.now() < suppressMapClickUntil)) {
    event.preventDefault(); event.stopImmediatePropagation(); return;
  }
  if (!wt.matches || z || j !== "auto" || pinchScale !== null || event.detail === 0) return;
  const sectors = [...o("#sections").children];
  const distance = rect => Math.hypot(
    Math.max(rect.left - event.clientX, 0, event.clientX - rect.right),
    Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom));
  const sector = sectors.sort((a,b) => distance(a.getBoundingClientRect()) - distance(b.getBoundingClientRect()))[0];
  const section = T.find(item => item.key === sector?.dataset.sector);
  if (!section) return;
  const seats = [...sector.querySelectorAll("button.seat")];
  const anchor = seats.sort((a,b) => distance(a.getBoundingClientRect()) - distance(b.getBoundingClientRect()))[0];
  event.preventDefault();
  event.stopImmediatePropagation();
  selectSector(section);
  if (anchor) requestAnimationFrame(() => {
    const rect = anchor.getBoundingClientRect(), map = nt.getBoundingClientRect();
    const behavior = gt.matches ? "auto" : "smooth";
    nt.scrollTo({left: nt.scrollLeft + rect.left + rect.width/2 - map.left - nt.clientWidth/2, behavior});
    const cart = Vt.classList.contains("mobile-cart") ? Vt.getBoundingClientRect().height : 0;
    const visible = window.visualViewport?.height ?? innerHeight;
    window.scrollBy({top:rect.top + rect.height/2 - Math.max(50,(visible-cart)/2), behavior});
  });
}, true);
R.addEventListener("click",t=>{const e=t.target.closest("button.seat");if(!e||e.disabled)return;if($||bookingClosed){Lt(e);return}const n=L.get(e.dataset.seat);l.has(n.id)?Q(n):l.size===4?Ht("Можно выбрать до четырёх мест за один раз."):Ut(n)});for(const t of["pointerover","focusin"])R.addEventListener(t,e=>{if(e.pointerType==="touch")return;const n=e.target.closest("button.seat");n&&Lt(n)});for(const t of["pointerout","focusout"])R.addEventListener(t,()=>{w.hidden=!0});window.addEventListener("scroll",()=>{w.hidden=!0},{passive:!0,capture:!0});function q() {
  const columns = z ? ut(z) : Math.max(...T.map(ut));
  const overhead = at ? 94 + columns * 4 : 137;
  const fittedSeat = Math.max(bt, Math.min(25, Math.floor((nt.clientWidth - overhead) / columns)));
  const choosingOnPhone = wt.matches && Boolean(z);
  const seatSize = j === "auto" ? (choosingOnPhone ? Math.max(26, Math.min(32, Math.floor(nt.clientWidth / 10))) : fittedSeat) : Math.max(choosingOnPhone ? 24 : bt, j);
  R.style.setProperty("--seat", seatSize + "px");
  R.classList.toggle("overview-plan", !z);
  R.style.zoom = "";
  updateMapHint();
  if (wt.matches && pinchScale !== null) {
    R.style.zoom = pinchScale;
  } else if (!z && j === "auto" && nt.clientWidth > 0) {
    R.style.zoom = Math.min(1, (nt.clientWidth - 2) / R.offsetWidth);
  }
}
function St(delta) {
  if (wt.matches && pinchScale !== null) {
    const rect = nt.getBoundingClientRect();
    const x = rect.left + nt.clientWidth / 2, y = rect.top + nt.clientHeight / 2;
    const anchor = mapAnchor(x,y);
    applyPinchScale(pinchScale * (delta > 0 ? 1.25 : 0.8), anchor, x, y);
    return;
  }
  const seatSize = Number.parseFloat(R.style.getPropertyValue("--seat"));
  j = Math.min(76, Math.max(wt.matches && z ? 24 : bt, seatSize + delta));
  q();
}
// Keep native one-finger scrolling; intercept only two-finger gestures on the map.
function mapAnchor(x,y) {
  const rect = R.getBoundingClientRect();
  return {x:(x-rect.left)/Math.max(1,rect.width), y:(y-rect.top)/Math.max(1,rect.height)};
}
function mapMinScale() {
  return Math.min(1, (nt.clientWidth-2)/Math.max(1,R.offsetWidth));
}
function applyPinchScale(scale, anchor, x, y) {
  const min = mapMinScale();
  pinchScale = Math.max(min, Math.min(4,scale));
  q();
  const rect = R.getBoundingClientRect();
  nt.scrollLeft += rect.left + anchor.x*rect.width-x;
  nt.scrollTop += rect.top + anchor.y*rect.height-y;
}
function touchPair(touches) {
  const a=touches[0], b=touches[1];
  return {x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2,
    distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
}
function mapTouchMode() {
  nt.style.touchAction = wt.matches ? "pan-x pan-y" : "";
}
mapTouchMode();
wt.addEventListener("change",mapTouchMode);
nt.addEventListener("touchstart",event=>{
  if (!wt.matches || event.touches.length!==2) return;
  if (event.cancelable) event.preventDefault();
  const p=touchPair(event.touches);
  pinch={distance:Math.max(1,p.distance),scale:Number.parseFloat(R.style.zoom)||1,anchor:mapAnchor(p.x,p.y)};
  suppressMapClickUntil=performance.now()+500;
},{passive:false});
nt.addEventListener("touchmove",event=>{
  if (!pinch || !wt.matches) return;
  if (event.cancelable) event.preventDefault();
  if (event.touches.length!==2) return;
  const p=touchPair(event.touches);
  applyPinchScale(pinch.scale*p.distance/pinch.distance,pinch.anchor,p.x,p.y);
  suppressMapClickUntil=performance.now()+500;
},{passive:false});
function finishPinch(event) {
  if (!pinch) return;
  suppressMapClickUntil=performance.now()+450;
  if (event.touches.length && event.type!=="touchcancel") return;
  pinch=null;
  if (pinchScale!==null && pinchScale<=mapMinScale()+0.015) selectSector(undefined);
}
nt.addEventListener("touchend",finishPinch);
nt.addEventListener("touchcancel",finishPinch);
o("#zoom-in").addEventListener("click", () => St(6));
o("#zoom-out").addEventListener("click", () => St(-6));
o("#zoom-fit").addEventListener("click", () => selectSector(undefined));
wt.addEventListener("change", () => selectSector(z));
function W() {
  const previousFocus = seatFocus();
  kt();
  const preserveFormSelection = serverCheckout && k.open && !st.hidden;
  const removed = [];
  for (const seat of L.values()) {
    if (!preserveFormSelection && l.has(seat.id) &&
        (S.has(seat.id) || K.has(seat.id) || temporarilyHeld.has(seat.id))) {
      removed.push(seat);
      Q(seat, false);
    }
    O(seat);
  }
  if (seatMapMounted) refreshSeatTabStop(previousFocus);
  if (removed.length) {
    F();
    if (!k.open && !bookingClosed && !bookingInProgress) {
      Ht(removed.length === 1
        ? y(removed[0]) + ": место больше недоступно и снято с выбора."
        : "Некоторые места стали недоступны. Выберите другие.");
    }
  }
}addEventListener("storage",t=>{t.key!==it&&t.key!==Dt||(W(),k.open&&!st.hidden&&(updateBookingSummary(),bookingNotice("Схема зала изменилась. Проверьте выбранные места.", "warning")))});let periodicSeatRefresh = null;
function pollSeats() {
  if (!a?.id || document.hidden || periodicSeatRefresh) return;
  periodicSeatRefresh = Y(a.id).catch(() => {}).finally(() => { periodicSeatRefresh = null; });
}
if (A()) {
  addEventListener("kruzheva:data-updated", W);
  addEventListener("focus", pollSeats);
  document.addEventListener("visibilitychange", pollSeats);
  if (a?.id) {
    setInterval(pollSeats, 10_000);
    pollSeats();
  }
}
if (serverCheckout) o("#held-seat-legend").hidden = false;
P.addEventListener("click", async () => {
  if (bookingClosed || bookingUnavailable || !l.size || k.open || bookingInProgress) return;
  v = undefined;
  st.hidden = false;
  yt.hidden = true;
  k.removeAttribute("data-saved-invitations");
  k.setAttribute("aria-labelledby", "dialog-title");
  updateBookingSummary();
  o("#booking-error").textContent = "";
  k.showModal();
  xt = Date.now();
  o("#guest-last-name").focus();
});
o(".close-dialog").addEventListener("click", () => { if (!bookingInProgress && !invitationEmail.checkoutBusy()) k.close(); });
k.addEventListener("cancel", event => { if (bookingInProgress || invitationEmail.checkoutBusy()) event.preventDefault(); });
k.addEventListener("close", () => {
  if (checkoutAccess) {
    const access = checkoutAccess;
    clearCheckout();
    invitationEmail.reset();
    checkoutAction(access, "abandon").then(data => {
      if (data.result === "saved") Wt(data.ticket);
    }).catch(() => {
      if (!checkoutAccess) rememberCheckout(access);
    }).finally(() => Y(a.id).catch(() => {}));
  }
  if (!expiredDialog.open && !ct.open) {
    const savedInvitations = k.hasAttribute("data-saved-invitations");
    const focusTarget = bookingClosed && bookingClosedNotice
      ? (savedInvitations ? closedTicketsButton : bookingClosedNotice)
      : savedInvitations ? lt : P.disabled ? o("#hall-title") : P;
    const selected = !savedInvitations && !bookingClosed && !bookingUnavailable
      ? [...l.values()].map(seat => seat.button).find(availableSeat) : null;
    if (selected) selected.focus();
    else focusTarget.focus({ preventScroll: true });
  }
  if (v) ot.reset();
});
const V=o("#guest-last-name"),D=o("#guest-first-name"),tt=o("#guest-middle-name"),G=o("#guest-phone"),H=o("#guest-email"),U=ot.querySelector('[type="submit"]');for(const t of[V,D,tt,G,H])t.addEventListener("input",()=>t.setCustomValidity(""));U.disabled=!1;function Kt(t,e){const n=[...crypto.getRandomValues(new Uint8Array(8))].map(s=>s.toString(16).padStart(2,"0")).join("").toUpperCase();return{id:n,guest:t,places:e}}function Wt(t){x=[{id:t.id,guest:t.guest,...(t.seatOrdinals?{seatOrdinals:t.seatOrdinals}:{}),places:t.places.map(({id:n,section:s,row:i,number:c})=>({id:n,section:s,row:i,number:c}))},...x.filter(n=>n.id!==t.id)].slice(0,20);try{localStorage.setItem(rt,JSON.stringify(x));dispatchEvent(new Event("kruzheva:tickets-changed"))}catch{}}function Et(booking, invitations = seatInvitations(booking), fromSaved = false) {
  mailStatusVersion += 1;
  v = booking;
  const heading = o("#ticket-heading");
  k.toggleAttribute("data-saved-invitations", fromSaved);
  const kicker = o("#ticket-view-kicker");
  kicker.innerHTML = E(fromSaved ? "ticket" : "check");
  kicker.append(fromSaved ? "Сохранённые приглашения" : "Электронные приглашения");
  heading.textContent = fromSaved
    ? invitations.length === 1 ? "Ваше приглашение" : "Выберите приглашение"
    : invitations.length === 1 ? "Приглашение оформлено" : "Приглашения оформлены";
  const list = o("#seat-invitation-list");
  list.replaceChildren(...Array.from(groupByRow(invitations, ticket => ticket.places[0]), group => {
    const item = d("li", "seat-invitation-group");
    const places = d("ul");
    for (const ticket of group.items) {
      const row = d("li", "seat-invitation");
      const place = ticket.places[0];
      const open = fromSaved
        ? d("button", "saved-seat-open")
        : d("button", "quiet-button seat-open", "Открыть приглашение");
      open.type = "button";
      open.setAttribute("aria-label", "Открыть приглашение: " + invitationSeatLabel(place));
      const seatName = d("strong", "", "Место " + place.number);
      open.addEventListener("click", () => {
        const error = o("#ticket-save-error");
        error.hidden = true;
        try {
          openLocalInvitation(ticket, a || demoInvitationEvent, A());
        } catch {
          systemMessage(error, "error", "Не удалось открыть приглашение", "Попробуйте ещё раз или скачайте PDF.");
        }
      });
      if (fromSaved) {
        open.append(seatName, d("span", "", "Открыть ›"));
        row.append(open);
      } else {
        row.append(seatName, open);
      }
      places.append(row);
    }
    item.append(d("h3", "", seatLocation(group.place)), places);
    return item;
  }));
  preparePdfDownload(invitations);
  const mailStatus = o("#ticket-mail-status");
  if (invitationEmail.prepare(booking.id, invitations.length, et()) || fromSaved) {
    mailStatus.hidden = true;
  } else {
    renderCheckoutMail(mailStatus, booking.mailDelivery, booking.emailSent);
  }
  o("#ticket-save-error").hidden = true;
  st.hidden = true;
  yt.hidden = false;
  k.setAttribute("aria-labelledby", "ticket-heading");
  if (!k.open) k.showModal();
  heading.focus();
}
function bookingNotice(text, kind = "error") { systemMessageFromText(o("#booking-error"), kind, text); }
const savedSeatCount = new Intl.PluralRules("ru");
const savedTitle = o("#saved-tickets-title");
const savedActive = o("#saved-active-section");
const savedEmpty = o("#saved-tickets-empty");
const savedEmptyRecovery = o("#saved-tickets-empty-recovery");
const savedEmptyHelp = o("#saved-tickets-empty-help");
const savedScope = o("#saved-tickets-scope");
const savedIcon = o("#saved-tickets-icon");
const savedSearch = o("#open-ticket-recovery");
const savedVerification = o("#saved-cancellation-verification");
const savedVerificationDetails = o("#saved-cancellation-details");
const savedRecovery = o("#ticket-recovery-section");
const savedRecoveryCopy = o("#ticket-recovery-copy");
const savedRecoveryDefaultCopy = savedRecoveryCopy.textContent;
const recoveryEmailLabel = o("#recover-email-label");
const savedMailResult = o("#saved-ticket-mail-result");
const recoveryError = o("#recover-ticket-error");
const recoveryButton = _.querySelector('[type="submit"]');
let cancellationBookingId = null;
let cancellationSelection = null;
let savedView = "list";
let savedViewVersion = 0;
let recoveryBlockedUntil = 0;
let cancellationBlockedUntil = 0;
let recoveryPending = false;
function refreshRecoveryLimit() {
  if (savedRecovery.hidden) return;
  const deadline = cancellationBookingId ? cancellationBlockedUntil : recoveryBlockedUntil;
  const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  if (seconds) {
    recoveryButton.disabled = true;
    const time = Math.floor(seconds / 60) + " мин. " + String(seconds % 60).padStart(2, "0") + " сек.";
    systemMessage(recoveryError, "warning", "Слишком много запросов", (cancellationBookingId ? "Запросить ссылку снова можно через " : "Повторить поиск можно через ") + time + ".");
  } else if (deadline) {
    if (cancellationBookingId) cancellationBlockedUntil = 0;
    else recoveryBlockedUntil = 0;
    recoveryError.replaceChildren();
    recoveryButton.disabled = !et();
  }
}
setInterval(refreshRecoveryLimit, 1000);
showFormValidation(_, o("#recover-ticket-error"), {
  email: "Укажите адрес электронной почты, который использовали при оформлении приглашения.",
});
showFormValidation(ot, o("#booking-error"), {
  lastName: "Введите фамилию.",
  firstName: "Введите имя.",
  phone: "Проверьте номер телефона.",
  email: "Проверьте адрес электронной почты.",
  consent: "Отметьте согласие на обработку данных, чтобы оформить приглашения.",
});

function showSavedView(view, { bookingId = null, selection = null, focus = true } = {}) {
  savedView = view;
  savedViewVersion += 1;
  cancellationBookingId = bookingId;
  cancellationSelection = selection;
  const hasSaved = ht.childElementCount > 0;
  const list = view === "list";
  const empty = list && !hasSaved;
  const verify = view === "verify";
  savedTitle.textContent = list ? "Мои приглашения"
    : view === "not-found" ? "Приглашения не найдены"
    : view === "sent" ? systemCopy.checkMail
    : verify ? "Подтвердите почту"
    : bookingId ? "Получить ссылку для отмены" : "Найти приглашения";
  const [icon, label] = list ? ["ticket", hasSaved ? "На этом устройстве" : "Электронные приглашения"]
    : view === "not-found" ? ["search", "Результат поиска"]
    : view === "sent" ? ["mail", "Электронная почта"]
    : verify ? ["mail", selection.tickets.length === 1 ? "Отмена приглашения" : "Отмена приглашений"]
    : bookingId ? ["link", "Отмена приглашений"]
    : ["search", "Поиск по почте"];
  savedIcon.setAttribute("href", "./assets/invitation-flow-icons.svg#" + icon);
  savedScope.textContent = label;
  savedActive.hidden = !list || !hasSaved;
  savedEmpty.hidden = !empty;
  savedEmptyRecovery.hidden = !et();
  savedEmptyHelp.hidden = !empty || A() || bookingClosed;
  savedSearch.hidden = !A();
  savedVerification.hidden = !verify;
  if (verify) {
    savedVerificationDetails.replaceChildren(savedBookingDetails(selection.guest, selection.tickets));
    savedVerification.querySelector("p").textContent = selection.tickets.length === 1
      ? "Чтобы отменить приглашение, подтвердите электронную почту."
      : "Чтобы отменить приглашения, подтвердите электронную почту.";
  }
  savedRecovery.hidden = !A() || (view !== "form" && !empty);
  savedRecoveryCopy.hidden = empty;
  recoveryEmailLabel.textContent = empty ? "Электронная почта" : "Адрес электронной почты";
  savedRecoveryCopy.textContent = bookingId
    ? "Введите адрес почты, который указали при оформлении. По ссылке из письма вы сможете выбрать места для отмены."
    : savedRecoveryDefaultCopy;
  recoveryButton.textContent = bookingId ? "Отправить ссылку" : "Найти приглашения";
  recoveryButton.disabled = !et();
  recoveryError.textContent = "";
  refreshRecoveryLimit();
  savedMailResult.hidden = view !== "sent" && view !== "not-found";
  savedMailResult.classList.toggle("saved-search-result", view === "not-found");
  if (view === "not-found") {
    savedMailResult.classList.remove("system-message");
    delete savedMailResult.dataset.systemKind;
    savedMailResult.replaceChildren(d("p", "saved-search-copy", "По указанному адресу электронной почты нет действующих приглашений."));
    const actions = d("div", "saved-ticket-actions saved-search-result-actions");
    const retry = d("button", "gold-button", "Указать другой адрес");
    retry.type = "button";
    retry.addEventListener("click", () => showSavedView("form"));
    const close = d("button", "quiet-button", "Закрыть");
    close.type = "button";
    close.addEventListener("click", () => ct.close());
    actions.append(retry, close);
    savedMailResult.append(actions);
  }
  if (focus) savedTitle.focus();
}

savedSearch.addEventListener("click", () => showSavedView("form"));
o("#saved-cancellation-confirm-email").addEventListener("click", () => {
  if (!cancellationSelection) return;
  const { id, guest, tickets } = cancellationSelection;
  if (!invitationEmail.get(id)) {
    showSavedView("form", { bookingId: id });
    return;
  }
  ct.close();
  Et({ id, guest }, tickets, true);
  invitationEmail.open((token, email) => {
    if (token) {
      const url = new URL("./manage-booking.html", location.href);
      url.hash = "token=" + encodeURIComponent(token);
      location.assign(url.href);
      return;
    }
    k.close();
    o("#recover-email").value = email;
    showSavedView("form", { bookingId: id, focus: false });
    ct.showModal();
    savedTitle.focus();
  });
});

function savedSeatDescriptions(tickets) {
  return Array.from(groupByRow(tickets.flatMap(ticket => ticket.places)), ({ place, items }) => {
    const numbers = items.map(item => item.number).sort((first, second) => first - second);
    const label = numbers.length === 1 ? "место " : "места ";
    return d("li", "", seatLocation(place) + " · " + label + numbers.join(", "));
  });
}

function savedBookingDetails(guest, tickets) {
  const details = d("div", "saved-ticket-details");
  const places = d("ul", "saved-booking-places");
  places.append(...savedSeatDescriptions(tickets));
  details.append(d("strong", "", guest), places);
  return details;
}

function renderSavedBookingList(verified) {
  const available = verified ? new Map(vt(a.id).map(booking =>
    [booking.id, new Set(booking.places.map(place => place.id))])) : null;
  const groups = new Map();
  for (const entry of x) {
    const bookingId = entry.bookingId || entry.id;
    if (!groups.has(bookingId)) groups.set(bookingId, { guest: entry.guest, tickets: new Map() });
    const group = groups.get(bookingId);
    for (const ticket of seatInvitations(entry)) group.tickets.set(ticket.places[0]?.id || ticket.id, ticket);
  }
  const active = [];
  for (const [id, group] of groups) {
    const saved = [...group.tickets.values()].sort((first, second) => comparePlaces(first.places[0], second.places[0]));
    if (!saved.length) continue;
    const tickets = available ? saved.filter(ticket =>
      ticket.places.every(place => available.get(id)?.has(place.id))) : saved;
    if (!tickets.length) {
      if (available?.has(id)) {
        const row = d("article", "saved-ticket");
        const details = savedBookingDetails(group.guest, []);
        details.append(d("p", "saved-booking-places", "Приглашения на сохранённые места отменены. Оставшиеся приглашения можно запросить на почту."));
        row.append(details);
        active.push(row);
        continue;
      }
      continue;
    }
    const row = d("article", "saved-ticket");
    const details = savedBookingDetails(group.guest, tickets);
    const actions = d("div", "saved-ticket-actions");
    if (saved.length > tickets.length) {
      const count = saved.length - tickets.length;
      const unit = { one: "место", few: "места", many: "мест", other: "места" }[savedSeatCount.select(count)];
      details.append(d("small", "booking-cancelled", "Отменено: " + count + " " + unit));
    }
    const open = d("button", "gold-button saved-ticket-open", "Открыть");
    open.type = "button";
    open.setAttribute("aria-label", tickets.length === 1 ? "Открыть приглашение" : "Открыть приглашения");
    open.addEventListener("click", () => {
      if (tickets.length === 1) {
        try {
          openLocalInvitation(tickets[0], a || demoInvitationEvent, A());
          return;
        } catch {
          ct.close();
          Et(group, tickets, true);
          systemMessage(o("#ticket-save-error"), "error", "Не удалось открыть приглашение",
            "Попробуйте ещё раз или скачайте PDF.");
          return;
        }
      }
      ct.close();
      Et(group, tickets, true);
    });
    actions.append(open);
    if (A() && a) {
      if (et()) {
        const cancel = d("button", "saved-booking-cancel", "Отменить");
        cancel.type = "button";
        cancel.setAttribute("aria-label", tickets.length === 1 ? "Отменить приглашение" : "Отменить приглашения");
        cancel.addEventListener("click", () => {
          if (invitationEmail.get(id)) {
            showSavedView("verify", { selection: { id, guest: group.guest, tickets } });
          } else {
            showSavedView("form", { bookingId: id });
          }
        });
        actions.append(cancel);
      } else {
        const contact = d("a", "quiet-button", "Связаться с организатором");
        contact.href = "./contacts.html?event=" + encodeURIComponent(a.id);
        actions.append(contact);
      }
    }
    row.append(details, actions);
    active.push(row);
  }
  ht.replaceChildren(...active);
}
async function renderSavedBookings() {
  const verified = A() && a ? await refreshServerSeats(a.id).then(() => true, () => false) : false;
  renderSavedBookingList(verified);
  let notice = document.querySelector("#saved-offline-notice");
  if (!notice) {
    notice = d("p", "system-message");
    notice.id = "saved-offline-notice";
    notice.setAttribute("role", "status");
    ht.before(notice);
  }
  notice.hidden = !A() || !a || verified;
  if (!notice.hidden) systemMessage(notice, "warning", "Не удалось проверить актуальность приглашений", "Показаны сохранённые на устройстве данные. Проверьте подключение к интернету и откройте список снова.");
}
async function openSavedDialog(recover = false) {
  if (ct.open || lt.disabled) return;
  lt.disabled = true;
  try {
    await renderSavedBookings();
    showSavedView(recover && A() && ht.childElementCount ? "form" : "list", { focus: false });
    ct.showModal();
    if (recover && !savedRecovery.hidden) o("#recover-email").focus();
  } finally { lt.disabled = false; }
}
lt.addEventListener("click", () => openSavedDialog());
closedTicketsButton.addEventListener("click", () => openSavedDialog());
closedTicketsButton.disabled = false;
lt.addEventListener("kruzheva:open-saved-tickets", event => {
  event.preventDefault();
  openSavedDialog(event.detail.recovery);
});
ct.addEventListener("close", () => { if (!ct.open) savedViewVersion += 1; });
addEventListener("focus", async () => {
  if (!ct.open || !A() || !a || savedView !== "list") return;
  const hadSaved = ht.childElementCount > 0;
  await renderSavedBookings();
  if (ct.open && savedView === "list" && hadSaved !== (ht.childElementCount > 0)) {
    showSavedView("list", { focus: false });
  }
});
if (location.hash === "#my-tickets" || location.hash === "#recover-ticket") {
  const recover = location.hash === "#recover-ticket";
  history.replaceState(history.state, "", location.pathname + location.search);
  openSavedDialog(recover);
}
o(".close-saved-tickets").addEventListener("click", () => ct.close());
_.addEventListener("submit", async event => {
  event.preventDefault();
  if (!ct.open || savedRecovery.hidden || !et() || recoveryButton.disabled || recoveryPending) return;
  const bookingId = cancellationBookingId;
  const version = savedViewVersion;
  const email = o("#recover-email").value.trim();
  const trap = o("#recover-website").value;
  recoveryError.textContent = "";
  recoveryPending = true;
  recoveryButton.disabled = true;
  try {
    if (bookingId) {
      const response = await fetch("/api/bookings/cancellation-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: a.id, bookingId, email, trap }),
      });
      const result = await response.json().catch(() => null);
      if (response.status === 429 && Number(result?.retryAfter) > 0) {
        cancellationBlockedUntil = Date.now() + Number(result.retryAfter) * 1000;
        if (ct.open && version === savedViewVersion) refreshRecoveryLimit();
        return;
      }
      if (!response.ok || !result?.ok) throw new Error(result?.error || "Не удалось запросить ссылку для отмены.");
    } else {
      const response = await fetch("/api/tickets/recovery", {
        method: "POST",
        signal: AbortSignal.timeout(45000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: a.id, email, trap }),
      });
      const result = await response.json().catch(() => null);
      if (response.status === 429 && Number(result?.retryAfter) > 0) {
        recoveryBlockedUntil = Date.now() + Number(result.retryAfter) * 1000;
        if (ct.open && version === savedViewVersion) refreshRecoveryLimit();
        return;
      }
      if (!response.ok || !result?.requestId) throw new Error(result?.error || "Не удалось запросить код.");
      if (!ct.open || version !== savedViewVersion) return;
      ct.close();
      invitationEmail.openRecovery({ ...result, email }, async bookings => {
        const merged = new Map(x.map(ticket => [ticket.id, ticket]));
        for (const ticket of bookings) merged.set(ticket.id, ticket);
        x = [...merged.values()];
        // Show the full verified result; limit what this device retains after leaving the page.
        try { localStorage.setItem(rt, JSON.stringify(x.slice(0, 40))); } catch {}
        await renderSavedBookings();
        if (!k.open) return;
        k.close();
        showSavedView(bookings.length === 0 ? "not-found" : "list", { focus: false });
        ct.showModal();
        savedTitle.focus();
      });
      return;
    }
    if (!ct.open || version !== savedViewVersion) return;
    systemMessage(savedMailResult, "info", systemCopy.checkMail,
      bookingId ? systemCopy.cancellation : systemCopy.recovery, systemCopy.spam);
    showSavedView("sent");
  } catch (failure) {
    if (ct.open && version === savedViewVersion) {
      const detail = failure instanceof TypeError || failure.name === "TimeoutError" ? "" : failure.message;
      systemMessage(recoveryError, "error", "Не удалось запросить письмо", detail || systemCopy.retry);
    }
  } finally {
    recoveryPending = false;
    if (version === savedViewVersion) recoveryButton.disabled = !et() || (bookingId ? cancellationBlockedUntil : recoveryBlockedUntil) > Date.now();
  }
});
ot.addEventListener("submit",async t=>{if(t.preventDefault(),U.disabled||bookingClosed)return;const e=o("#guest-consent");if(!e.reportValidity())return;if(o("#guest-website").value||Date.now()-xt<1200){bookingNotice("Оформление пока недоступно. Подождите несколько секунд и попробуйте ещё раз.", "warning");return}let n=[];try{n=JSON.parse(localStorage.getItem(mt)||"[]").filter(r=>Date.now()-r<6e5)}catch{}if(n.length>=6){bookingNotice("Слишком много попыток оформления. Попробуйте позже.", "warning");return}const s=[V,D,tt].map(r=>r.value.trim());for(let r=0;r<s.length;r++)if(s[r]&&!/^[\p{L}][\p{L} '-]{1,49}$/u.test(s[r])){const B=[V,D,tt][r];B.setCustomValidity("Укажите имя буквами."),B.reportValidity();return}const[i,c,u]=s;if(!i||!c){(i?D:V).reportValidity();return}const m=s.filter(Boolean).join(" "),f=formatGuestPhone(G.value),p=H.value.trim();G.value=f;const phoneDigits=f.replace(/\D/g,"");if(!/^\+?[0-9 ()-]{10,35}$/.test(f)||!/^\d{10,15}$/.test(phoneDigits)||(f.startsWith("+7")&&phoneDigits.length!==11)){G.setCustomValidity("Проверьте номер телефона."),G.reportValidity();return}if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p)){H.setCustomValidity("Проверьте адрес электронной почты."),H.reportValidity();return}const h=l.size;if(W(),l.size!==h||h===0){updateBookingSummary(),bookingNotice("Место уже недоступно. Выберите другое", "warning");return}let g;try{g=Kt(m,[...l.values()].sort(comparePlaces)),Object.assign(g,{lastName:i,firstName:c,middleName:u,phone:f,email:p}),g.consent=e.checked,g.trap=o("#guest-website").value}catch{bookingNotice("Не удалось подготовить приглашения. Попробуйте ещё раз.");return}if(a){
  U.disabled = true;
  bookingInProgress = true;
  try {
    if (serverCheckout) {
      if (checkoutAccess) {
        const previous = await checkoutAction(checkoutAccess, "status");
        if (previous.result !== "expired") {
          showCheckout(previous, checkoutAccess);
          return;
        }
        clearCheckout();
      }
      const token = Array.from(crypto.getRandomValues(new Uint8Array(32)),
        byte => byte.toString(16).padStart(2, "0")).join("");
      const access = { id: g.id, token };
      rememberCheckout(access);
      checkoutSeats = new Set(g.places.map(place => place.id));
      const layout = JSON.stringify([a.venue.id, a.venue.sections.map(section =>
        [section.key, section.name, section.rowLayout || [section.rows, section.width, section.aisle]])]);
      const { id, lastName, firstName, middleName, phone, email } = g;
      const ticket = { id, lastName, firstName, middleName, phone, email, emailVerificationToken: token,
        places: g.places.map(place => ({ id: place.id })) };
      const data = await checkoutRequest("/api/bookings", { eventId: a.id, layout, ticket, consent: g.consent, consentVersion: '1.0' });
      if (["pending", "saved", "expired", "closed"].includes(data.result)) {
        showCheckout(data, access);
      } else {
        clearCheckout();
        for (const place of data.conflicts || []) if (l.has(place)) Q(l.get(place));
        updateBookingSummary();
        bookingNotice(data.result === "taken" ? "Место уже недоступно. Выберите другое"
          : data.result === "limit" ? "Слишком много попыток. Попробуйте позже."
          : "Схема зала изменилась. Обновите страницу.", "warning");
        if (!l.size) {
          Ht("Место уже недоступно. Выберите другое");
          k.close();
        }
        Y(a.id).catch(() => {});
      }
      return;
    }
    const result = await Ot(a, g);
    if (result !== "saved") {
      W();
      updateBookingSummary();
      bookingNotice("Некоторые места недоступны. Выберите другие места на схеме.", "warning");
      return;
    }
  } catch (error) {
    bookingNotice(error instanceof TypeError ? systemCopy.retry : error.message);
    return;
  } finally {
    bookingInProgress = false;
    U.disabled = false;
  }
}else{for(const r of g.places)S.add(r.id);try{localStorage.setItem(it,JSON.stringify([...S]))}catch{}}Wt(g);try{localStorage.setItem(mt,JSON.stringify([...n,Date.now()]))}catch{}for(const r of g.places)S.add(r.id),l.has(r.id)?Q(r):O(r);Et(g)});async function restoreCheckout() {
  if (!serverCheckout) return;
  let access;
  try { access = JSON.parse(sessionStorage.getItem(checkoutKey)); } catch {}
  if (!access?.id || !access?.token) return;
  rememberCheckout(access);
  bookingInProgress = true;
  F();
  try {
    const data = await checkoutAction(access, "status");
    showCheckout(data, access);
  } catch {
    Ht("Не удалось проверить оформление. Проверьте подключение и обновите страницу.");
  } finally {
    bookingInProgress = false;
    F();
  }
}
if (!$ && a) {
  watchHallEvent(a);
  if (serverCheckout) addEventListener("kruzheva:data-updated", () => watchHallEvent(findPublishedEvent(a.id)));
} else {
  mountSeatMap();
  F();
}
restoreCheckout();
const demoInvitationEvent = {
  id: "demo",
  title: "Кружева",
  date: "2000-05-17",
  time: "17:00",
  venue: { name: "ЦКК «Патриот»" },
};

function preparePdfDownload(tickets) {
  const button = o("#ticket-download-pdf");
  const link = o("#ticket-pdf-ready");
  const error = o("#ticket-save-error");
  const label = tickets.length === 1 ? "Скачать приглашение" : "Скачать все приглашения";
  const previousUrl = link.getAttribute("href");
  if (previousUrl) {
    link.removeAttribute("href");
    setTimeout(() => URL.revokeObjectURL(previousUrl), 30000);
  }
  link.hidden = true;
  button.hidden = button.disabled = false;
  button.textContent = label;
  button.removeAttribute("aria-busy");

  async function download() {
    if (button.disabled) return;
    error.hidden = true;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = "Подготавливаем файл…";
    try {
      const { buildInvitationPdf } = await import("./invitation-pdf.js?v=entry-copy");
      const file = await buildInvitationPdf(tickets, a || demoInvitationEvent);
      if (button.onclick !== download || !k.open) return;
      link.href = URL.createObjectURL(file);
      link.download = tickets.length === 1 ? "kruzheva-invitation.pdf" : "kruzheva-invitations.pdf";
      link.textContent = label;
      link.hidden = false;
      button.hidden = true;
      if (!o("#ticket-seat-view").hidden) {
        link.focus({ preventScroll: true });
        link.click();
      }
    } catch {
      if (button.onclick === download && k.open) systemMessage(error, "error", "Не удалось скачать приглашения",
        "Попробуйте ещё раз. Отдельное приглашение можно открыть и скачать как изображение.");
    } finally {
      if (button.onclick === download) {
        button.disabled = false;
        button.removeAttribute("aria-busy");
        button.textContent = label;
      }
    }
  }
  button.onclick = download;
}

if(!$)document.querySelector("#nav-tickets-link")?.addEventListener("click",event=>{event.preventDefault();document.querySelector("#open-saved-tickets")?.click()});
