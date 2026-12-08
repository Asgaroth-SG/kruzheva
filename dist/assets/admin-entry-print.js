import { entryListDisplayRows } from "./reservations-csv.js?v=sector-names";

async function preparePrint() {
  const status = document.getElementById("entry-print-status");
  const table = document.getElementById("entry-print-list");
  const print = document.getElementById("print");
  const event = new URLSearchParams(location.search).get("event");
  const read = path => fetch(path, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(12000) });
  print.addEventListener("click", () => { if (!print.disabled) window.print(); });
  try {
    if (!event) throw new Error("Выберите концерт в кабинете организатора.");
    const key = new URLSearchParams({ event });
    const csv = await read("/api/admin/entry-list?" + key);
    if (csv.status === 401) throw new Error("Снова войдите в кабинет организатора.");
    if (!csv.ok || !csv.headers.get("content-type")?.startsWith("text/csv")) throw new Error("Не удалось загрузить список. Проверьте выбранный концерт.");
    const rows = entryListDisplayRows(await csv.text());
    const snapshot = new Date();
    const publicResponse = await read("/api/public?" + new URLSearchParams({ event, occupancy: "hall" }));
    if (!publicResponse.ok) throw new Error("Не удалось проверить сведения о концерте. Обновите страницу.");
    const publicState = await publicResponse.json();
    const published = publicState.workspace?.events?.find(item => item.id === event)?.published;
    if (!published?.title) throw new Error("Опубликованный концерт больше не найден.");
    document.getElementById("event-title").textContent = published.title;
    document.getElementById("event-details").textContent = [published.date?.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3.$2.$1"), published.time, published.venue?.name].filter(Boolean).join(" · ");
    document.getElementById("snapshot").textContent = "Список получен " + new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "short", timeStyle: "short",
    }).format(snapshot) + " · Мест: " + rows.length;
    const body = table.tBodies[0];
    for (const values of rows) {
      const row = body.insertRow();
      for (const value of values) row.insertCell().textContent = value;
    }
    status.textContent = rows.length ? "" : "На этот концерт нет действующих приглашений.";
    print.disabled = !rows.length;
    table.hidden = false;
  } catch (error) {
    status.textContent = error instanceof Error && error.name === "Error"
      ? error.message : "Не удалось загрузить список. Откройте свежую версию из кабинета.";
  }
}

if (typeof document !== "undefined") await preparePrint();
