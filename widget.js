// Datorsalar – Scriptable widget (iOS).
// Shows which LiU computer labs are free right now, using the same room list as the website.
// Widget parameter "en" switches to English.

const SITE = "https://philip4500.github.io/lediga-salar/";
const TIMEEDIT_URL = "https://cloud.timeedit.net/liu/web/schema/ri.json";
const DAY_START = 7 * 60, DAY_END = 22 * 60;   // timeline, minutes after midnight
const MERGE_GAP = 30;                          // gaps shorter than this count as still booked
const SOON = 30;                               // free room turns orange this long before a booking
const REFRESH_MIN = 10;

const LANG = String(args.widgetParameter || "").toLowerCase().startsWith("en") ? "en" : "sv";
const S = {
  sv: {
    title: "Datorsalar", free: "lediga", of: n => `av ${n} salar lediga`, updated: "uppdaterad", error: "Kunde inte hämta schemat",
    short: { until: t => `till ${t}`, from: t => `fr. ${t}`, rest: "resten", allDay: "hela dagen" },
    long: { until: t => `Ledig till ${t}`, from: t => `Ledig från ${t}`, window: (a, b) => `Ledig ${a}–${b}`, rest: "Ledig resten av dagen", allDay: "Bokad resten av dagen" },
  },
  en: {
    title: "Computer labs", free: "free", of: n => `of ${n} labs free`, updated: "updated", error: "Couldn't load schedule",
    short: { until: t => `until ${t}`, from: t => `from ${t}`, rest: "all day", allDay: "all day" },
    long: { until: t => `Free until ${t}`, from: t => `Free from ${t}`, window: (a, b) => `Free ${a}–${b}`, rest: "Free rest of day", allDay: "Booked rest of day" },
  },
}[LANG];

const dyn = (light, dark, alpha = 1) => Color.dynamic(new Color(light, alpha), new Color(dark, alpha));
const C = {
  bg: dyn("#ffffff", "#1c1c1e"),
  ink: dyn("#000000", "#ffffff"),
  muted: dyn("#3c3c43", "#ebebf5", 0.6),
  free: dyn("#34c759", "#30d158"),
  soon: dyn("#ff9500", "#ff9f0a"),
  busy: dyn("#ff3b30", "#ff453a"),
};

const fm = FileManager.local();
const file = name => fm.joinPath(fm.documentsDirectory(), `datorsalar-${name}`);
const pad = n => String(n).padStart(2, "0");
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toMinutes = hhmm => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const toClock = min => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

// ---------------------------------------------------------------- data

// The room list lives on the website, so new rooms show up without re-copying this script.
// The last good copy is cached for when the site can't be reached.
async function loadRooms() {
  try {
    const rooms = await new Request(SITE + "rooms.json").loadJSON();
    fm.writeString(file("rooms.json"), JSON.stringify(rooms));
    return rooms;
  } catch (err) {
    if (fm.fileExists(file("rooms.json"))) return JSON.parse(fm.readString(file("rooms.json")));
    throw err;
  }
}

async function loadStatuses(rooms, now) {
  const date = isoDate(new Date()), compact = date.replace(/-/g, "");
  const url = `${TIMEEDIT_URL}?h=t&sid=3&p=${compact}.x,${compact}.x&objects=${rooms.map(r => r.id).join(",")}&ox=0&types=0&fe=0`;
  const json = await new Request(url).loadJSON();
  const roomCol = json.columnheaders.indexOf("Lokal");
  const typeCol = json.columnheaders.indexOf("Undervisningstyp");

  const byRoom = new Map(rooms.map(r => [r.name, []]));
  for (const r of json.reservations || []) {
    const booking = {
      start: r.startdate < date ? 0 : toMinutes(r.starttime),
      end: r.enddate > date ? 24 * 60 : toMinutes(r.endtime),
      exam: /tentamen/i.test(r.columns[typeCol] || ""),
    };
    for (const name of (r.columns[roomCol] || "").split(",")) byRoom.get(name.trim())?.push(booking);
  }

  return rooms.map(({ name }) => {
    const bookings = byRoom.get(name).sort((a, b) => a.start - b.start);
    return { name, bookings, ...status(bookings, now) };
  });
}

function status(bookings, now) {
  const current = bookings.find(b => b.start <= now && now < b.end);
  if (current) {
    let end = current.end;
    for (const b of bookings) if (b.start < end + MERGE_GAP && b.end > end) end = b.end;
    if (end >= 24 * 60) return { kind: "busy", short: S.short.allDay, long: S.long.allDay };
    const next = bookings.find(b => b.start >= end);
    return {
      kind: "busy",
      short: S.short.from(toClock(end)),
      long: next ? S.long.window(toClock(end), toClock(next.start)) : S.long.from(toClock(end)),
    };
  }
  const next = bookings.find(b => b.start > now);
  if (!next) return { kind: "free", short: S.short.rest, long: S.long.rest };
  return {
    kind: next.start - now <= SOON ? "soon" : "free",
    short: S.short.until(toClock(next.start)),
    long: S.long.until(toClock(next.start)),
  };
}

// Anonymous usage count: one hit per device and day (GoatCounter, no personal data).
async function ping() {
  try {
    const today = isoDate(new Date());
    if (fm.fileExists(file("ping.txt")) && fm.readString(file("ping.txt")) === today) return;
    await new Request(`https://lediga-salar.goatcounter.com/count?p=widget-${config.widgetFamily || "app"}&t=Widget&e=true&rnd=${Math.random()}`).load();
    fm.writeString(file("ping.txt"), today);
  } catch {}
}

// ---------------------------------------------------------------- drawing

function dot(stack, kind, size) {
  const d = stack.addStack();
  d.size = new Size(size, size);
  d.cornerRadius = size / 2;
  d.backgroundColor = C[kind];
}

function addText(stack, value, font, color, lines = 1) {
  const t = stack.addText(value);
  t.font = font;
  t.textColor = color;
  t.lineLimit = lines;
  return t;
}

function timeline(bookings, now, width, height) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const dark = Device.isUsingDarkAppearance();
  const x = min => Math.max(0, Math.min(width, ((min - DAY_START) / (DAY_END - DAY_START)) * width));

  const track = new Path();
  track.addRoundedRect(new Rect(0, 0, width, height), height / 2, height / 2);
  ctx.addPath(track);
  ctx.setFillColor(new Color("#787880", dark ? 0.32 : 0.16));
  ctx.fillPath();

  for (const b of bookings) {
    const a = x(b.start), z = x(b.end);
    if (z <= a) continue;
    ctx.setFillColor(new Color(b.exam ? "#ff9500" : "#ff3b30", 0.9));
    ctx.fillRect(new Rect(a, 0, z - a, height));
  }
  if (now >= DAY_START && now <= DAY_END) {
    ctx.setFillColor(new Color(dark ? "#0a84ff" : "#007aff"));
    ctx.fillRect(new Rect(x(now) - 1, 0, 2, height));
  }
  return ctx.getImage();
}

function header(w, rooms, size) {
  const free = rooms.filter(r => r.kind !== "busy").length;
  const row = w.addStack();
  row.centerAlignContent();
  addText(row, S.title, Font.boldSystemFont(size), C.ink);
  row.addSpacer();
  addText(row, `${free}/${rooms.length} ${S.free}`, Font.semiboldSystemFont(size - 3), free ? C.free : C.busy);
}

function small(w, rooms) {
  w.setPadding(14, 14, 14, 14);
  const free = rooms.filter(r => r.kind !== "busy");
  addText(w, String(free.length), Font.boldRoundedSystemFont(40), free.length ? C.free : C.busy);
  addText(w, S.of(rooms.length), Font.mediumSystemFont(12), C.muted);
  w.addSpacer();
  for (const r of free.slice(0, 3)) {
    const row = w.addStack();
    row.centerAlignContent();
    dot(row, r.kind, 7);
    row.addSpacer(5);
    addText(row, r.name, Font.semiboldSystemFont(12), C.ink);
    w.addSpacer(2);
  }
}

function medium(w, rooms) {
  const compact = rooms.length > 8;
  w.setPadding(12, 16, 12, 16);
  header(w, rooms, 15);
  w.addSpacer(8);
  const columns = w.addStack();
  columns.spacing = 14;
  const half = Math.ceil(rooms.length / 2);
  for (const part of [rooms.slice(0, half), rooms.slice(half)]) {
    const col = columns.addStack();
    col.layoutVertically();
    col.spacing = compact ? 3 : 5;
    for (const r of part) {
      const row = col.addStack();
      row.centerAlignContent();
      row.size = new Size(0, compact ? 16 : 18);
      dot(row, r.kind, 8);
      row.addSpacer(6);
      addText(row, r.name, Font.semiboldSystemFont(13), C.ink);
      row.addSpacer();
      addText(row, r.short, Font.systemFont(12), C.muted);
    }
  }
}

function large(w, rooms, now) {
  const compact = rooms.length > 8;
  w.setPadding(16, 16, 14, 16);
  header(w, rooms, 17);
  w.addSpacer(10);
  for (const r of rooms) {
    const row = w.addStack();
    row.centerAlignContent();
    dot(row, r.kind, 9);
    row.addSpacer(8);
    addText(row, r.name, Font.semiboldSystemFont(compact ? 14 : 15), C.ink);
    row.addSpacer();
    addText(row, r.long, Font.systemFont(13), C.muted);
    w.addSpacer(compact ? 3 : 4);
    const bar = w.addStack();
    bar.addSpacer(17);
    bar.addImage(timeline(r.bookings, now, 280, 5)).imageSize = new Size(280, 5);
    w.addSpacer(compact ? 4 : 8);
  }
  w.addSpacer();
  addText(w, `07–22 · ${S.updated} ${toClock(now)}`, Font.systemFont(10), C.muted);
}

// ---------------------------------------------------------------- main

async function build() {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.url = SITE;
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MIN * 60 * 1000);

  const d = new Date(), now = d.getHours() * 60 + d.getMinutes();
  let rooms;
  try {
    rooms = await loadStatuses(await loadRooms(), now);
  } catch {
    addText(w, S.error, Font.systemFont(13), C.muted, 2);
    return w;
  }

  const family = config.widgetFamily || "large";
  if (family === "small") small(w, rooms);
  else if (family === "medium") medium(w, rooms);
  else large(w, rooms, now);
  return w;
}

await ping();
const widget = await build();
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentLarge();
Script.complete();
