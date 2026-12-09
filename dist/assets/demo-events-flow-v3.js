import { eventFontData, eventPosterData, vkContactUrl } from "./event-content-policy.js";
const shortBookingLabel = (label) => !label || label === "Выбрать места в зале" ? "Выбрать места" : label;
export function homeEventId(workspace) {
  return workspace.activeEventId === null
    ? null
    : workspace.events.find(event => event.id === workspace.activeEventId && event.published)?.id
      ?? workspace.events.find(event => event.published)?.id
      ?? null
}
import { setEventPhone } from "./event-phone.js";
import { DEFAULT_EVENT_TIME_ZONE, getEventStatus, getEventTiming } from "./event-status.js";
export let eventTimeZone = DEFAULT_EVENT_TIME_ZONE;
let archivedTotals = Object.create(null);
function readArchivedTotals(data) {
  archivedTotals = Object.create(null);
  for (const [id, row] of Object.entries(data?.archivedEventTotals || {})) {
    if (Number.isSafeInteger(row?.reservations) && row.reservations >= 0 && Number.isSafeInteger(row?.invitations) && row.invitations >= 0) archivedTotals[id] = { reservations: row.reservations, invitations: row.invitations };
  }
}
export function archivedCounts(id) { return archivedTotals[id] || { reservations: 0, invitations: 0 }; }
const I={id:"gubernatorsky",name:"Дворец «Губернаторский»",address:"Ульяновск, ул. Дворцовая, 2/13",sections:[{key:"G1",name:"Партер · ряды 1–11",rows:11,width:46,aisle:!1,rowLayout:Array.from({length:11},(e,t)=>({label:String(t+1),groups:[13+t,13+t]}))},{key:"G2",name:"Партер · ряды 12–30",rows:20,width:45,aisle:!1,rowLayout:[[12,10,13,10],[13,15,15,15],[14,15,15,15],[15,14,15,14],[16,14,15,14],[17,14,15,14],[18,13,16,13],[19,13,16,13],[20,13,17,13],[21,13,18,13],[22,12,18,12],[23,12,18,12],[24,12,18,12],[25,12,18,12],[26,11,18,11],["Литер",0,18,0],[27,11,0,11],[28,11,0,11],[29,10,0,10],[30,8,0,8]].map(([e,...t])=>({label:String(e),groups:t}))},{key:"GL",name:"Ложа",rows:2,width:18,aisle:!1,rowLayout:[{label:"1",groups:[16]},{label:"2",groups:[18]}]}]},J={id:"patriot-afisha",name:"Центр «Патриот»",address:"Ульяновск, просп. 50-летия ВЛКСМ, 15",sections:[{key:"PA1",name:"Партер · ряды 1–7",rows:7,width:27,aisle:!1,rowLayout:Array.from({length:7},(e,t)=>({label:String(t+1),groups:[27]}))},{key:"PA2",name:"Партер · ряды 8–17",rows:10,width:28,aisle:!1,rowLayout:Array.from({length:10},(e,t)=>({label:String(t+8),groups:[t===9?26:28]}))},{key:"PAB",name:"Балкон",rows:6,width:34,aisle:!1,rowLayout:[...Array.from({length:5},(e,t)=>({label:String(t+18),groups:[7,15,7]})),{label:"23",groups:[34]}]}]},$=[I,J];function A(e){return e.groups.reduce((t,o)=>t+o,0)}function Y(e){return e.rowLayout?.length?Math.max(...e.rowLayout.map(A)):e.width}function ee(e){const t=e.filter(n=>n.groups.length>1);if(!t.length)return[];const o=Math.max(...t.map(n=>n.groups.length));return Array.from({length:o},(n,s)=>Math.max(...t.map(a=>a.groups[s]||0)))}function te(e){return e?.map(({label:t,groups:o})=>t+": "+o.join(" + ")).join(`
`)||""}function oe(e){const t=e.trim();if(!t)return[];const o=new Set,n=t.split(/\r?\n/).filter(s=>s.trim());if(n.length>40)throw new Error("В одном секторе можно задать до 40 рядов.");return n.map((s,a)=>{const c=/^\s*([\p{L}\p{N} -]{1,12})\s*:\s*(\d{1,2}(?:\s*\+\s*\d{1,2}){0,2})\s*$/u.exec(s),r=c?.[1].trim(),i=c?.[2].split("+").map(Number);if(!r||o.has(r)||i.some(l=>l>40)||i.every(l=>l===0))throw new Error("Проверьте схему: строка "+(a+1)+". Пример: 1: 12 + 12.");return o.add(r),{label:r,groups:i}})}const B=""+new URL("dancers-d1a2jxRQ.webp",import.meta.url).href,O=""+new URL("ensemble-logo-BrhCCwR8.webp",import.meta.url).href,D={background:"#0e122b",accent:"#e5c47b",text:"#fff9ee",muted:"#e3dce9",poster:"",eyebrow:"Отчётный концерт",subtitle:"хореографического отделения и народного коллектива ансамбля танца",headline:"Кружева",school:"Губернаторской детской школы искусств",buttonText:"Выбрать места",font:"classic",fontData:"",fontName:"",headlineSize:100,eyebrowSize:100,subtitleSize:100,schoolSize:100,buttonSize:100,descriptionSize:100,layout:"left",photoPosition:60,shade:70,ornaments:!0,facts:!0};function W(e={}){const t=e.copySize??100;return{...D,...e,eyebrowSize:e.eyebrowSize??t,subtitleSize:e.subtitleSize??t,schoolSize:e.schoolSize??t,buttonSize:e.buttonSize??t,descriptionSize:e.descriptionSize??t}}function H(e={}){return eventPosterData(e.poster)||B}const k=new Map;function K(e){if(!eventFontData(e))return Promise.reject(new Error("Шрифт не загружен"));if(!k.has(e)){const t="KruzhevaUpload"+(k.size+1);k.set(e,new FontFace(t,`url("${e}")`).load().then(o=>(document.fonts.add(o),t)))}return k.get(e)}function p(e){return Math.min(1.5,Math.max(.7,Number(e)/100||1))}function G(){const e=document.querySelector(".hero[data-custom] .hero-title");if(!e)return;e.style.fontSize="";const t=getComputedStyle(e),o=e.clientWidth-parseFloat(t.paddingLeft)-parseFloat(t.paddingRight);if(o<=0)return;const s=document.createElement("canvas").getContext("2d");s.font=`${t.fontStyle} ${t.fontWeight} ${t.fontSize} ${t.fontFamily}`;const a=parseFloat(t.letterSpacing)||0,c=(t.textTransform==="uppercase"?e.textContent.toUpperCase():e.textContent).split(/\s+/),r=Math.max(...c.map(i=>s.measureText(i).width+Math.max(0,i.length-1)*a));r>o*.94&&(e.style.fontSize=`${parseFloat(t.fontSize)*Math.max(.6,o*.94/r)}px`)}let L=0;function C(){const e=document.querySelector(".hero-title");if(!e)return;const t=++L;e.removeAttribute("data-font-ready"),e.style.fontSize="";const o=getComputedStyle(e),n=`${o.fontStyle} ${o.fontWeight} ${o.fontSize} ${o.fontFamily}`;document.fonts.load(n,e.textContent).catch(()=>{}).then(()=>{t===L&&(G(),e.setAttribute("data-font-ready",""))})}function ne(e){const t=W(e.theme),o=document.querySelector(".hero");if(!o)return;if(o.dataset.custom="",o.dataset.layout=t.layout,o.dataset.font=t.font,t.font==="custom"&&t.fontData){const N=o.querySelector(".hero-title");N.removeAttribute("data-font-ready"),K(t.fontData).then(V=>{o.dataset.font!=="custom"||o.querySelector(".hero-title")!==N||(o.style.setProperty("--custom-title-font",`"${V}"`),C())}).catch(()=>{o.dataset.font="classic",C()})}o.style.setProperty("--design-bg",t.background),o.style.setProperty("--design-accent",t.accent),o.style.setProperty("--design-text",t.text),o.style.setProperty("--design-muted",t.muted),o.style.setProperty("--design-shade",Number(t.shade)/100),o.style.setProperty("--design-photo-position",Number(t.photoPosition)+"%"),o.style.setProperty("--design-title-scale",p(t.headlineSize)),o.style.setProperty("--design-eyebrow-scale",p(t.eyebrowSize)),o.style.setProperty("--design-subtitle-scale",p(t.subtitleSize)),o.style.setProperty("--design-school-scale",p(t.schoolSize)),o.style.setProperty("--design-button-scale",p(t.buttonSize)),o.style.setProperty("--design-photo",'url("'+H(t).replaceAll('"',"%22")+'")'),document.body.dataset.customEvent="",document.body.style.setProperty("--design-bg",t.background),document.body.style.setProperty("--design-accent",t.accent),document.body.style.setProperty("--design-text",t.text),document.body.style.setProperty("--design-muted",t.muted),document.body.style.setProperty("--design-description-scale",p(t.descriptionSize)),document.querySelector(".hero .brand img").src=O,document.querySelector("footer .brand img").src=O,document.querySelector(".hero .concert-type").textContent=t.eyebrow,document.querySelector(".hero .hero-subtitle").textContent=t.subtitle,document.querySelector(".hero .hero-title").textContent=t.headline||e.title,(t.font!=="custom"||!t.fontData)&&C();const n=document.querySelector(".hero .school");n.hidden=!t.school,n.lastChild.textContent=" "+t.school,document.querySelector(".hero .hero-cta").textContent=shortBookingLabel(t.buttonText),document.querySelector(".hero .hero-cta").href="./hall.html?event="+encodeURIComponent(e.id),document.querySelector("#nav-tickets-link").href="./hall.html?event="+encodeURIComponent(e.id)+"#my-tickets",document.querySelector("#hero-hall-link").href="./hall.html?event="+encodeURIComponent(e.id),document.querySelector("#hero-contact-link").href="./contacts.html?event="+encodeURIComponent(e.id),document.querySelector(".event-fact strong").textContent=e.date?new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long",timeZone:"UTC"}).format(new Date(e.date+"T12:00:00Z"))+" · "+e.time:"Дата уточняется",document.querySelectorAll(".event-fact strong")[1].textContent=e.venue.name,document.querySelector(".footer-grid > div:nth-child(2) p").textContent=e.venue.name;const s=document.querySelector(".footer-address");s.textContent=e.venue.address||"",s.hidden=!e.venue.address;const a=e.contacts||{},l=document.querySelectorAll(".footer-contact-links a");setEventPhone(document.querySelector(".hero .phone"),a.phone),setEventPhone(l[0],a.phone),l[1].href=vkContactUrl(a.ensembleVk)||"#",l[1].hidden=!vkContactUrl(a.ensembleVk),l[2].href=vkContactUrl(a.venueVk)||"#",l[2].hidden=!vkContactUrl(a.venueVk),document.querySelector(".ornament-layer").hidden=!t.ornaments,document.querySelector(".event-facts").hidden=!t.facts;const S=document.querySelector("#event-description-section");S.hidden=!e.description,document.querySelector("#event-description").textContent=e.description||"",document.title=e.title+" — Кружева"}const E="kruzheva-admin-demo-v1",_=D;let u=!1,R=!1,j=!1,g,y=0,m={},f={};async function d(e,t="GET",o,signal){const n=await fetch(e,{method:t,credentials:"same-origin",headers:o?{"Content-Type":"application/json"}:{},body:o?JSON.stringify(o):void 0,cache:"no-store",signal}),s=await n.json().catch(()=>({}));if(!n.ok)throw Object.assign(new Error(s.error||"Нет связи с сервером."),{status:n.status,code:s.code});return s}function re(){return u}function se(){return u&&R}async function ae() {
  const request = (path) => fetch(path, { cache: "no-store", signal: AbortSignal.timeout(12000) });
  const isJson = (response) => response.headers.get("content-type")?.toLowerCase().includes("application/json");
  const unavailable = () => new Error("Сервер данных недоступен. Попробуйте обновить страницу позже.");
  // The viewed label is independent of permission to fall back to local demo data.
  const labelDemo = () => document.querySelectorAll("[data-public-site-label]").forEach(node => {
    node.textContent = "Демо-сайт оформления приглашений";
  });
  const marker = request("/server-mode.json")
    .then(async response => response.ok && isJson(response) ? await response.json() : null)
    .catch(() => null);
  const query = new URLSearchParams(location.search);
  const event = query.get("event");
  const isPublicHall = Boolean(document.getElementById("seat-plan")) && !query.get("venue");
  const scope = isPublicHall ? "?occupancy=hall" + (event ? "&event=" + encodeURIComponent(event) : "") : "";
  const response = await request("/api/public" + scope);
  if (response.status === 404 && (await marker)?.server === false) {
    labelDemo();
    return false;
  }
  if (!response.ok || !isJson(response)) throw unavailable();
  const state = await response.json().catch(() => null);
  const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (!Array.isArray(state?.workspace?.events) || !Array.isArray(state.workspace.venues)
    || !isRecord(state.reservations) || !isRecord(state.blocks)) throw unavailable();
  eventTimeZone = state.eventTimeZone || DEFAULT_EVENT_TIME_ZONE;
  void marker.then(config => {
    if (config?.server === true && config.demo === true) labelDemo();
  });
  u = true;
  R = state.mailEnabled === true;
  g = state.workspace;
  y = state.revision;
  m = state.reservations;
  f = state.blocks;
  return true;
}
async function Z(){if(!u)return!0;try{const e=await d("/api/admin/state");readArchivedTotals(e);return eventTimeZone=e.eventTimeZone||eventTimeZone,j=!0,g=e.workspace,y=e.revision,m=e.reservations,f=e.blocks,!0}catch(e){if(e.status===401)return!1;throw e}}async function ie(e){return await d("/api/login","POST",{password:e}),Z()}const seatRequests = new Map();
const timingReceipts = new WeakMap();
export function timingReceipt(timing) { return timingReceipts.get(timing); }
async function w(e) {
  if (!u) return;
  if (j) {
    const data = await d("/api/admin/occupancy");
    readArchivedTotals(data);
    m = data.reservations;
    f = data.blocks;
  } else if (e) {
    const request = {};
    seatRequests.set(e, request);
    request.promise = (async () => {
      const data = await d("/api/public/seats?event=" + encodeURIComponent(e), "GET", undefined, AbortSignal.timeout(8000));
      const latest = seatRequests.get(e);
      // A slow poll must not undo the newer read made after a checkout or cancellation.
      if (latest !== request) return latest.promise;
      if (data.eventId !== e || !Array.isArray(data.reservations) || !Array.isArray(data.blocks)) {
        throw new Error("Состояние мест недоступно.");
      }
      m[e] = data.reservations;
      f[e] = data.blocks;
      const published = g.events.find(event => event.id === e)?.published;
      if (published && data.timing && typeof data.timing === "object") {
        timingReceipts.set(data.timing, performance.now());
        published.timing = data.timing;
      }
      dispatchEvent(new Event("kruzheva:data-updated"));
    })();
    return request.promise;
  } else {
    const data = await d("/api/public");
    g = data.workspace;
    y = data.revision;
    m = data.reservations;
    f = data.blocks;
  }
  dispatchEvent(new Event("kruzheva:data-updated"));
}function ce(){const e=q();return{format:"kruzheva-backup-v1",workspace:e,bookings:Object.fromEntries(e.events.map(t=>[t.id,z(t.id)])),blocks:Object.fromEntries(e.events.map(t=>[t.id,x(t.id)]))}}function backupCounts(data) {
  const groups = value => value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every(Array.isArray);
  if(data?.format!=="kruzheva-backup-v1" || !Array.isArray(data.workspace?.events) ||
     !Array.isArray(data.workspace?.venues) || !data.workspace.events.length || !data.workspace.venues.length ||
     !groups(data.bookings) || !groups(data.blocks)) {
    throw new Error("Этот файл не подходит для импорта в «Кружева». Используйте JSON из экспорта.");
  }
  const bookings = Object.values(data.bookings).flat();
  if(bookings.some(record => !Array.isArray(record?.places))) throw new Error("Проверьте брони в файле JSON.");
  return {
    events: data.workspace.events.length, venues: data.workspace.venues.length, bookings: bookings.length,
    seats: bookings.reduce((n, record) => n + record.places.length, 0), blocks: Object.values(data.blocks).flat().length
  };
}
export async function previewBackup(data) {
  const after = backupCounts(data);
  if(u) return d("/api/admin/import?preview=1", "POST", data);
  const current = ce();
  const before = backupCounts(current);
  if(before.bookings) throw new Error("Импорт не выполнен: в этом браузере уже есть оформленные приглашения.");
  return { before, after, localState: JSON.stringify(current) };
}
async function le(data, preview) {
  backupCounts(data);
  if(u) {
    const result = await d("/api/admin/import", "POST", {...data, previewToken: preview?.token});
    g=result.workspace,y=result.revision,m=result.reservations,f=result.blocks;
    readArchivedTotals(result);
  } else {
    if(preview?.localState !== JSON.stringify(ce())) throw new Error("Данные изменились. Выберите JSON заново.");
    localStorage.setItem(E, JSON.stringify(data.workspace));
    for(const [eventId, records] of Object.entries(data.bookings)) localStorage.setItem(b(eventId), JSON.stringify(records));
    for(const [eventId, records] of Object.entries(data.blocks)) localStorage.setItem(v(eventId), JSON.stringify(records));
  }
}
export function publicEventContacts(event){const contacts=F(event);return {...contacts,venueVk:vkContactUrl(contacts.venueVk),ensembleVk:vkContactUrl(contacts.ensembleVk)}}const T={phone:"",venueVk:"https://vk.com/club170417952",ensembleVk:"https://vk.ru/kruzheva73"};function F(e){return{...T,venueVk:e?.venueId==="patriot"||e?.venue?.id==="patriot"?T.venueVk:"",...e?.contacts}}function ue(e=q()){return U(homeEventId(e))}const M={id:"patriot",name:"ЦКК «Патриот»",address:"",sections:[{key:"P",name:"Партер",rows:10,width:16,aisle:!0},{key:"A",name:"Амфитеатр",rows:4,width:18,aisle:!0}]};function Q(e,t){return{id:crypto.randomUUID(),title:t?t.title:"",description:t?.description||"",date:"",time:t?.time||"",venueId:t?.venueId||e,contacts:t?F(t):{phone:"",venueVk:"",ensembleVk:""},theme:{..._,...t?.theme},published:null}}const X={...Q(M.id),id:"kruzheva-template",title:"Отчётный концерт «Кружева»",description:"Отчётный концерт хореографического отделения и ансамбля танца «Кружева» Губернаторской детской школы искусств.",time:"17:00"};function q(){if(u)return structuredClone(g);const e=localStorage.getItem(E),t=e?JSON.parse(e):{venues:[M],events:[X]};for(const o of $)!t.removedVenueIds?.includes(o.id)&&!t.venues.some(n=>n.id===o.id)&&t.venues.push(o);return t}async function de(e){if(u){const t=await d("/api/admin/workspace","PUT",{workspace:e,revision:y});g=t.workspace,y=t.revision;return}localStorage.setItem(E,JSON.stringify(e))}function U(e){return q().events.find(t=>t.id===e)?.published}function me(e){return e.date?new Intl.DateTimeFormat("ru-RU",{dateStyle:"long",timeZone:"UTC"}).format(new Date(e.date+"T12:00:00Z"))+" в "+e.time:"Дата уточняется"}function fe(e,t){const{id:o,title:n,description:s,date:a,time:c,theme:r}=e;return{id:o,title:n,description:s,date:a,time:c,endDate:e.endDate||"",endTime:e.endTime||"",bookingClosed:e.bookingClosed===true,theme:r,venue:t,contacts:F(e)}}function pe(e){return e.sections.reduce((t,o)=>t+(o.rowLayout?.length?o.rowLayout.reduce((n,s)=>n+A(s),0):o.rows*o.width),0)}function h(e){return JSON.stringify([e.id,e.sections.map(t=>[t.key,t.name,t.rowLayout||[t.rows,t.width,t.aisle]])])}function b(e){return"kruzheva-admin-demo-bookings:"+e}function v(e){return"kruzheva-admin-demo-blocks:"+e}function z(e){return u?m[e]||[]:JSON.parse(localStorage.getItem(b(e))||"[]")}function x(e){return u?f[e]||[]:JSON.parse(localStorage.getItem(v(e))||"[]")}async function P(e,t){return u?t():navigator.locks?navigator.locks.request(b(e),t):t()}async function he(e,t){if(u){const{result:o,emailSent:n}=await d("/api/bookings","POST",{eventId:e.id,layout:h(e.venue),ticket:t,consent:t.consent===!0,trap:t.trap||""});return t.emailSent=n===!0,o==="saved"&&await w(e.id).catch(()=>{}),o}return P(e.id,()=>{const o=U(e.id);if(!o||h(o.venue)!==h(e.venue))return"layout";if(getEventStatus(getEventTiming(o,eventTimeZone))!=="planned")return"closed";const n=z(e.id),s=new Set(n.flatMap(r=>r.places.map(i=>i.id)));if(t.places.some(r=>s.has(r.id)))return"taken";const a=new Set(x(e.id).map(r=>r.id));if(t.places.some(r=>a.has(r.id)))return"blocked";const c=t.places.map(({id:r,section:i,row:l,number:S})=>({id:r,section:i,row:l,number:S}));return n.unshift({id:t.id,guest:t.guest,...t.lastName?{lastName:t.lastName,firstName:t.firstName,middleName:t.middleName,phone:t.phone,email:t.email}:{},places:c}),localStorage.setItem(b(e.id),JSON.stringify(n)),"saved"})}async function ye(e,t=""){return d("/api/tickets/email","POST",{email:e,trap:t})}async function ge(e,signal){return d("/api/tickets/claim","POST",{token:e},signal)}async function Se(e,t){await d("/api/admin/bookings/email","POST",{eventId:e,reservationId:t}),await w()}async function we(e,t,o){if(u){const{result:n}=await d("/api/admin/blocks","POST",{eventId:e.id,layout:h(e.venue),places:t,reason:o});return n==="saved"&&await w(),n}return P(e.id,()=>{const n=U(e.id);if(!n||h(n.venue)!==h(e.venue))return"layout";const s=new Set(z(e.id).flatMap(r=>r.places.map(i=>i.id))),a=x(e.id),c=new Set(a.map(r=>r.id));return t.some(r=>s.has(r.id)||c.has(r.id))?"taken":(a.push(...t.map(({id:r,section:i,row:l,number:S})=>({id:r,section:i,row:l,number:S,reason:o.trim()}))),localStorage.setItem(v(e.id),JSON.stringify(a)),"saved")})}async function be(e,t){if(u){await d("/api/admin/blocks","DELETE",{eventId:e,ids:t}),await w();return}return P(e,()=>{const o=x(e).filter(n=>!t.includes(n.id));localStorage.setItem(v(e),JSON.stringify(o))})}async function ke(e,t){if(u){await d("/api/admin/bookings","DELETE",{eventId:e,reservationId:t}),await w();return}return P(e,()=>{const o=z(e).filter(n=>n.id!==t);localStorage.setItem(b(e),JSON.stringify(o))})}export{h as A,fe as B,K as C,he as D,be as E,we as F,G,ne as H,U as I,C as J,ue as K,H as L,ge as M,Y as N,ye as O,re as a,ie as b,q as c,le as d,ce as e,te as f,ke as g,b as h,ae as i,w as j,F as k,Z as l,W as m,Q as n,z as o,oe as p,x as q,A as r,ee as s,se as t,Se as u,de as v,me as w,pe as x,P as y,v as z};
