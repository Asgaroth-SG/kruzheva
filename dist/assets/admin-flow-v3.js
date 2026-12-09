import { normalizeEntryListDownload, serializeReservationsCsv } from "./reservations-csv.js?v=sector-names";
import { showFormValidation, systemCopy, systemMessage, systemMessageFromText } from "./system-messages.js?v=1";
import { seatLabel, seatLocation } from "./seat-label.js";
import { eventTimeZone, homeEventId, previewBackup, archivedCounts } from "./demo-events-flow-v3.js?v=archive-1";
import { eventEndError, eventStatusLabels, formatConcertDate, getEventTiming, watchEventStatus } from "./event-status.js";

const scheduleFields = new Set(["date", "time", "endDate", "endTime"]);

function readEventSchedule(fields) {
  const date = fields.date.value;
  const endTime = fields.endTime.value;
  return {
    date,
    time: fields.time.value,
    endDate: fields.endOnAnotherDay.checked ? fields.endDate.value : endTime ? date : "",
    endTime,
  };
}

function validateEventSchedule(event, endOnAnotherDay) {
  if (endOnAnotherDay && !event.endDate) return ["endDate", "Укажите дату окончания концерта."];
  if (endOnAnotherDay && event.date && event.endDate <= event.date) {
    return ["endDate", "Выберите дату позже даты концерта."];
  }
  if (event.endDate || event.endTime) {
    if (!event.date) return ["date", "Укажите дату концерта."];
    if (!event.time) return ["time", "Укажите время начала."];
  }
  return eventEndError(event, eventTimeZone);
}

function setScheduleFieldError(name, message) {
  const field = I.elements[name];
  if (message) field.setAttribute("aria-invalid", "true");
  else field.removeAttribute("aria-invalid");
  I.querySelector('[data-error-for="' + name + '"]').textContent = message;
}

function updateScheduleFields() {
  const fields = I.elements;
  const endOnAnotherDay = fields.endOnAnotherDay.checked;
  a("#event-end-date-field").hidden = !endOnAnotherDay;
  fields.endDate.disabled = !endOnAnotherDay;
  if (!endOnAnotherDay) fields.endDate.value = fields.date.value;

  const event = readEventSchedule(fields);
  const error = event.date && event.time && event.endDate && event.endTime
    ? validateEventSchedule(event, endOnAnotherDay) : null;
  const { startsAt, endsAt } = getEventTiming(event, eventTimeZone);
  const minutes = error || endsAt === null ? 0 : Math.round((endsAt - startsAt) / 60_000);
  const hours = Math.floor(minutes / 60);
  a("#event-duration").value = minutes ? (hours ? hours + " ч " : "") + minutes % 60 + " мин" : "—";

  for (const name of scheduleFields) setScheduleFieldError(name, error?.[0] === name ? error[1] : "");
}

let stopOverviewStatus;
let stopManualBookingStatus;
function updateOverviewStatus(event) {
  stopOverviewStatus?.();
  const badge = a("#overview-status");
  if (event) {
    stopOverviewStatus = watchEventStatus(getEventTiming(event, eventTimeZone), status => {
      badge.textContent = eventStatusLabels[status];
    });
  } else badge.textContent = "Черновик";
}

function updateManualBookingStatus(event) {
  stopManualBookingStatus?.();
  const form = a("#manual-booking-form");
  const message = a("#manual-booking-status");
  if (event) {
    stopManualBookingStatus = watchEventStatus(getEventTiming(event, eventTimeZone), status => {
      form.hidden = status !== "planned";
      message.hidden = status === "planned";
      message.textContent = eventStatusLabels[status];
    });
  } else {
    form.hidden = false;
    message.hidden = true;
  }
}

function openCancelInvitation(reservation) {
  const { guest, id, places } = reservation;
  const count = places.length;
  const one = count === 1;
  const plural = new Intl.PluralRules("ru").select(count);
  const unit = { one: "приглашение", few: "приглашения", many: "приглашений", other: "приглашения" }[plural];
  const list = a("#cancel-invitation-seats");
  const rows = new Map();
  for (const place of places) {
    const location = seatLocation(place);
    if (!rows.has(location)) rows.set(location, []);
    rows.get(location).push(place.number);
  }
  const format = new Intl.ListFormat("ru");
  list.replaceChildren(...Array.from(rows, ([location, numbers]) => {
    const seats = format.format(numbers.sort((first, second) => first - second).map(String));
    return k("li", "", `${location} · ${numbers.length === 1 ? "место" : "места"} ${seats}`);
  }));
  a("#cancel-invitation-guest").textContent = guest || "Гость не указан";
  a("#cancel-invitation-title").textContent = one ? "Отменить приглашение?" : `Отменить ${count} ${unit}?`;
  a("#cancel-invitation-copy").textContent = one
    ? "Приглашение перестанет действовать. Место снова станет доступно зрителям."
    : "Приглашения перестанут действовать. Места снова станут доступны зрителям.";
  Re = { eventId: q.value, reservationId: id };
  Le.returnValue = "back";
  Le.showModal();
}

import"./modulepreload-polyfill-B5Qt9EMX.js";/* empty css              *//* empty css                  */import{$ as a}from"./ui-CaFGTS1W.js";import{s as St,p as Qe,f as Et,r as xt,i as Lt,a as oe,l as Ct,c as ke,e as It,d as Mt,g as Dt,h as Ze,j as Vt,k as Xe,m as Ye,n as et,o as Y,q as pe,t as Rt,u as Ot,v as qt,w as Be,x as Q,y as tt,z as zt,A as Ke,B as Pt,C as Ft,D as Bt,E as Tt,F as Ut}from"./demo-events-flow-v3.js?v=archive-1";function x(e,n,t){const o=document.createElement(e);return n&&(o.className=n),t&&(o.textContent=t),o}function j(e,n,t="button button-quiet"){const o=x("button",t,e);return o.type="button",o.addEventListener("click",n),o}function ie(e,n,t,o={}){const s=x("label","field",e),r=x("input");return r.value=n,o.max?(r.type="number",r.min=o.min??1,r.max=o.max,r.inputMode="numeric"):r.maxLength=o.length??35,r.addEventListener("input",()=>t(o.max?r.valueAsNumber:r.value)),s.append(r),s}function Ve(e){if(e.rowLayout)return e.rowLayout;const n=Math.min(30,Math.max(0,e.width||0)),t=Math.ceil(n/2),o=e.aisle&&n>1?[t,n-t]:[n];return Array.from({length:Math.min(30,Math.max(0,e.rows||0))},(s,r)=>({label:String(r+1),groups:[...o]}))}function Se(e){return Ve(e).reduce((n,t)=>n+t.groups.reduce((o,s)=>o+Math.max(0,Math.min(40,s||0)),0),0)}function jt(e){return e.map((n,t)=>{const o=n.name.trim(),s=o?"Сектор «"+o+"». ":"Сектор "+(t+1)+". ";try{if(!o)throw new Error("Введите название.");if(n.rowLayout){if(n.rowLayout.some(u=>u.groups.some(l=>!Number.isInteger(l))))throw new Error("Укажите количество мест в каждом блоке.");const r=Qe(Et(n.rowLayout));if(!r.length)throw new Error("Добавьте ряд.");return{...n,name:o,rowLayout:r,rows:r.length,width:Math.max(...r.map(xt))}}if(![n.rows,n.width].every(r=>Number.isInteger(r)&&r>=1&&r<=30))throw new Error("Для одинаковых рядов укажите количество рядов и мест от 1 до 30.");return{...n,name:o}}catch(r){throw new Error(s+r.message)}})}function Wt({list:e,content:n,add:t,preview:o,previewToggle:s,previewHeading:r,onChange:u}){let l=[],v,w=!1,b,p="",M=0;const S=()=>l.find(i=>i.key===v),D=i=>Math.max(0,Math.min(40,i||0));function c(){e.replaceChildren(...l.map((i,m)=>{const d=j("",()=>{v=i.key,p="",Ie(),e.children[m]?.focus()},"layout-sector-tab");return d.setAttribute("aria-pressed",String(i.key===v)),d.append(x("strong","",i.name||"Сектор "+(m+1)),x("small","","Мест: "+Se(i))),d})),t.disabled=l.length>=8}function y(){if(!S())return;s.setAttribute("aria-pressed",String(w)),s.textContent=w?"Показать сектор":"Показать весь зал",r.textContent=w?"Весь зал · "+l.reduce((total,sector)=>total+Se(sector),0)+" мест":(S().name||"Выбранный сектор")+" · "+Se(S())+" мест";const i=x("div","layout-diagram"),m=(w?l:[S()]).map(f=>{const E=Ve(f);return{name:f.name,rows:E,bands:St(E)}}),d=Math.max(1,...m.flatMap(({rows:f,bands:E})=>f.map(({groups:A})=>(A.length>1?E:A).reduce((R,z)=>R+D(z),0)))),h=(o.clientWidth||280)-60;i.style.setProperty("--preview-place",Math.min(7,Math.max(3,Math.floor(h/d)))+"px"),i.append(x("div","layout-stage","Сцена"));for(const f of m){const E=x("div","layout-area");w&&E.append(x("h4","",f.name||"Сектор"));for(const A of w?f.rows:f.rows.slice(0,7)){const R=x("div","layout-map-row");R.append(x("span","layout-map-label",A.label||"—"));const z=A.groups.length>1?f.bands:A.groups;R.classList.toggle("layout-map-divided",z.length>1);for(const[K,W]of z.entries()){const O=x("span","layout-map-band"),ee=x("span","layout-map-seats");O.style.setProperty("--band",String(D(W))),ee.style.setProperty("--seats",String(D(A.groups[K]))),O.append(ee),R.append(O)}E.append(R)}i.append(E)}o.replaceChildren(i);const note=document.querySelector("#venue-preview-note");if(note)note.textContent=w?"Обзор всех секторов. Выберите сектор слева, чтобы рассмотреть ряды.":S().rowLayout?.length>7||(!S().rowLayout&&S().rows>7)?"Показаны первые 7 рядов из "+Ve(S()).length+". Остальные ряды доступны в полной схеме.":"Показаны все ряды выбранного сектора."}function V(){for(const[i,m]of l.entries()){const d=e.children[i];d&&(d.querySelector("strong").textContent=m.name||"Сектор "+(i+1),d.querySelector("small").textContent="Мест: "+Se(m))}y(),u()}function C(i,m){p=i,Ie(),u(),m&&n.querySelector(m)?.focus()}function be(i){const m=l.findIndex(f=>f.key===v),d=m+i;if(d<0||d>=l.length)return;const[h]=l.splice(m,1);l.splice(d,0,h),C("Порядок секторов изменён.",".layout-sector-name input")}function G(){if(l.length===1)return;const i=l.findIndex(d=>d.key===v),[m]=l.splice(i,1);b={sector:m,index:i},v=l[Math.min(i,l.length-1)].key,C("Сектор убран.",".layout-undo")}function B(){if(b){if(b.sector&&l.length<8)l.splice(b.index,0,b.sector),v=b.sector.key;else if(b.row){const i=l.find(f=>f.key===b.key);if(!i?.rowLayout||i.rowLayout.length>=40)return;const{index:m,row:d}=b,h=i.rowLayout.some(f=>f.label===d.label);i.rowLayout.splice(m,0,h?{...d,label:ge(i.rowLayout)}:d),v=i.key}else return;b=void 0,C("Удаление отменено.",".layout-sector-name input")}}function ge(i){const m=new Set(i.map(h=>h.label.trim()));let d=Math.max(0,...[...m].filter(h=>/^\d{1,5}$/.test(h)).map(Number))+1;for(;m.has(String(d));)d++;return String(d)}function mt(i,m){const d=m.label.trim();if(!d||d.length>11)return ge(i);const h=new Set(i.map(E=>E.label.trim())),f=["А","Б","В","Г"].find(E=>!h.has(d+E));return f?d+f:ge(i)}function We(i,m,d){const h=i.rowLayout;if(h.length>=40)return;const f=d?.groups||h.at(-1)?.groups||[10];h.splice(m,0,{label:d?mt(h,d):ge(h),groups:[...f]}),C("Ряд добавлен.",'[data-layout-row="'+m+'"] .layout-row-label input')}function ft(i,m){if(m===1){const d=i.groups.reduce((h,f)=>h+(f||0),0);if(d>40)throw new Error("В одном блоке помещается до 40 мест. Уменьшите количество мест или оставьте несколько блоков.");i.groups=[Math.max(1,d)];return}if(i.groups.length===1){const d=Math.max(1,i.groups[0]||0),h=Math.floor(d/m);i.groups=Array.from({length:m},(f,E)=>h+(E<d%m?1:0));return}if(m===3)i.groups.splice(1,0,0);else{const[d,h,f]=i.groups.map(E=>E||0);if(d+h<=40)i.groups=[d+h,f];else if(h+f<=40)i.groups=[d,h+f];else throw new Error("В одном блоке помещается до 40 мест. Уменьшите количество мест в ряду.")}}function ht(i,m,d){const h=x("div","layout-row-editor");h.dataset.layoutRow=String(d);const f=ie("Ряд",m.label,O=>{m.label=O,V()},{length:12});f.classList.add("layout-row-label"),f.querySelector("input").setAttribute("aria-label","Номер ряда "+(d+1));const E=x("label","field","Блоков"),A=x("select");A.setAttribute("aria-label","Количество блоков в ряду "+(d+1));for(let O=1;O<=3;O++)A.add(new Option(String(O),String(O)));A.value=m.groups.length,A.addEventListener("change",()=>{try{ft(m,Number(A.value)),C("Блоки ряда обновлены.",'[data-layout-row="'+d+'"] select')}catch(O){A.value=m.groups.length,n.querySelector(".layout-feedback").textContent=O.message}}),E.append(A);const R=x("div","layout-row-blocks");m.groups.forEach((O,ee)=>{const _e=ie(m.groups.length===1?"Мест":"Блок "+(ee+1),O,yt=>{m.groups[ee]=yt,V()},{max:40,min:m.groups.length===1?1:0});_e.querySelector("input").setAttribute("aria-label","Мест в блоке "+(ee+1)+", ряд "+(d+1)),R.append(_e)});const z=x("div","layout-row-actions"),K=j("Копия",()=>We(i,d+1,m));K.setAttribute("aria-label","Скопировать ряд "+(d+1)),K.disabled=i.rowLayout.length>=40;const W=j("×",()=>{const[O]=i.rowLayout.splice(d,1);b={row:O,key:i.key,index:d},C("Ряд убран.",".layout-undo")});return W.setAttribute("aria-label","Убрать ряд "+(d+1)),W.disabled=i.rowLayout.length<=1,z.append(K,W),h.append(f,E,R,z),h}function bt(i,m){const d=x("div","layout-rows");for(const[f,E]of i.rowLayout.entries())d.append(ht(i,E,f));const h=j("＋ Добавить ряд",()=>We(i,i.rowLayout.length));h.disabled=i.rowLayout.length>=40,m.append(d,h)}function gt(i,m){const d=x("div","layout-uniform"),h=ie("Рядов",i.rows,z=>{i.rows=z,V()},{max:30}),f=ie("Мест в ряду",i.width,z=>{i.width=z,V()},{max:30}),E=x("label","sector-aisle","Центральный проход"),A=x("input");A.type="checkbox",A.checked=i.aisle,A.addEventListener("change",()=>{i.aisle=A.checked,V()}),E.prepend(A),d.append(h,f,E);const R=j("Настроить каждый ряд",()=>{if(!h.querySelector("input").checkValidity()||!f.querySelector("input").checkValidity()||!i.rows||!i.width){p="Укажите количество рядов и мест от 1 до 30.",n.querySelector(".layout-feedback").textContent=p;return}i.rowLayout=Ve(i),C("Теперь можно менять каждый ряд отдельно.",".layout-row-label input")});m.append(d,R)}function wt(i){const m=x("details","layout-paste"),d=x("summary","","Вставить список рядов"),h=x("label","field","Один ряд на строку"),f=x("textarea");f.rows=4,f.placeholder=`1: 12 + 12
2: 14 + 14`,f.setAttribute("aria-describedby","layout-paste-help"),h.append(f);const E=x("p","","Числа после двоеточия задают места в блоках. Знак «+» обозначает проход.");E.id="layout-paste-help";const A=j("Применить список",()=>{try{const R=Qe(f.value);if(!R.length)throw new Error("Вставьте хотя бы один ряд.");i.rowLayout=R,C("Список применён.",".layout-row-label input")}catch(R){E.textContent=R.message,f.focus()}});return m.append(d,h,E,A),m}function Ie(){const i=S();c(),y();const m=x("div","layout-sector-heading"),d=ie("Название сектора",i.name,O=>{i.name=O,V()});d.classList.add("layout-sector-name");const h=x("div","layout-sector-actions"),f=l.indexOf(i),E=j("↑",()=>be(-1)),A=j("↓",()=>be(1));E.setAttribute("aria-label","Переместить сектор ближе к сцене"),A.setAttribute("aria-label","Переместить сектор дальше от сцены"),E.disabled=f===0,A.disabled=f===l.length-1;const R=j("Убрать сектор",G);R.disabled=l.length<=1,h.append(E,A,R),m.append(d,h);const z=x("div","layout-sector-body");i.rowLayout?bt(i,z):gt(i,z);const K=x("p","layout-feedback",p);K.setAttribute("role","status");const W=x("div","layout-undo-bar");W.append(K),b&&W.append(j("Отменить удаление",B,"button button-quiet layout-undo")),n.replaceChildren(m,z,W,wt(i))}return t.addEventListener("click",()=>{if(l.length>=8)return;const i=crypto.randomUUID().slice(0,8);l.push({key:i,name:"",rows:5,width:10,aisle:!0}),v=i,C("Сектор добавлен.",".layout-sector-name input")}),s.addEventListener("click",()=>{w=!w,y()}),new ResizeObserver(([i])=>{const m=i.contentRect.width;m>0&&m!==M&&(M=m,y())}).observe(o),{open(i,m){l=structuredClone(i),v=l.some(d=>d.key===m)?m:l[0].key,b=void 0,p="",Ie()},read(){return structuredClone(l)},selectedKey(){return v}}}const I=a("#event-form"),J=a("#venue-form"),q=a("#reservation-event"),Ee=a("#overview-event"),xe=a("#publish-dialog"),Le=a("#cancel-dialog"),Ce=a("#delete-event-dialog"),Ae=a("#delete-venue-dialog"),Me=a("#admin-status"),we=a("#admin-theme-toggle"),T=new Map,U=new Map,ve=new Map,nt=[...document.querySelectorAll("[data-panel]")];let g,N,Z,ot,ae,_={data:"",name:""},$e=0,le=0,ce=0,Re,Oe,qe,ze;const P=new Set;let He,Pe=new Map,$,Te=!1;function at(e){document.documentElement.dataset.adminTheme=e,we.setAttribute("aria-pressed",String(e==="dark"));const n=e==="dark"?"Включить светлую тему":"Включить тёмную тему";we.setAttribute("aria-label",n),we.title=n,document.querySelector('meta[name="theme-color"]').content=e==="dark"?"#111629":"#171b35"}at(document.documentElement.dataset.adminTheme==="dark"?"dark":"light");we.addEventListener("click",()=>{const e=document.documentElement.dataset.adminTheme==="dark"?"light":"dark";at(e);try{localStorage.setItem("kruzheva-admin-theme",e)}catch{}});const me=Wt({list:a("#sector-list"),content:a("#sector-editor"),add:a("#add-sector"),preview:a("#venue-live-preview"),previewToggle:a("#venue-preview-toggle"),previewHeading:a("#venue-preview-heading"),onChange:ut});function k(e,n,t){const o=document.createElement(e);return n&&(o.className=n),t&&(o.textContent=t),o}function L(e,n=!1,kind=n?"error":"success"){Me.hidden=!e,systemMessageFromText(Me,kind,e,n?"Проверьте данные и попробуйте ещё раз.":"")}async function se(e){const n=ke();e(n),await qt(n),g=n}function te(e){for(const n of nt){const t=n.dataset.panel===e;n.setAttribute("aria-pressed",String(t)),a("#panel-"+n.dataset.panel).hidden=!t}e==="reservations"&&F(),e==="overview"&&H()}function ye(e,n=!0,endOnAnotherDay=e.endOnAnotherDay??Boolean(e.endDate&&e.endDate!==e.date)){const t=[],o=Ye(e.theme),endError=validateEventSchedule(e,endOnAnotherDay);e.title||t.push(["title","Введите название концерта."]),n&&!e.date&&t.push(["date","Укажите дату концерта."]),e.time||t.push(["time","Укажите время начала."]),endError&&!t.some(([field])=>field===endError[0])&&t.push(endError),g.venues.some(r=>r.id===e.venueId)||t.push(["venueId","Выберите площадку."]),n&&!e.description&&t.push(["description","Добавьте короткое описание концерта."]),n&&!o.buttonText&&t.push(["buttonText","Введите текст кнопки выбора мест."]),n&&o.background.toLowerCase()===o.accent.toLowerCase()&&t.push(["theme","Выберите разные цвета фона и акцента."]);const s=Xe(e);for(const r of[s.venueVk,s.ensembleVk])r&&!/^https:\/\/(?:vk\.com|vk\.ru)\//i.test(r)&&t.push(["contacts","Укажите ссылку на группу vk.com или vk.ru."]);return o.font==="custom"&&!o.fontData&&t.push(["font","Загрузите свой шрифт или выберите шрифт из списка."]),t}function Ue(){a("#event-errors").hidden=!0,a("#event-errors").replaceChildren();for(const e of I.querySelectorAll("[aria-invalid]"))e.removeAttribute("aria-invalid");for(const e of I.querySelectorAll("[data-error-for]"))e.textContent=""}function st(e){if(Ue(),!e.length)return;
if(e.every(([field])=>scheduleFields.has(field))){
  for(const [field,message] of e) setScheduleFieldError(field,message);
  I.elements[e[0][0]].focus();
  return;
}
const n=a("#event-errors");systemMessage(n,"warning","Проверьте данные концерта","Выберите поле, чтобы перейти к нему.");const t=k("ul");for(const[o,s]of e){const r=I.elements[o]||I.elements.background;r.setAttribute("aria-invalid","true");const u="event-field-"+o;r.id=u;const l=I.querySelector('[data-error-for="'+o+'"]');l&&(l.textContent=s);const v=k("a","",s);v.href="#"+u,v.addEventListener("click",b=>{b.preventDefault(),r.focus()});const w=k("li");w.append(v),t.append(w)}n.querySelector(".system-message-content").append(t),n.focus()}function H(){if(!g)return;Ee.replaceChildren(...g.events.map(w=>{const b=T.get(w.id)||w;return new Option(b.title||"Новое событие",b.id)})),Ee.value=N;const e=T.get(N)||g.events.find(w=>w.id===N);if(!e)return;const n=g.venues.find(w=>w.id===e.venueId),t=e.published,o=homeEventId(g),s=t?Y(e.id):[];a("#overview-title").textContent=e.title||"Новое событие",a("#overview-date").textContent=Be(e),updateOverviewStatus(t),a("#overview-home-status").hidden=o!==e.id,a("#editor-activate").hidden=!t||o===e.id,a("#overview-venue").textContent=n?.name||"Не выбрана",a("#overview-capacity").textContent=String(n?Q(n):0),a("#overview-bookings").textContent=String(s.length),a("#overview-seats").textContent=String(s.reduce((w,b)=>w+b.places.length,0)),a("#overview-blocked").textContent=String(t?pe(e.id).length:0);const archive=archivedCounts(e.id);a("#overview-archive").hidden=!archive.reservations&&!archive.invitations;a("#overview-archive-bookings").textContent=String(archive.reservations);a("#overview-archive-invitations").textContent=String(archive.invitations);const r=a("#overview-viewer");r.hidden=!t,r.href="./index.html?event="+encodeURIComponent(e.id),a("#overview-copy").hidden=!t,a("#overview-activate").hidden=!t||o===e.id;const u=!!(e.title&&e.date&&e.time&&e.description),l=!!(n&&Q(n)),v=[["Информация о концерте",u?"Название, дата, время и описание заполнены":"Укажите название, дату, время и описание",u,"events","title"],["Площадка и схема",l?n.name+" · "+Q(n)+" "+_t(Q(n)):"Выберите площадку с местами",l,n?"events":"venues",n?"venueId":"name"],["Оформление","Цвета и изображения можно проверить в предпросмотре",!0,"events","background"],["Проверка",ye(e).length?"Есть данные для исправления":"Данные готовы к проверке",!ye(e).length,"events","publish"],["Публикация",t?"Страница зрителя доступна":"Страница зрителя ещё не создана",!!t,"events","publish"]];a("#overview-steps").replaceChildren(...v.map(([w,b,p,M,S],D)=>{const c=k("div","overview-step");c.append(k("span",p?"step-mark ready":"step-mark",p?"✓":String(D+1)));const y=k("div");y.append(k("strong","",w),k("p","",b));const V=k("button","button button-quiet",D===4&&!t?"Проверить":"Открыть");return V.type="button",V.addEventListener("click",()=>{te(M);const C=I.elements[S]||J.elements[S];C&&C.focus(),S==="publish"&&(D===4&&!t?I.requestSubmit(I.querySelector('[value="publish"]')):st(ye(fe(),true,I.elements.endOnAnotherDay.checked)))}),c.append(y,V),c}))}function rt(e,n,t,o,onHome=false){const s=k("button");return s.type="button",s.setAttribute("aria-pressed",String(t)),s.append(k("strong","",e),k("small","",n)),onHome&&s.append(k("small","overview-badge","На главной")),s.addEventListener("click",o),s}function _t(e){const n=e%10,t=e%100;return n===1&&t!==11?"место":n>=2&&n<=4&&(t<12||t>14)?"места":"мест"}function it(){const e=g.events.map(n=>{const t=T.get(n.id)||n;return rt(t.title||"Новое событие",t.published?"Опубликовано":"Черновик",t.id===N,()=>X(t.id),homeEventId(g)===t.id)});a("#event-list").replaceChildren(...e)}function fe(){const e=I.elements;return{...g.events.find(n=>n.id===N),title:e.title.value.trim(),...readEventSchedule(e),bookingClosed:e.bookingClosed.checked,venueId:e.venueId.value,description:e.description.value.trim(),contacts:{phone:e.contactPhone.value.trim(),venueVk:e.venueVk.value.trim(),ensembleVk:e.ensembleVk.value.trim()},theme:{background:e.background.value,accent:e.accent.value,text:e.text.value,muted:e.muted.value,eyebrow:e.eyebrow.value.trim(),subtitle:e.subtitle.value.trim(),headline:e.headline.value.trim(),school:e.school.value.trim(),buttonText:e.buttonText.value.trim(),font:e.font.value,fontData:_.data,fontName:_.name,eyebrowSize:Number(e.eyebrowSize.value),subtitleSize:Number(e.subtitleSize.value),headlineSize:Number(e.headlineSize.value),schoolSize:Number(e.schoolSize.value),buttonSize:Number(e.buttonSize.value),descriptionSize:Number(e.descriptionSize.value),layout:e.layout.value,photoPosition:Number(e.photoPosition.value),shade:Number(e.shade.value),ornaments:e.ornaments.checked,facts:e.facts.checked,...ae}}}function Ne(e){const n=I.elements.venueId;n.replaceChildren(...g.venues.map(t=>new Option(t.name,t.id))),[...n.options].some(t=>t.value===e)&&(n.value=e)}function X(e){const n=T.get(e)||g.events.find(r=>r.id===e);N=e;const t=I.elements;for(const r of["title","date","time","endDate","endTime","description"])t[r].value=n[r]??"";t.endOnAnotherDay.checked=n.endOnAnotherDay??Boolean(n.endDate&&n.endDate!==n.date);t.bookingClosed.checked=n.bookingClosed===true;Ne(n.venueId);const o=Xe(n);t.contactPhone.value=o.phone,t.venueVk.value=o.venueVk,t.ensembleVk.value=o.ensembleVk;const s=Ye(n.theme);for(const r of["background","accent","text","muted","eyebrow","subtitle","headline","school","buttonText","font","eyebrowSize","subtitleSize","headlineSize","schoolSize","buttonSize","descriptionSize","layout","photoPosition","shade"])t[r].value=s[r];t.ornaments.checked=s.ornaments,t.facts.checked=s.facts,ae={poster:s.poster},_={data:s.fontData||"",name:s.fontName||""},t.poster.value="",t.customFont.value="",le++,ce=0;for(const r of I.querySelectorAll('button[type="submit"]'))r.disabled=!1;a("#event-state").textContent=n.published?"На странице зрителя видна последняя опубликованная версия.":"Черновик",a("#published-actions").hidden=!n.published,a("#viewer-link").href="./index.html?event="+encodeURIComponent(n.id),it(),Ue(),updateScheduleFields(),he(),H()}function he(){const e=fe(),n=g.venues.find(v=>v.id===e.venueId),t=e.title||"Название концерта",o=a("#font-sample-title");o.dataset.font=e.theme.font,o.textContent=e.theme.headline||t,o.style.setProperty("--sample-scale",e.theme.headlineSize/100||1);const s=++$e;e.theme.font==="custom"&&_.data&&Ft(_.data).then(v=>{s===$e&&o.style.setProperty("--custom-sample-font",`"${v}"`)}).catch(()=>{}),a("#poster-upload-status").textContent=ae.poster?"Фото загружено":"Фото не загружено",a("#font-upload-status").textContent=_.name||"Шрифт не загружен",a("#clear-custom-font").hidden=!_.data;const venue = n || { name: "Площадка уточняется", sections: [] };
const event = { ...e, title: t, venue, timing: getEventTiming(e, eventTimeZone) };
a("#site-preview-frame").contentWindow?.postMessage({ type: "kruzheva-design-preview", event }, location.origin);
const section = venue.sections[0];
const row = section?.rowLayout?.find(row => row.groups.some(Boolean))?.label ?? 1;
const ticket = { id: "ОБРАЗЕЦ", guest: "Имя гостя", places: [{ id: "preview-seat", section: section?.name || "Партер", row, number: 1 }] };
a("#ticket-preview-frame").contentWindow?.postMessage({ type: "kruzheva-ticket-preview", event, ticket }, location.origin);
a("#preview-capacity").textContent = "Мест на схеме: " + Q(venue) + " · секторов: " + venue.sections.length;
for(const v of document.querySelectorAll("[data-clear-image]"))v.hidden=!ae[v.dataset.clearImage]}function de(){const e=fe();T.set(e.id,{...e,endOnAnotherDay:I.elements.endOnAnotherDay.checked}),a("#event-state").textContent="Есть несохранённые изменения",he(),it(),H()}async function Je(e){try{const n=et(g.venues[0].id,e);await se(t=>t.events.unshift(n)),te("events"),X(n.id),I.elements.title.focus(),L(e?"Копия создана. Укажите дату нового концерта.":"Черновик создан.")}catch{L("Не удалось создать черновик. Проверьте, доступно ли хранилище браузера.",!0)}}function Kt(){const e=g.events.find(o=>o.id===N);if(!e)return;const n=Y(e.id),t=["Будет удалено событие: "+(e.title||"Новое событие")+".",n.length?"Событие с оформленными приглашениями нельзя удалить.":"",e.published?"Ссылка на его страницу станет недействительной.":"",T.has(e.id)?"Несохранённые правки также будут удалены.":""];a("#delete-event-message").textContent=t.filter(Boolean).join(" "),qe=e.id,Ce.returnValue="back",Ce.showModal()}async function $t(){const e=qe;if(qe=void 0,!(Ce.returnValue!=="delete"||!e))try{await tt(e,async()=>{await se(n=>{if(!n.events.some(t=>t.id===e))throw new Error("Событие уже удалено в другой вкладке.");n.events=n.events.filter(t=>t.id!==e),n.activeEventId===e&&(n.activeEventId=n.events.find(t=>t.published)?.id||null),n.events.length||n.events.push(et(n.venues[0].id))}),oe()||(localStorage.removeItem(Ze(e)),localStorage.removeItem(zt(e)))}),T.delete(e),X(g.events[0].id),F(),L("Событие удалено. Данные оформленных приглашений тоже удалены.")}catch(n){g=ke(),g.events.some(t=>t.id===e)||(T.delete(e),X(g.events[0].id),F()),L(n instanceof DOMException?"Не удалось удалить событие из хранилища браузера.":n.message,!0)}}async function Ht(e,n){if(!["image/jpeg","image/png","image/webp"].includes(e.type)||e.size>15*1024*1024)throw new Error("Выберите JPG, PNG или WebP размером до 15 МБ.");const t=await createImageBitmap(e);try{const o=Math.min(1,n/Math.max(t.width,t.height)),s=k("canvas");return s.width=Math.max(1,Math.round(t.width*o)),s.height=Math.max(1,Math.round(t.height*o)),s.getContext("2d").drawImage(t,0,0,s.width,s.height),s.toDataURL("image/webp",.78)}finally{t.close()}}async function Jt(e){const n=e.files[0];if(!n)return;const t=le;ce++;const o=I.querySelectorAll('button[type="submit"]');for(const s of o)s.disabled=!0;try{const s=await Ht(n,1400);if(t!==le)return;ae[e.name]=s,de()}catch(s){t===le&&L(s instanceof DOMException?"Не удалось открыть изображение.":s.message,!0)}finally{if(t===le){e.value="",ce--;for(const s of o)s.disabled=ce>0}}}async function Gt(e){const n=e.files[0];if(!n)return;if(e.value="",!/\.(woff2?|ttf|otf)$/i.test(n.name)||n.size>15e5){L("Выберите WOFF2, WOFF, TTF или OTF размером до 1,5 МБ.",!0);return}const t=new FileReader;t.onload=()=>{_={data:String(t.result),name:n.name},I.elements.font.value="custom",de()},t.onerror=()=>L("Не удалось прочитать файл шрифта.",!0),t.readAsDataURL(n)}let eventSavePending = false;
function Qt(e){e.preventDefault();if(eventSavePending)return;const n=e.submitter?.value==="publish",t=fe(),o=ye(t,n,I.elements.endOnAnotherDay.checked);if(o.length)return st(o);if(Ue(),!n)return lt(t,!1);ze=t;const s=g.venues.find(u=>u.id===t.venueId),r=k("dl","publish-facts");for(const[u,l]of[["Концерт",t.title],["Когда",Be(t)],["Окончание",formatConcertDate(t.endDate,t.endTime)||"Не задано"],["Площадка",s.name],["Мест",String(Q(s))],["Описание",t.description]]){const v=k("div");v.append(k("dt","",u),k("dd","",l)),r.append(v)}a("#publish-summary").replaceChildren(r),xe.returnValue="back",xe.showModal()}function showRevisionConflict(draft) {
  const dialog = a("#revision-conflict-dialog");
  const text = a("#revision-conflict-text");
  const fields = [
    ["Название события", draft.title], ["Описание", draft.description],
    ["Заголовок на странице", draft.theme?.headline], ["Надзаголовок", draft.theme?.eyebrow],
    ["Подзаголовок", draft.theme?.subtitle], ["Название коллектива", draft.theme?.school],
    ["Текст кнопки", draft.theme?.buttonText], ["Дата", draft.date], ["Начало", draft.time],
    ["Дата окончания", draft.endDate], ["Окончание", draft.endTime],
    ["Телефон", draft.contacts?.phone], ["ВКонтакте площадки", draft.contacts?.venueVk],
    ["ВКонтакте коллектива", draft.contacts?.ensembleVk],
  ];
  text.value = fields.filter(([, value]) => value).map(([label, value]) => label + ":\n" + value).join("\n\n");
  if (!dialog.open) dialog.showModal();
}
async function lt(e,n){if(eventSavePending)return;eventSavePending=true;const t=I.querySelectorAll('button[type="submit"]');for(const o of t)o.disabled=!0;try{await tt(e.id,async()=>{await se(o=>{const s=o.events.findIndex(l=>l.id===e.id),r=o.events[s].published,u=o.venues.find(l=>l.id===e.venueId);if(!u)throw new Error("Выберите площадку.");if(!oe()&&n&&r&&Ke(r.venue)!==Ke(u)&&(Y(e.id).length||pe(e.id).length))throw new Error("На прежней схеме есть занятые или недоступные места. Сначала отмените приглашения и откройте недоступные места.");n&&(o.activeEventId=homeEventId(o)),o.events[s]={...e,published:n?Pt(e,u):r}})}),T.delete(e.id),N===e.id&&X(e.id),H(),L(n?"Событие опубликовано. Страницу зрителя можно открыть по ссылке.":"Черновик сохранён.")}catch(o){if(o.code==="WORKSPACE_REVISION_CONFLICT"){
  const draft=N===e.id?fe():T.get(e.id)||e;
  T.set(e.id,draft);
  L("Черновик не сохранён: данные изменились в другой вкладке.",!0);
  showRevisionConflict(draft);
}else L(o instanceof DOMException?"Не удалось сохранить событие. Попробуйте уменьшить размер изображений.":o.message,!0)}finally{eventSavePending=false;for(const o of t)o.disabled=ce>0}}function ct(){const e=new Set(g.venues.map(o=>o.id)),t=[...g.venues,...[...U.values()].filter(o=>!e.has(o.id))].map(o=>{const s=U.get(o.id)||o,u="Мест: "+s.sections.reduce((l,v)=>l+Se(v),0)+(U.has(o.id)?" · черновик":"");return rt(s.name||"Новая площадка",u,s.id===Z,()=>{ve.set(Z,me.selectedKey()),re(s)})});a("#venue-list").replaceChildren(...t)}function je(){return{...ot,name:J.elements.name.value.trim(),address:J.elements.address.value.trim(),sections:me.read()}}function dt(){const e=je(),n=e.sections.reduce((u,l)=>u+Se(l),0);a("#venue-capacity").textContent="Мест на схеме: "+n;const t=U.has(e.id),o=g.venues.some(u=>u.id===e.id),s=a("#venue-save-state");s.textContent=t?"Есть несохранённые правки":"Сохранено",s.toggleAttribute("data-dirty",t),a("#reset-venue").hidden=!t,a("#delete-venue").hidden=!o;const r=a("#venue-preview-link");r.hidden=!o,r.href="./hall.html?venue="+encodeURIComponent(e.id)}function ut(){U.set(Z,je()),a("#venue-editor-error").textContent="",dt(),ct()}function re(e){const n=U.get(e.id)||e;ot=n,Z=n.id,J.elements.name.value=n.name,J.elements.address.value=n.address,me.open(n.sections,ve.get(n.id)),a("#venue-editor-error").textContent="",dt(),ct()}function Zt(){ve.set(Z,me.selectedKey());const e={id:crypto.randomUUID(),name:"",address:"",sections:[{key:crypto.randomUUID().slice(0,8),name:"Партер",rows:5,width:10,aisle:!0}]};U.set(e.id,e),re(e),J.elements.name.focus()}function Xt(){const e=Z;U.delete(e),re(g.venues.find(n=>n.id===e)||g.venues[0]),L("Несохранённые изменения сброшены. В редакторе открыта последняя сохранённая версия.",false,"info")}async function Yt(e){e.preventDefault();const n=a("#venue-editor-error");try{const t=je();if(!t.name)throw new Error("Введите название площадки.");if(t.sections=jt(t.sections),Q(t)>1500)throw new Error("В одной схеме демо может быть до 1500 мест.");await se(o=>{const s=o.venues.findIndex(r=>r.id===t.id);s<0?o.venues.push(t):o.venues[s]=t}),ve.set(t.id,me.selectedKey()),U.delete(t.id),Ne(I.elements.venueId.value),re(t),he(),L("Площадка сохранена. Её можно выбрать в настройках события.")}catch(t){systemMessageFromText(n,"error",t instanceof DOMException?"Не удалось сохранить площадку.":t.message,systemCopy.retry)}}function pt(e,n){const t=new Set([...n.events,...T.values()].filter(o=>o.venueId===e||o.published?.venue.id===e).map(o=>o.title||"Новое событие"));return t.size?"Площадка используется в событиях: "+[...t].join(", ")+". Сначала смените площадку в этих событиях.":n.venues.length===1?"В кабинете должна остаться хотя бы одна площадка.":""}function en(){const e=g.venues.find(t=>t.id===Z);if(!e)return;const n=pt(e.id,g);if(n){L(n,!0);return}Oe=e.id,Ae.returnValue="back",a("#delete-venue-message").textContent="Из списка площадок будет удалена "+e.name+".",Ae.showModal()}async function tn(){const e=Oe;if(Oe=void 0,!(Ae.returnValue!=="delete"||!e))try{await se(n=>{const t=pt(e,n);if(t)throw new Error(t);n.venues=n.venues.filter(o=>o.id!==e),n.removedVenueIds=[...new Set([...n.removedVenueIds||[],e])]}),U.delete(e),ve.delete(e),Ne(I.elements.venueId.value),re(g.venues[0]),he(),L("Площадка удалена.")}catch(n){L(n instanceof DOMException?"Не удалось удалить площадку.":n.message,!0)}}function F(){const e=q.value||N,n=g.events.filter(p=>p.published);q.replaceChildren(...n.map(p=>new Option(p.published.title,p.id))),n.some(p=>p.id===e)&&(q.value=e),q.disabled=!n.length;updateEntryListButton();const t=q.value?Y(q.value):[],o=n.find(p=>p.id===q.value)?.published,s=o?pe(o.id):[],r=o?.venue.sections.map(p=>p.name)||[],u=a("#reservation-sector"),l=u.value;u.replaceChildren(new Option("Все секторы",""),...r.map(p=>new Option(p,p))),r.includes(l)&&(u.value=l),u.disabled=!o;const v=a("#reservation-search").value.trim().toLocaleLowerCase("ru"),w=t.filter(p=>u.value&&!p.places.some(S=>S.section===u.value)?!1:[p.guest,p.phone,p.email,p.id,...p.places.flatMap(S=>[S.section,S.row,S.number,"ряд "+S.row,"место "+S.number])].join(" ").toLocaleLowerCase("ru").includes(v));a("#reservations-summary").textContent=n.length?"Всего оформлений: "+t.length+" · Занятые места: "+t.reduce((p,M)=>p+M.places.length,0)+" · Недоступные места: "+s.length+" · показано: "+w.length:"Сначала опубликуйте событие в демо.",a("#export-reservations").disabled=!t.length,ue(),ne();const b=w.map(p=>{const M=k("article","reservation-row"),S=k("div");S.append(k("strong","",p.guest+" · "+p.id)),p.phone&&S.append(k("p","","Телефон: "+p.phone)),p.email&&S.append(k("p","","Почта: "+p.email)),p.email&&oe()&&S.append(k("p","",p.emailVerified===false?"Почта не подтверждена":p.mailStatus==="sent"?"Письмо передано на почтовый сервер":p.mailStatus==="failed"?"Не удалось отправить письмо":p.mailStatus==="pending"?"Отправка письма…":"Письмо не отправлено"));for(const y of p.places)S.append(k("p","",seatLabel(y)));const D=k("div","reservation-actions");if(p.email&&p.emailVerified!==false&&oe()){const y=k("button","button button-quiet",p.mailStatus==="sent"?"Отправить ещё раз":"Отправить письмо");y.type="button",y.disabled=!Rt(),y.disabled&&(y.title="Настройте SMTP в .env на сервере."),y.addEventListener("click",async()=>{y.disabled=!0;try{await Ot(q.value,p.id),F(),L("Письмо с приглашениями отправлено. Проверьте адрес в карточке, если зритель не получил письмо.")}catch(V){F(),L(V.message||"Не удалось отправить письмо.",!0)}}),D.append(y)}const c=k("button","button button-quiet",p.places.length===1?"Отменить приглашение":"Отменить приглашения");return c.type="button",c.addEventListener("click",()=>openCancelInvitation(p)),D.append(c),M.append(S,D),M});!t.length&&n.length?b.push(k("p","demo-note","На это событие пока нет оформленных приглашений. Откройте страницу зрителя и оформите пробное приглашение.")):w.length||b.push(k("p","demo-note","По запросу приглашения не найдены. Измените поиск или сектор.")),a("#reservations-list").replaceChildren(...b),H()}function ue(e="none"){const n=a("#manual-booking-form"),t=g.events.find(c=>c.id===q.value)?.published,o=t?.venue.sections||[],s=n.elements.section,r=n.elements.row,u=n.elements.seat,l=e==="event"?"":s.value;s.replaceChildren(new Option("Выберите сектор",""),...o.map(c=>new Option(c.name,c.key))),o.some(c=>c.key===l)&&(s.value=l);const v=o.find(c=>c.key===s.value),w=v?v.rowLayout||Array.from({length:v.rows},(c,y)=>({label:y+1,groups:[v.width]})):[],b=["event","section"].includes(e)?"":r.value;r.replaceChildren(new Option("Выберите ряд",""),...w.map(c=>new Option("Ряд "+c.label,String(c.label)))),w.some(c=>String(c.label)===b)&&(r.value=b),r.disabled=!v;const p=w.find(c=>String(c.label)===r.value),M=new Set(t?[...Y(t.id).flatMap(c=>c.places.map(y=>y.id)),...pe(t.id).map(c=>c.id)]:[]),S=["event","section","row"].includes(e)?"":u.value,D=p?Array.from({length:p.groups.reduce((c,y)=>c+y,0)},(c,y)=>{const V=y+1,C=v.key+"-"+p.label+"-"+V;return M.has(C)?null:new Option("Место "+V,C)}).filter(Boolean):[];u.replaceChildren(new Option(p&&!D.length?"Свободных мест нет":"Выберите место",""),...D),D.some(c=>c.value===S)&&(u.value=S),u.disabled=!p||!D.length,n.querySelector("button").disabled=!D.length;updateManualBookingStatus(t)}let sectorBlockPending = false;
let sectorBlockConfirmation;

function blockRows(section) {
  return section.rowLayout?.length ? section.rowLayout : Array.from({length: section.rows}, (_, i) => ({label: i + 1, groups: [section.width]}));
}

function blockRowPlaces(section, row) {
  return Array.from({length: row.groups.reduce((total, count) => total + count, 0)}, (_, i) => ({
    id: section.key + "-" + row.label + "-" + (i + 1), section: section.name, row: row.label, number: i + 1
  }));
}

function sectorBlockState(event, section) {
  const places = blockRows(section).flatMap(row => blockRowPlaces(section, row));
  const taken = new Set(Y(event.id).flatMap(booking => booking.places.map(place => place.id)));
  const blocked = new Set(pe(event.id).map(place => place.id));
  return {
    free: places.filter(place => !taken.has(place.id) && !blocked.has(place.id)),
    blocked: places.filter(place => !taken.has(place.id) && blocked.has(place.id)),
    taken: places.filter(place => taken.has(place.id)).length
  };
}

function currentBlockSector() {
  const event = g.events.find(item => item.id === q.value)?.published;
  const section = event?.venue.sections.find(item => item.key === a("#block-section").value);
  return section && {event, section, ...sectorBlockState(event, section)};
}

function renderBlockSector(state) {
  a("#block-sector-add").disabled = sectorBlockPending || !state?.free.length;
  a("#block-sector-remove").disabled = sectorBlockPending || !state?.blocked.length;
  a("#block-sector-summary").textContent = state
    ? "Свободно: " + state.free.length + " · Недоступные места: " + state.blocked.length + " · Занятые места: " + state.taken
    : "Выберите сектор, чтобы управлять всеми его местами.";
}

function confirmBlockSector(remove) {
  const state = currentBlockSector();
  const places = state?.[remove ? "blocked" : "free"];
  if (sectorBlockPending || !places?.length) return;
  sectorBlockConfirmation = {remove, eventId: state.event.id, key: state.section.key, ids: places.map(place => place.id), reason: a("#block-reason").value};
  a("#block-sector-title").textContent = (remove ? "Открыть места в секторе «" : "Закрыть места в секторе «") + state.section.name + "»?";
  a("#block-sector-counts").textContent = (remove ? "Станут доступными места: " : "Станут недоступными свободные места: ") + places.length + ".";
  a("#block-sector-message").textContent = "Занятые места: " + state.taken + ". Оформленные приглашения сохранятся.";
  a("#block-sector-confirm").textContent = remove ? "Открыть места" : "Закрыть места в секторе";
  const dialog = a("#block-sector-dialog");
  dialog.returnValue = "back";
  dialog.showModal();
}

async function applyBlockSector() {
  const confirmation = sectorBlockConfirmation;
  sectorBlockConfirmation = undefined;
  if (a("#block-sector-dialog").returnValue !== "apply" || !confirmation || sectorBlockPending) return;
  const state = currentBlockSector();
  const {remove, eventId, key, ids, reason} = confirmation;
  const places = state?.[remove ? "blocked" : "free"];
  const error = a("#block-error");
  const status = a("#block-result");
  error.textContent = "";
  status.hidden = true;
  if (!state || state.event.id !== eventId || state.section.key !== key || places.length !== ids.length || places.some((place, i) => place.id !== ids[i])) {
    systemMessage(error, "warning", "Доступность мест изменилась", "Выберите действие для сектора ещё раз.");
    return;
  }
  sectorBlockPending = true;
  renderBlockSector(state);
  vt();
  try {
    if (remove) await Tt(eventId, ids);
    else {
      const result = await Ut(state.event, places, reason);
      if (result !== "saved") {
        await Vt().catch(() => {});
        throw new Error(result === "layout" ? "Схема изменилась. Обновите страницу." : "Доступность мест изменилась. Выберите действие для сектора ещё раз.");
      }
    }
    if (q.value === eventId && a("#block-section").value === key) P.clear();
    F();
    systemMessage(status, "success", (remove ? "Открыто мест: " : "Закрыто мест: ") + ids.length, "Сектор «" + state.section.name + "».");
    status.hidden = false;
  } catch (failure) {
    systemMessage(error, "error", "Не удалось изменить доступность мест в секторе", failure.message || systemCopy.reload);
  } finally {
    sectorBlockPending = false;
    ne();
  }
}

function vt(){const e=[...a("#block-seats").querySelectorAll('button[aria-pressed="true"]')],n=e.filter(o=>o.dataset.state==="free").length,t=e.filter(o=>o.dataset.state==="blocked").length;a("#block-add").disabled=sectorBlockPending||!n,a("#block-add").textContent=n?"Закрыть места · "+n:"Закрыть места",a("#block-remove").disabled=sectorBlockPending||!t,a("#block-remove").textContent=t?"Открыть места · "+t:"Открыть места",a("#block-clear").disabled=!e.length,a("#block-select-row").disabled=!a("#block-seats").querySelector('[data-state="free"]')}function Fe(e,n){n?P.add(e.dataset.seat):P.delete(e.dataset.seat),e.setAttribute("aria-pressed",String(n)),vt()}function De(){$&&($=void 0,setTimeout(()=>{Te=!1},0))}function renderManagedSeats(section, row, taken, blocked) {
  const panel = a("#block-seats");
  const current = [...panel.children];
  const focused = document.activeElement;
  const focusedIndex = current.indexOf(focused);
  const old = new Map(current.map(button => [button.dataset.seat, button]));
  Pe = new Map();
  const next = section && row ? blockRowPlaces(section, row).map(place => {
    const { id, number } = place;
    Pe.set(id, place);
    const state = taken.has(id) ? "taken" : blocked.has(id) ? "blocked" : "free";
    const reason = state === "blocked" ? blocked.get(id).reason || "" : "";
    const label = "Место " + number + (state === "taken" ? " · занято" :
      state === "blocked" ? " · недоступно" + (reason ? ": " + reason : "") : " · свободно");
    let button = old.get(id);
    if (!button) {
      button = k("button", "block-seat", String(number));
      button.type = "button";
      button.dataset.seat = id;
      button.addEventListener("click", () => { if (!Te) Fe(button, !P.has(id)); });
    }
    if (button.dataset.state !== state) button.dataset.state = state;
    if (button.disabled !== (state === "taken")) button.disabled = state === "taken";
    if (reason && button.title !== reason) button.title = reason;
    if (!reason && button.hasAttribute("title")) button.removeAttribute("title");
    if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
    const pressed = String(P.has(id));
    if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
    return button;
  }) : [];
  if (current.length !== next.length || current.some((button, index) => button !== next[index])) {
    panel.replaceChildren(...next);
  }
  if (focusedIndex >= 0 && (document.activeElement !== focused || focused.disabled)) {
    const pivot = next.indexOf(focused);
    const start = pivot >= 0 ? pivot + 1 : Math.min(focusedIndex, next.length);
    const fallback = next.includes(focused) && !focused.disabled ? focused :
      [...next.slice(start), ...next.slice(0, start)].find(button => !button.disabled) ||
      [a("#block-row"), a("#block-section"), q].find(control => !control.disabled);
    fallback?.focus({ preventScroll: true });
  }
}
function ne(change = "none") {
  const id = q.value;
  const event = g.events.find(item => item.id === id)?.published;
  const sectionSelect = a("#block-section"), rowSelect = a("#block-row");
  if (He !== id) { He = id; change = "event"; }
  if (change !== "none") P.clear();
  const sections = event?.venue.sections || [];
  const selectedSection = change === "event" ? "" : sectionSelect.value;
  sectionSelect.replaceChildren(new Option("Выберите сектор", ""), ...sections.map(section => new Option(section.name, section.key)));
  const section = sections.find(item => item.key === selectedSection);
  if (section) sectionSelect.value = selectedSection;
  sectionSelect.disabled = !event;
  const rows = section ? blockRows(section) : [];
  const selectedRow = ["event", "section"].includes(change) ? "" : rowSelect.value;
  rowSelect.replaceChildren(new Option("Выберите ряд", ""), ...rows.map(row => new Option("Ряд " + row.label, String(row.label))));
  const row = rows.find(item => String(item.label) === selectedRow);
  if (row) rowSelect.value = selectedRow;
  rowSelect.disabled = !section;
  const taken = new Set(event ? Y(event.id).flatMap(booking => booking.places.map(place => place.id)) : []);
  const blocks = event ? pe(event.id) : [];
  for (const seat of P) if (taken.has(seat)) P.delete(seat);
  a("#blocked-count").textContent = String(blocks.length);
  renderManagedSeats(section, row, taken, new Map(blocks.map(place => [place.id, place])));
  renderBlockSector(section && sectorBlockState(event, section));
  vt();
}
async function Ge(e=!1){const n=g.events.find(s=>s.id===q.value)?.published;if(!n)return;const t=[...P].filter(s=>[...a("#block-seats").children].find(u=>u.dataset.seat===s)?.dataset.state===(e?"blocked":"free"));if(!t.length)return;const o=a("#block-error");o.textContent="";try{if(e)await Tt(n.id,t);else{const s=await Ut(n,t.map(r=>Pe.get(r)),a("#block-reason").value);if(s!=="saved")throw new Error(s==="layout"?"Схема изменилась. Обновите страницу.":"Некоторые места уже заняты. Обновите выбор.")}P.clear(),F(),L(e?"Места снова доступны зрителям.":"Места недоступны зрителям.")}catch(s){systemMessage(o,"error","Не удалось изменить доступность мест",s.message||systemCopy.reload),ne()}}async function nn(e){e.preventDefault();const n=e.currentTarget,t=g.events.find(v=>v.id===q.value),o=n.elements.seat.value,s=n.elements.guest.value.trim();if(!t?.published||!o||!s)return;const r=[...t.published.venue.sections].flatMap(v=>(v.rowLayout||Array.from({length:v.rows},(b,p)=>({label:p+1,groups:[v.width]}))).flatMap(b=>Array.from({length:b.groups.reduce((p,M)=>p+M,0)},(p,M)=>({id:v.key+"-"+b.label+"-"+(M+1),section:v.name,row:b.label,number:M+1})))).find(v=>v.id===o);if(!r)return;const u={id:[...crypto.getRandomValues(new Uint8Array(5))].map(v=>v.toString(16).padStart(2,"0")).join("").toUpperCase(),guest:s,places:[r]},l=n.querySelector("button");l.disabled=!0;try{const v=await Bt(t.published,u);if(v!=="saved")throw new Error(v==="closed"?eventStatusLabels["booking-closed"]:v==="taken"||v==="blocked"?"Это место занято или недоступно. Выберите другое.":"Схема обновилась. Перезагрузите страницу.");n.elements.guest.value="",n.elements.seat.value="",a("#manual-booking-error").textContent="",F(),L("Приглашение выдано.")}catch(v){systemMessage(a("#manual-booking-error"),"error","Не удалось выдать приглашение",v.message||systemCopy.reload),F()}finally{ue()}}let entryListPending = false;
function updateEntryListButton() {
  a("#entry-list-actions").hidden = !oe();
  a("#download-entry-list").disabled = !q.value || entryListPending;
  const printLink = a("#print-entry-list");
  if (printLink) {
    const event = g.events.find(item => item.id === q.value);
    printLink.hidden = !oe() || !event?.published;
    if (printLink.hidden) printLink.removeAttribute("href");
    else printLink.href = "./admin-entry-print.html?" + new URLSearchParams({ event: event.id });
  }
}
async function downloadEntryList() {
  const event = g.events.find(item => item.id === q.value);
  if (!event?.published || !oe() || entryListPending) return;
  const status = a("#entry-list-status");
  status.hidden = true;
  entryListPending = true;
  updateEntryListButton();
  try {
    const query = new URLSearchParams({ event: event.id });
    const response = await fetch("/api/admin/entry-list?" + query, {
      credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(12000),
    });
    if (response.status === 401) throw new Error("Снова войдите в кабинет организатора.");
    if (!response.ok || !response.headers.get("content-type")?.startsWith("text/csv")) {
      throw new Error("Обновите страницу и попробуйте ещё раз.");
    }
    const file = new Blob([normalizeEntryListDownload(await response.text())], { type: "text/csv;charset=utf-8" });
    if (q.value !== event.id) throw new Error("Вы сменили концерт. Нажмите кнопку ещё раз.");
    const url = URL.createObjectURL(file);
    const link = k("a");
    const date = event.published.date || "concert";
    const timestamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
    link.href = url;
    link.download = "Вход-" + date + "-" + event.id + "-" + timestamp + "Z.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    status.textContent = "Не удалось скачать список. " + (error.name === "Error" ? error.message : "Попробуйте ещё раз.");
    status.hidden = false;
  } finally {
    entryListPending = false;
    updateEntryListButton();
  }
}
function confirmPersonalExport() {
  const dialog = a("#personal-export-dialog");
  if (dialog.open) return Promise.resolve(false);
  return new Promise(resolve => {
    dialog.returnValue = "back";
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "download"), { once: true });
    dialog.showModal();
  });
}
async function on() {
  const selected = q.value;
  if (!await confirmPersonalExport() || q.value !== selected) return;
  const event = g.events.find(item => item.id === q.value);
  if (!event?.published) return;
  const csv = serializeReservationsCsv(event.published.title, Y(event.id));
  const file = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(file);
  const link = k("a");
  link.href = url;
  link.download = "broni-" + (event.published.date || "concert") + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function an(){a("#revision-conflict-select").addEventListener("click",()=>{
  const text=a("#revision-conflict-text");text.focus();text.select();
});g=ke(),a(".demo-note").textContent=oe()?"Данные хранятся на сервере. Экспорт JSON не сохраняет ссылки из писем. Для полного восстановления используйте архив базы SQLite.":"Демо. Данные хранятся в этом браузере. Для переноса событий, площадок и броней используйте экспорт JSON.";const e=new URLSearchParams(location.search).get("venue"),n=g.venues.find(t=>t.id===e);X(g.events[0].id),re(n||g.venues[0]),te(e?"venues":"overview");for(const t of nt)t.addEventListener("click",()=>{L(""),te(t.dataset.panel)});a("#new-event").addEventListener("click",()=>Je()),a("#export-backup").addEventListener("click",async()=>{if(!await confirmPersonalExport())return;const t={...It(),exportedAt:new Date().toISOString()},o=URL.createObjectURL(new Blob([JSON.stringify(t)],{type:"application/json"})),s=k("a");s.href=o,s.download="kruzheva-export-"+new Date().toISOString().slice(0,10)+".json",s.click(),setTimeout(()=>URL.revokeObjectURL(o),1e3)}),a("#import-backup").addEventListener("change",async ({target})=>{
  const file=target.files[0];target.value="";
  if(!file || target.disabled) return;
  target.disabled=true;
  try {
    L("");
    if(file.size>25e6) throw new Error("Файл слишком большой.");
    let data;
    try { data=JSON.parse(await file.text()); } catch { throw new Error("Не удалось прочитать файл JSON."); }
    const preview=await previewBackup(data);
    if(await confirmBackupImport(preview,data.exportedAt)) { await Mt(data,preview); location.reload(); }
  } catch(error) {
    L(error.message||"Не удалось импортировать JSON.",true);
  } finally { target.disabled=false; }
}),Ee.addEventListener("change",()=>X(Ee.value)),a("#overview-reservations").addEventListener("click",()=>{te("reservations"),q.value=N,F()}),a("#overview-copy").addEventListener("click",()=>a("#copy-link").click());for(const selector of ["#overview-activate","#editor-activate"])a(selector).addEventListener("click",async()=>{const id=N;try{await se(t=>{if(!t.events.find(event=>event.id===id)?.published)throw new Error("Сначала опубликуйте событие по ссылке.");t.activeEventId=id}),it(),H(),L("Это событие теперь показано на главной странице.")}catch(t){L(t.message,!0)}});a("#duplicate-event").addEventListener("click",()=>Je(fe())),a("#delete-event").addEventListener("click",Kt),Ce.addEventListener("close",$t),I.addEventListener("input",t=>{if(t.target.type!=="file"){if(t.target.setCustomValidity(""),t.target.name){t.target.removeAttribute("aria-invalid");const o=I.querySelector('[data-error-for="'+t.target.name+'"]');o&&(o.textContent="")}
if(t.target.name==="endOnAnotherDay"||scheduleFields.has(t.target.name)){
  if(t.target.name==="endOnAnotherDay"&&t.target.checked) I.elements.endDate.value="";
  updateScheduleFields();
}
de()}}),I.addEventListener("change",t=>{t.target.name==="customFont"?Gt(t.target):t.target.type==="file"&&Jt(t.target)}),a("#clear-custom-font").addEventListener("click",()=>{_={data:"",name:""},I.elements.font.value==="custom"&&(I.elements.font.value="classic"),de()}),I.addEventListener("submit",Qt),xe.addEventListener("close",()=>{const t=ze;ze=void 0,xe.returnValue==="publish"&&t&&lt(t,!0)});for(const t of document.querySelectorAll("[data-clear-image]"))t.addEventListener("click",()=>{ae[t.dataset.clearImage]="",de()});for(const t of document.querySelectorAll("[data-preview]"))t.addEventListener("click",()=>{const o=t.dataset.preview==="page";a("#preview-page").hidden=!o,a("#preview-ticket").hidden=o,a("#preview-device-toggle").hidden=!o,a("#expand-preview").hidden=!o;for(const s of document.querySelectorAll("[data-preview]"))s.setAttribute("aria-pressed",String(s===t))});a("#site-preview-frame").addEventListener("load",he);
const ticketFrame = a("#ticket-preview-frame");
ticketFrame.addEventListener("load", he);
window.addEventListener("message", ({ origin, source, data }) => {
  if (origin !== location.origin) return;
  if ((source === ticketFrame.contentWindow && data?.type === "kruzheva-ticket-preview-ready") ||
      (source === a("#site-preview-frame").contentWindow && data?.type === "kruzheva-page-preview-ready")) {
    he();
    return;
  }
  if (source !== ticketFrame.contentWindow || data?.type !== "kruzheva-ticket-preview-size") return;
  if (Number.isFinite(data.height) && data.height > 0) ticketFrame.style.height = Math.min(data.height + 2, 1600) + "px";
});
for(const t of document.querySelectorAll("[data-device]"))t.addEventListener("click",()=>{a("#preview-page").dataset.device=t.dataset.device;for(const o of document.querySelectorAll("[data-device]"))o.setAttribute("aria-pressed",String(o===t))});a("#expand-preview").addEventListener("click",()=>{const t=a(".preview-card").classList.toggle("preview-expanded");a("#expand-preview").textContent=t?"Свернуть":"Развернуть",a("#expand-preview").setAttribute("aria-expanded",String(t))}),addEventListener("keydown",t=>{t.key==="Escape"&&a(".preview-card").classList.contains("preview-expanded")&&(a(".preview-card").classList.remove("preview-expanded"),a("#expand-preview").textContent="Развернуть",a("#expand-preview").setAttribute("aria-expanded","false"))}),a("#copy-link").addEventListener("click",async()=>{const t=a("#viewer-link").href;try{await navigator.clipboard.writeText(t),L(oe()?"Ссылка скопирована. По ней открывается страница зрителя.":"Ссылка скопирована. Событие доступно в этом браузере.")}catch{L("Скопируйте адрес через кнопку «Открыть страницу зрителя».",!0)}}),a("#new-venue").addEventListener("click",Zt),a("#reset-venue").addEventListener("click",Xt),a("#delete-venue").addEventListener("click",en),Ae.addEventListener("close",tn);for(const t of["name","address"])J.elements[t].addEventListener("input",ut);addEventListener("beforeunload",t=>{U.size&&(t.preventDefault(),t.returnValue="")}),J.addEventListener("submit",Yt),q.addEventListener("change",()=>{a("#entry-list-status").hidden=true,F(),ue("event")}),a("#reservation-search").addEventListener("input",F),a("#reservation-sector").addEventListener("change",F),a("#export-reservations").addEventListener("click",on),a("#download-entry-list").addEventListener("click",downloadEntryList),a("#manual-booking-form").addEventListener("submit",nn),a("#manual-booking-form").elements.section.addEventListener("change",()=>ue("section")),a("#manual-booking-form").elements.row.addEventListener("change",()=>ue("row")),a("#block-section").addEventListener("change",()=>ne("section")),a("#block-row").addEventListener("change",()=>ne("row")),a("#block-seats").addEventListener("pointerdown",t=>{const o=t.target.closest(".block-seat");t.pointerType!=="mouse"||t.button!==0||!o||o.disabled||(t.preventDefault(),o.focus({preventScroll:!0}),$={pointerId:t.pointerId,state:o.dataset.state,selected:!P.has(o.dataset.seat)},Te=!0,Fe(o,$.selected))}),a("#block-seats").addEventListener("pointerover",t=>{if(!$||t.pointerId!==$.pointerId||!(t.buttons&1))return;const o=t.target.closest(".block-seat");o&&!o.disabled&&o.dataset.state===$.state&&Fe(o,$.selected)}),addEventListener("pointerup",De),addEventListener("pointercancel",De),addEventListener("blur",De),a("#block-select-row").addEventListener("click",()=>{P.clear();for(const t of a("#block-seats").querySelectorAll('[data-state="free"]'))P.add(t.dataset.seat);ne()}),a("#block-clear").addEventListener("click",()=>{P.clear(),ne()}),a("#block-add").addEventListener("click",()=>Ge()),a("#block-remove").addEventListener("click",()=>Ge(!0)),Le.addEventListener("close",async()=>{if(Le.returnValue==="cancel")try{await Dt(Re.eventId,Re.reservationId),F(),H(),L("Приглашения отменены. Освобождённые места снова доступны зрителям.")}catch{L("Не удалось отменить приглашения.",!0)}}),addEventListener("storage",t=>{q.value&&t.key===Ze(q.value)&&F()}),window.kruzhevaAdminReady=!0,L(""),oe()&&setInterval(async()=>{try{await Vt(),g=ke(),F(),H()}catch{}},15e3)}a("#block-sector-add").addEventListener("click", () => confirmBlockSector(false));
a("#block-sector-remove").addEventListener("click", () => confirmBlockSector(true));
a("#block-sector-dialog").addEventListener("close", applyBlockSector);
for (const control of [q, a("#block-section")]) control.addEventListener("change", () => {
  a("#block-result").hidden = true;
  a("#block-error").textContent = "";
});
const logoutButton=a("#admin-logout");
logoutButton.addEventListener("click",async()=>{logoutButton.disabled=true;try{const response=await fetch("/api/logout",{method:"POST",credentials:"same-origin",cache:"no-store"});if(!response.ok)throw new Error("Не удалось выйти из кабинета.");location.reload()}catch(error){L(error.message||"Не удалось выйти из кабинета.",true);logoutButton.disabled=false}});
try{await Lt();if(oe()&&!await Ct())await sn();an();logoutButton.hidden=!oe();
if(oe()) void fetch("/api/organizer/account",{cache:"no-store"}).then(response=>{if(response.ok)a("#admin-account-link").hidden=false}).catch(()=>{});document.body.classList.remove("auth-pending")}catch{console.error("Не удалось открыть кабинет");systemMessage(Me,"error","Не удалось открыть кабинет",systemCopy.reload);document.body.classList.remove("auth-pending")}
function confirmBackupImport({before,after},exportedAt){
  const dialog=a("#import-backup-dialog");
  const parsedDate=typeof exportedAt==="string" && exportedAt.length<=32 ? new Date(exportedAt) : null;
  a("#import-backup-date").textContent=parsedDate && Number.isFinite(parsedDate.getTime())
    ? "Дата экспорта: " + new Intl.DateTimeFormat("ru-RU",{dateStyle:"medium",timeStyle:"short"}).format(parsedDate)
    : "В файле не указана дата экспорта.";

  for (const [prefix, values] of [["before", before], ["after", after]]) {
    for (const key of ["events", "venues", "bookings", "seats", "blocks"]) {
      if (!Number.isSafeInteger(values?.[key]) || values[key] < 0) throw new Error("Не удалось проверить изменения.");
      a("#import-" + prefix + "-" + key).textContent=String(values[key]);
    }
  }
  dialog.returnValue="back";
  return new Promise(resolve=>{
    dialog.addEventListener("close",()=>resolve(dialog.returnValue==="import"),{once:true});
    dialog.showModal();
  });
}
async function sn() {
  const response = await fetch('/api/organizer/mode', { cache: 'no-store' });
  if (!response.ok) throw new Error('Не удалось определить способ входа.');
  const { mode } = await response.json();
  if (!['legacy','migrate','accounts'].includes(mode)) throw new Error('Неизвестный способ входа.');
  return new Promise(resolve => {
    const dialog = a('#admin-login'), form = a('#admin-login-form'), input = a('#admin-password');
    const email = a('#admin-email'), error = a('#admin-login-error');
    const submit = form.querySelector('button[type="submit"]'), toggle = a('#admin-password-toggle');
    const legacy = a('#admin-legacy-login');
    a('#admin-legacy-field').hidden = mode !== 'migrate';
    const useLegacy = () => mode === 'legacy' || (mode === 'migrate' && legacy.checked);
    const refresh = () => {
      const personal = !useLegacy();
      a('#admin-email-field').hidden = !personal;
      a('#admin-forgot-link').hidden = !personal;
      email.required = personal;
      email.disabled = !personal;
      dialog.querySelector('.admin-login-intro').textContent = personal ? 'Войдите в свою учётную запись.' : 'Введите пароль, чтобы открыть кабинет.';
    };
    legacy.addEventListener('change', refresh);
    showFormValidation(form, error, { password:'Введите пароль организатора.', email:'Введите адрес электронной почты.' });
    dialog.addEventListener('cancel', event => event.preventDefault());
    toggle.addEventListener('click', () => {
      const visible = input.type === 'password';
      input.type = visible ? 'text' : 'password';
      toggle.setAttribute('aria-pressed', String(visible));
      toggle.setAttribute('aria-label', visible ? 'Скрыть пароль' : 'Показать пароль');
      toggle.title = toggle.getAttribute('aria-label');
      input.focus();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      submit.textContent = 'Вход…';
      form.setAttribute('aria-busy','true');
      error.textContent = '';
      try {
        const payload = { password: input.value };
        if (!useLegacy()) payload.email = email.value;
        const login = await fetch('/api/login', { method:'POST', headers:{'Content-Type':'application/json'}, cache:'no-store', body:JSON.stringify(payload) });
        if (!login.ok) throw new Error((await login.json()).error || 'Не удалось войти.');
        if (!await Ct()) throw new Error('Не удалось открыть кабинет.');
        input.value = '';
        dialog.close();
        resolve();
      } catch (failure) {
        systemMessageFromText(error,'error',failure.message || 'Не удалось войти','Проверьте данные и попробуйте ещё раз.');
        (useLegacy() ? input : email).focus();
      } finally {
        submit.disabled=false;
        submit.textContent='Войти';
        form.removeAttribute('aria-busy');
      }
    });
    refresh();
    dialog.showModal();
    (useLegacy() ? input : email).focus();
  });
}
