import { STRINGS } from "./i18n.js";

// ---------------------------------------------------------------- config

const TIMEEDIT_URL = "https://cloud.timeedit.net/liu/web/schema/ri.json";
const DAY_START = 7 * 60;          // timeline start, minutes after midnight
const DAY_END = 22 * 60;           // timeline end
const MERGE_GAP = 30;              // gaps shorter than this count as still booked
const SOON = 30;                   // a free room turns orange this many minutes before a booking
const REFRESH_MS = 5 * 60 * 1000;
const AXIS_HOURS = [8, 10, 12, 14, 16, 18, 20];

// ---------------------------------------------------------------- helpers

const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, "0");
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toMinutes = hhmm => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const toClock = min => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const minutesNow = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const percent = min => Math.min(100, Math.max(0, ((min - DAY_START) / (DAY_END - DAY_START)) * 100));
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const startOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

const storage = {
  get: key => { try { return localStorage.getItem(key); } catch { return null; } },
  set: (key, value) => { try { localStorage.setItem(key, value); } catch {} },
};

// ---------------------------------------------------------------- state

const state = {
  rooms: [],                 // [{ name, id }] from rooms.json
  day: startOfDay(),
  lang: storage.get("lang") || (navigator.language?.toLowerCase().startsWith("sv") ? "sv" : "en"),
  theme: storage.get("theme") || "auto",
  bookings: null,            // Map<roomName, Booking[]> for state.day
  fetchedAt: 0,
  updatedAt: null,
  request: 0,                // guards against out-of-order responses
  open: new Set(),           // rooms whose booking list is expanded
  widgetCode: null,
};
const text = () => STRINGS[state.lang];

// ---------------------------------------------------------------- data

async function fetchBookings(rooms, day) {
  const date = isoDate(day);
  const compact = date.replaceAll("-", "");
  const url = `${TIMEEDIT_URL}?h=t&sid=3&p=${compact}.x,${compact}.x` +
    `&objects=${rooms.map(r => r.id).join(",")}&ox=0&types=0&fe=0&_=${Date.now()}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`TimeEdit responded ${res.status}`);
  return parseReservations(await res.json(), rooms, date);
}

function parseReservations(json, rooms, date) {
  const column = name => json.columnheaders.indexOf(name);
  const col = {
    room: column("Lokal"),
    type: column("Undervisningstyp"),
    course: column("Kurs"),
    teacher: column("Lärare"),
    info: column("Information till student"),
  };
  const byRoom = new Map(rooms.map(r => [r.name, []]));

  for (const r of json.reservations ?? []) {
    const value = i => (i >= 0 && r.columns[i]) || "";
    const booking = {
      start: r.startdate < date ? 0 : toMinutes(r.starttime),   // started on an earlier day
      end: r.enddate > date ? 24 * 60 : toMinutes(r.endtime),    // continues past midnight
      type: value(col.type),
      course: value(col.course),
      teacher: value(col.teacher),
      info: value(col.info),
    };
    booking.exam = /tentamen/i.test(booking.type);
    // One reservation can list several rooms, e.g. "Bifrost, Valhall".
    for (const name of value(col.room).split(",")) byRoom.get(name.trim())?.push(booking);
  }
  for (const list of byRoom.values()) list.sort((a, b) => a.start - b.start);
  return byRoom;
}

// `now` is minutes after midnight for today, or null for another day.
function roomStatus(bookings, now, s) {
  if (now === null) {
    return bookings.length
      ? { kind: "busy", label: s.bookings(bookings.length) }
      : { kind: "free", label: s.freeAllDay };
  }

  const current = bookings.find(b => b.start <= now && now < b.end);
  if (current) {
    let end = current.end;
    for (const b of bookings) if (b.start < end + MERGE_GAP && b.end > end) end = b.end;
    if (end >= 24 * 60) return { kind: "busy", label: s.busyRest };
    const next = bookings.find(b => b.start >= end);
    return {
      kind: "busy",
      label: next ? s.freeWindow(toClock(end), toClock(next.start)) : s.freeFrom(toClock(end)),
    };
  }

  const next = bookings.find(b => b.start > now);
  if (!next) return { kind: "free", label: s.freeRest };
  return { kind: next.start - now <= SOON ? "soon" : "free", label: s.freeUntil(toClock(next.start)) };
}

// ---------------------------------------------------------------- rendering

function renderStaticText() {
  const s = text();
  document.documentElement.lang = state.lang;
  document.title = s.ui.title;
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = s.ui[el.dataset.t];
  for (const el of document.querySelectorAll("[data-html]")) el.innerHTML = s.ui[el.dataset.html];
  for (const el of document.querySelectorAll("[data-label]")) el.setAttribute("aria-label", s.ui[el.dataset.label]);

  segmented($("theme"), Object.entries(s.themes), state.theme, value => {
    state.theme = value;
    storage.set("theme", value);
    applyTheme();
    renderStaticText();
  });
  segmented($("lang"), [["sv", "Svenska"], ["en", "English"]], state.lang, value => {
    state.lang = value;
    storage.set("lang", value);
    renderStaticText();
    render();
  });
}

function segmented(container, options, selected, onSelect) {
  container.innerHTML = options
    .map(([value, label]) => `<button type="button" data-value="${value}" aria-pressed="${value === selected}">${label}</button>`)
    .join("");
  for (const btn of container.children) btn.onclick = () => onSelect(btn.dataset.value);
}

function applyTheme() {
  if (state.theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = state.theme;
}

function renderDayPicker() {
  const s = text();
  const today = startOfDay();
  const days = [0, 1, 2].map(n => addDays(today, n));
  const label = (d, n) => n === 0 ? s.today : n === 1 ? s.tomorrow
    : d.toLocaleDateString(s.locale, { weekday: "short", day: "numeric" });
  const selected = String(days.findIndex(d => isoDate(d) === isoDate(state.day)));

  segmented($("days"), days.map((d, n) => [String(n), label(d, n)]), selected, value => selectDay(days[value]));
  $("date").textContent = state.day.toLocaleDateString(s.locale, { weekday: "long", day: "numeric", month: "long" });
}

function render() {
  renderDayPicker();
  if (!state.bookings) return;

  const s = text();
  const isToday = isoDate(state.day) === isoDate(new Date());
  const now = isToday ? minutesNow() : null;
  const rooms = state.rooms.map(room => {
    const bookings = state.bookings.get(room.name) ?? [];
    return { room, bookings, status: roomStatus(bookings, now, s.status) };
  });

  $("rooms").innerHTML = rooms.map(r => roomHtml(r, now)).join("");

  const free = rooms.filter(r => r.status.kind !== "busy").length;
  $("ring").setAttribute("stroke-dasharray", `${(free / rooms.length) * 100} 100`);
  $("ring").style.stroke = free ? "" : "var(--red)";
  $("summary").textContent = isToday ? s.summaryNow(free, rooms.length) : s.summaryDay(free, rooms.length);
  $("summary-hint").textContent = !isToday ? s.hintDay : free ? s.hintNow : s.hintAllBusy;
  $("updated").textContent = s.updated(state.updatedAt.toLocaleTimeString(s.locale, { hour: "2-digit", minute: "2-digit" }));
}

function roomHtml({ room, bookings, status }, now) {
  const s = text();
  const blocks = bookings.map(b => {
    const left = percent(b.start);
    const width = percent(b.end) - left;
    if (width <= 0) return "";
    const label = escapeHtml(`${toClock(b.start)} ${b.course || b.type || s.booking}`);
    return `<i class="${b.exam ? "exam" : ""}" style="left:${left}%;width:${width}%" title="${label}"><span>${label}</span></i>`;
  }).join("");

  const nowLine = now !== null && now >= DAY_START && now <= DAY_END
    ? `<span class="now" style="left:${percent(now)}%"></span>` : "";

  const list = bookings.length
    ? bookings.map(b => {
        const title = [b.type || s.booking, b.course].filter(Boolean).join(" · ");
        const extra = [b.teacher, b.info].filter(Boolean).join(" · ");
        return `<li><time>${toClock(b.start)}–${toClock(b.end)}</time>` +
          `<span>${escapeHtml(title)}${extra ? `<small>${escapeHtml(extra)}</small>` : ""}</span></li>`;
      }).join("")
    : `<li class="empty">${s.noBookings}</li>`;

  const name = escapeHtml(room.name);
  return `<details class="room" data-room="${name}"${state.open.has(room.name) ? " open" : ""}>
    <summary>
      <span class="info"><span class="dot ${status.kind}"></span><span class="name">${name}</span><span class="status">${escapeHtml(status.label)}</span></span>
      <span class="bar">${blocks}${nowLine}</span>
    </summary>
    <ul class="bookings">${list}</ul>
  </details>`;
}

// ---------------------------------------------------------------- actions

async function load() {
  const request = ++state.request;
  state.fetchedAt = Date.now();
  $("refresh").classList.add("loading");
  $("error").hidden = true;
  if (!state.bookings) $("summary-hint").textContent = text().loading;

  try {
    const bookings = await fetchBookings(state.rooms, state.day);
    if (request !== state.request) return;   // a newer request has been started
    state.bookings = bookings;
    state.updatedAt = new Date();
    render();
  } catch (err) {
    if (request !== state.request) return;
    console.error(err);
    $("error").textContent = text().error;
    $("error").hidden = false;
  } finally {
    if (request === state.request) $("refresh").classList.remove("loading");
  }
}

function selectDay(day) {
  state.day = startOfDay(day);
  state.bookings = null;
  render();
  load();
}

// Re-render every minute so statuses follow the clock; refetch when the data is stale.
function tick() {
  if (document.hidden) return;
  if (Date.now() - state.fetchedAt > REFRESH_MS) load();
  else render();
}

async function copyWidgetCode() {
  const button = $("copy");
  window.goatcounter?.count?.({ path: "widget-copy", event: true });
  try {
    if (!state.widgetCode) throw new Error("widget code not loaded");
    await navigator.clipboard.writeText(state.widgetCode);
    button.textContent = text().ui.widgetCopied;
    setTimeout(() => (button.textContent = text().ui.widgetCopy), 2000);
  } catch {
    location.href = "widget.js";   // clipboard blocked or code not loaded: show the file instead
  }
}

// ---------------------------------------------------------------- init

$("axis").innerHTML = AXIS_HOURS.map(h => `<span style="left:${percent(h * 60)}%">${pad(h)}</span>`).join("");

$("refresh").onclick = load;
$("prev").onclick = () => selectDay(addDays(state.day, -1));
$("next").onclick = () => selectDay(addDays(state.day, 1));
$("copy").onclick = copyWidgetCode;

// <details> "toggle" does not bubble, so listen in the capture phase.
$("rooms").addEventListener("toggle", e => {
  const name = e.target.dataset.room;
  if (e.target.open) state.open.add(name); else state.open.delete(name);
}, true);

// Fetch the widget code only once someone opens the widget panel.
$("widget").addEventListener("toggle", async () => {
  if (state.widgetCode) return;
  try { state.widgetCode = await (await fetch("widget.js")).text(); } catch {}
});

document.addEventListener("visibilitychange", tick);
setInterval(tick, 60 * 1000);

applyTheme();
renderStaticText();
render();

try {
  state.rooms = await (await fetch("rooms.json")).json();
  load();
} catch (err) {
  console.error(err);
  $("error").textContent = text().error;
  $("error").hidden = false;
}
