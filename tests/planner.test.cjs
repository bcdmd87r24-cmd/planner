const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { webcrypto } = require("node:crypto");
const { runInNewContext } = require("node:vm");

const source = readFileSync(require.resolve("../script.js"), "utf8");
const html = readFileSync(require.resolve("../index.html"), "utf8");

class Element {
  constructor() {
    this.attributes = {};
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.classList = { add() {} };
    this.isConnected = true;
  }
  setAttribute(key, value) { this.attributes[key] = value; }
  removeAttribute(key) { delete this.attributes[key]; }
  addEventListener(type, listener) { this.listeners[type] = listener; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children.flatMap((node) => node.fragment ? node.children : [node]); }
  click() {
    if (!this.disabled) this.listeners.click?.({ currentTarget: this });
  }
  focus() {}
  remove() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  querySelector(selector) {
    assert.equal(selector, '[aria-current="date"]');
    return this.children.find((child) => child.attributes["aria-current"] === "date");
  }
  reportValidity() {
    const days = Number(this.elements.backupReminderDays.value);
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(this.elements.reviewTime.value) &&
      Number.isInteger(days) && days >= 1 && days <= 365;
  }
}

function openApp(storage = new Map(), date = [2027, 0, 1, 0, 1]) {
  let clock = date;
  let tick;
  const documentListeners = {};
  const elements = Object.fromEntries(
    [...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new Element()])
  );
  const form = elements["settings-form"];
  form.elements = { reviewTime: {}, backupReminderDays: {} };
  const nav = Object.fromEntries([...html.matchAll(/data-view="([^"]+)"/g)].map(([, view]) => {
    const button = new Element();
    button.dataset.view = view;
    return [view, button];
  }));
  const document = {
    addEventListener: (type, listener) => { documentListeners[type] = listener; },
    body: new Element(),
    getElementById: (id) => elements[id],
    querySelectorAll: (selector) => {
      assert.equal(selector, "[data-view]");
      return Object.values(nav);
    },
    createElement: () => new Element(),
    createDocumentFragment: () => Object.assign(new Element(), { fragment: true }),
    createTextNode: (value) => value
  };
  class FixedDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : clock));
    }
  }
  const context = {
    document,
    setInterval: (callback) => { tick = callback; },
    Date: FixedDate,
    Blob,
    setTimeout: () => {},
    URL: { createObjectURL: (blob) => { document.download = blob; return "blob:test"; } },
    crypto: webcrypto,
    confirm: () => true,
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    FormData: class {
      constructor(node) { this.node = node; }
      get(key) { return this.node.elements[key].value; }
    }
  };
  runInNewContext(source, context, { filename: "script.js" });
  return { elements, form, nav, document, setClock: (...args) => { clock = args; }, tick, documentListeners, evaluate: (code) => runInNewContext(code, context), submit: () => form.listeners.submit({ preventDefault() {} }) };
}

test("месяцы, дата и дневные кнопки открывают правильный календарный день", () => {
  const { elements } = openApp();
  const dates = elements.dates;
  const current = () => dates.querySelector('[aria-current="date"]')?.dataset.date;
  assert.equal(current(), "2027-01-01");
  elements["previous-month"].click();
  assert.equal(dates.children[0].dataset.date, "2026-11-30");
  elements["next-month"].click();
  assert.equal(dates.children[0].dataset.date, "2026-12-28");
  elements.yesterday.click();
  assert.equal(elements.calendar.hidden, true);
  assert.equal(elements.day.hidden, false);
  const yesterday = elements["day-title"].textContent;
  elements["next-day"].click();
  assert.notEqual(elements["day-title"].textContent, yesterday);
  elements["previous-day"].click();
  assert.equal(elements["day-title"].textContent, yesterday);
  elements.back.click();
  dates.children.find((cell) => cell.dataset.date === "2026-12-31").click();
  assert.equal(elements["day-title"].textContent, yesterday);
  elements.back.click();
  elements.tomorrow.click();
  const tomorrow = elements["day-title"].textContent;
  elements.back.click();
  dates.children.find((cell) => cell.dataset.date === "2027-01-02").click();
  assert.equal(elements["day-title"].textContent, tomorrow);
  elements.back.click();
  elements["next-month"].click();
  elements.today.click();
  assert.equal(current(), "2027-01-01");
});

test("настройки и стартовые разделы сохраняются после повторного открытия", () => {
  const storage = new Map();
  const app = openApp(storage);
  app.nav.settings.click();
  assert.equal(app.elements.settings.hidden, false);
  app.form.elements.reviewTime.value = "09:30";
  app.form.elements.backupReminderDays.value = "12";
  app.submit();
  const saved = JSON.parse(storage.get("planner.v1"));
  assert.equal(saved.schemaVersion, 1);
  assert.equal(saved.type, "backup");
  assert.deepEqual(saved.sections.map(({ id }) => id), ["personal", "business", "medication"]);
  assert.deepEqual(saved.events, []);
  assert.deepEqual(saved.marks, []);

  const reopened = openApp(storage);
  reopened.nav.settings.click();
  assert.equal(reopened.form.elements.reviewTime.value, "09:30");
  assert.equal(reopened.form.elements.backupReminderDays.value, 12);
  reopened.form.elements.backupReminderDays.value = "0";
  reopened.submit();
  assert.deepEqual(JSON.parse(storage.get("planner.v1")), saved);
  reopened.nav.sections.click();
  assert.equal(reopened.elements.sections.hidden, false);
  assert.deepEqual(reopened.elements["section-list"].children.map((item) => item.dataset.sectionId),
    ["personal", "business", "medication"]);
});

test("повреждённая запись остаётся в хранилище", () => {
  const storage = new Map([["planner.v1", "{broken"]]);
  const app = openApp(storage);
  assert.equal(app.elements["storage-error"].hidden, false);
  app.nav.settings.click();
  app.submit();
  assert.equal(storage.get("planner.v1"), "{broken");
});

test("прямой переход открывает високосный месяц, свайпы меняют месяц только по горизонтали", () => {
  const { elements } = openApp();
  elements["jump-year"].value = "2028";
  elements["jump-month"].value = "1";
  elements["jump-form"].listeners.submit({ preventDefault() {} });
  assert.equal(elements.dates.children[0].dataset.date, "2028-01-31");
  assert.ok(elements.dates.children.some((cell) => cell.dataset.date === "2028-02-29"));
  const { pointerdown, pointercancel, pointerup, click } = elements.dates.listeners;
  const gesture = (x, y) => ({ pointerType: "touch", isPrimary: true, pointerId: 1, clientX: x, clientY: y });
  pointerdown(gesture(140, 30));
  pointerup(gesture(65, 135));
  assert.equal(elements["jump-month"].value, "1");
  pointerdown(gesture(140, 30));
  pointerup(gesture(65, 35));
  assert.equal(elements["jump-month"].value, "2");
  let stopped = false;
  click({ detail: 1, stopPropagation() { stopped = true; } });
  assert.equal(stopped, true);
  pointerdown(gesture(60, 30));
  pointerup(gesture(145, 34));
  assert.equal(elements["jump-month"].value, "1");
  pointerdown(gesture(60, 30));
  pointercancel(gesture(60, 30));
  pointerup(gesture(145, 34));
  assert.equal(elements["jump-month"].value, "1");
});

test("фильтры дня и календаря независимы, возврат сохраняет месяц и фильтр", () => {
  const storage = new Map();
  openApp(storage).submit();
  const data = JSON.parse(storage.get("planner.v1"));
  data.events = [
    { sectionId: "personal", startDate: "2027-02-02", time: "12:00", title: "Событие A" },
    { sectionId: "business", startDate: "2027-02-02", time: "09:00", title: "Событие B" }
  ];
  storage.set("planner.v1", JSON.stringify(data));
  const { elements } = openApp(storage);
  const change = (id, value) => {
    elements[id].value = value;
    elements[id].listeners.change({ currentTarget: elements[id] });
  };
  elements["next-month"].click();
  change("calendar-filter", "personal");
  const date = elements.dates.children.find((cell) => cell.dataset.date === "2027-02-02");
  assert.equal(date.children[0].children.length, 1);
  date.click();
  assert.equal(elements["day-filter"].value, "");
  assert.equal(elements["day-events"].children.length, 2);
  assert.match(elements["day-events"].children[0].attributes["aria-label"], /09:00/);
  change("day-filter", "business");
  assert.equal(elements["day-events"].children.length, 1);
  elements.back.click();
  assert.equal(elements["jump-month"].value, "1");
  assert.equal(elements["calendar-filter"].value, "personal");
  date.click();
  assert.equal(elements["day-events"].children.length, 2);
});

test("создание и переименование раздела сохраняет UUID, цвет и результат после открытия", () => {
  const storage = new Map();
  const { elements, nav } = openApp(storage);
  nav.sections.click();
  const submit = () => elements["section-form"].listeners.submit({ preventDefault() {} });
  elements["section-name"].value = "  ";
  submit();
  assert.equal(storage.size, 0);
  elements["section-name"].value = "  Учёба  ";
  elements["section-color"].value = "#bbccdd";
  submit();
  const saved = () => JSON.parse(storage.get("planner.v1")).sections.at(-1);
  const initial = saved();
  assert.match(initial.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(initial.name, "Учёба");
  const section = elements["section-list"].children.find((item) => item.dataset.sectionId === initial.id);
  section.children.at(-1).click();
  elements["section-name"].value = "Курсы";
  submit();
  assert.deepEqual(saved(), { ...initial, name: "Курсы" });
  const reopened = openApp(storage).elements;
  assert.ok(reopened["calendar-filter"].children.some((option) => option.value === initial.id));
  assert.equal(reopened["section-list"].children.filter((item) => item.dataset.sectionId === initial.id).length, 1);
});

function saveEvent(app, values) {
  const { elements } = app;
  for (const [name, value] of Object.entries(values)) elements["event-" + name].value = value;
  elements["event-form"].listeners.submit({ preventDefault() {} });
}

test("форма сохраняет задачу и независимо отмечает два приёма лекарств", () => {
  const storage = new Map();
  const app = openApp(storage);
  const { elements } = app;
  elements["add-event"].click();
  saveEvent(app, { name: "Проверить отчёт", time: "10:00" });
  elements["add-event"].click();
  saveEvent(app, { name: "Условное лекарство", section: "medication", time: "", dosage: "" });
  assert.equal(elements["event-dialog"].open, true);
  assert.equal(JSON.parse(storage.get("planner.v1")).events.length, 1);
  saveEvent(app, { time: "08:00", dosage: "Условное назначение", repeat: "daily" });
  elements["add-event"].click();
  saveEvent(app, { name: "Условное лекарство", section: "medication", time: "20:00", dosage: "Условное назначение" });
  const events = JSON.parse(storage.get("planner.v1")).events;
  assert.equal(new Set(events.map(({ id }) => id)).size, 3);
  const reopened = openApp(storage);
  reopened.elements.dates.querySelector('[aria-current="date"]').click();
  const [morning, task, evening] = reopened.elements["day-events"].children;
  morning.children.at(-1).children[0].click();
  task.children.at(-1).children[0].click();
  const marks = JSON.parse(storage.get("planner.v1")).marks;
  assert.deepEqual(marks.map(({ eventId, status }) => [eventId, status]), [
    [events[1].id, "taken"], [events[0].id, "done"]
  ]);
  assert.equal(marks.some((mark) => mark.eventId === events[2].id), false);
  assert.ok(evening);
});

test("шесть повторов, границы серии и отсутствующие даты", () => {
  const app = openApp();
  const cases = [
    ["once", "2027-01-01", "2027-01-01", true],
    ["once", "2027-01-01", "2027-01-02", false],
    ["daily", "2027-01-01", "2027-01-02", true, "2027-01-02"],
    ["daily", "2027-01-01", "2027-01-03", false, "2027-01-02"],
    ["weekdays", "2027-01-01", "2027-01-04", true],
    ["weekdays", "2027-01-01", "2027-01-05", false],
    ["weekly", "2027-01-01", "2027-01-08", true],
    ["weekly", "2027-01-01", "2027-01-09", false],
    ["monthly", "2027-01-31", "2027-02-28", false],
    ["monthly", "2027-01-31", "2027-03-31", true],
    ["yearly", "2028-02-29", "2029-02-28", false],
    ["yearly", "2028-02-29", "2032-02-29", true]
  ];
  for (const [type, startDate, date, expected, endDate = null] of cases) {
    const event = { startDate, recurrence: { type, days: [1], endDate } };
    assert.equal(app.evaluate("occursOn(" + JSON.stringify(event) + "," + JSON.stringify(date) + ")"), expected);
  }
});

test("изменение и завершение серии сохраняют отметки, история разделяет дела и лекарства", () => {
  const storage = new Map();
  const app = openApp(storage, [2026, 11, 30, 0, 1]);
  const { elements } = app;
  elements["add-event"].click();
  saveEvent(app, { name: "Серия", date: "2026-12-30", repeat: "daily", time: "09:00" });
  elements["add-event"].click();
  saveEvent(app, { name: "Тестовый приём", date: "2026-12-31", section: "medication", time: "20:00", dosage: "Условно" });
  app.setClock(2027, 0, 1, 0, 1);
  elements.yesterday.click();
  elements["day-events"].children[0].children.at(-1).children[0].click();
  elements["next-day"].click();
  elements["day-events"].children[0].children.at(-1).children[3].click();
  saveEvent(app, { name: "Новая серия", date: "2026-12-31" });
  assert.equal(elements["event-dialog"].open, true);
  saveEvent(app, { date: "2027-01-01" });
  const result = () => JSON.parse(storage.get("planner.v1"));
  const [original, , future] = result().events;
  assert.equal(original.recurrence.endDate, "2026-12-31");
  assert.notEqual(original.id, future.id);
  assert.equal(result().marks[0].eventId, original.id);
  elements["next-day"].click();
  elements["day-events"].children[0].children.at(-1).children[4].click();
  assert.equal(result().events[2].recurrence.endDate, "2027-01-01");
  elements["previous-day"].click();
  elements["day-events"].children[0].children.at(-1).children[2].click();
  assert.equal(result().marks.at(-1).status, "cancelled");
  app.nav.history.click();
  assert.equal(elements["history-list"].children.length, 2);
  assert.match(elements["overdue-list"].children[0].attributes["aria-label"], /Серия/);
  assert.match(elements["untaken-list"].children[0].attributes["aria-label"], /Тестовый приём/);
});

test("добавление доступно из открытого дня только до его перехода в прошлое", () => {
  const app = openApp();
  const { elements } = app;
  const add = elements["add-event"];
  elements.yesterday.click();
  assert.equal(add.hidden, true);
  add.click();
  assert.ok(!elements["event-dialog"].open);
  elements["next-day"].click();
  assert.equal(add.hidden, false);
  add.click();
  assert.equal(elements["event-dialog"].open, true);
  elements["event-close"].click();
  app.setClock(2027, 0, 2, 0, 1);
  app.tick();
  assert.equal(add.hidden, true);
  elements["next-day"].click();
  assert.equal(add.hidden, false);
});

test("события нельзя создать или перенести на вчера", () => {
  const app = openApp();
  const { elements } = app;
  elements["add-event"].click();
  saveEvent(app, { name: "Пробное дело", date: "2026-12-31", time: "09:00" });
  assert.equal(elements["event-dialog"].open, true);
  assert.equal(app.evaluate("model.events.length"), 0);
  saveEvent(app, { date: "2027-01-01" });
  assert.equal(app.evaluate("model.events[0].startDate"), "2027-01-01");
  elements.dates.querySelector('[aria-current="date"]').click();
  elements["day-events"].children[0].children.at(-1).children[3].click();
  saveEvent(app, { date: "2026-12-31" });
  assert.equal(elements["event-dialog"].open, true);
  assert.equal(app.evaluate("model.events[0].startDate"), "2027-01-01");
  saveEvent(app, { date: "2027-01-02" });
  assert.equal(app.evaluate("model.events[0].startDate"), "2027-01-02");
});

test("форма отклоняет неверную дату окончания и сохраняет событие без времени отдельной группой", () => {
  const storage = new Map();
  const app = openApp(storage);
  const { elements } = app;
  elements["add-event"].click();
  saveEvent(app, { name: "Без времени", repeat: "daily", end: "2026-12-31" });
  assert.equal(storage.size, 0);
  saveEvent(app, { repeat: "once", reminder: "10" });
  assert.equal(storage.size, 0);
  saveEvent(app, { reminder: "" });
  elements.dates.querySelector('[aria-current="date"]').click();
  assert.equal(elements["day-events"].children.length, 0);
  assert.equal(elements["untimed-group"].hidden, false);
  assert.equal(elements["untimed-events"].children.length, 1);
});

test("обзор открывает разделы, дата в календаре открывает все события", () => {
  const storage = new Map();
  const app = openApp(storage, [2027, 0, 1, 7, 59]);
  const { elements } = app;
  for (const [name, section, time] of [
    ["Личная задача", "personal", "07:50"],
    ["Рабочая задача", "business", "11:00"]
  ]) {
    elements["add-event"].click();
    saveEvent(app, { name, section, time });
  }
  app.nav.sections.click();
  elements["section-name"].value = "Учёба";
  elements["section-color"].value = "#429bff";
  elements["section-form"].listeners.submit({ preventDefault() {} });
  app.nav.calendar.click();
  assert.equal(elements["today-review"].hidden, true);
  elements["next-month"].click();
  elements.today.click();
  assert.equal(elements.review.hidden, false);
  assert.equal(elements["review-sections"].children[0].dataset.reviewDate, "2027-01-01");
  elements["review-back"].click();
  assert.equal(elements.calendar.hidden, false);
  assert.ok(elements.dates.querySelector('[aria-current="date"]'));
  app.setClock(2027, 0, 1, 8, 0);
  app.tick();
  assert.equal(elements["today-review"].hidden, false);
  assert.equal(elements.calendar.hidden, false);
  assert.deepEqual(JSON.parse(app.evaluate("JSON.stringify(reviewCounts(todayDate()))")), { upcoming: 1, missed: 1 });
  elements["today-review"].click();
  assert.equal(elements.review.hidden, false);
  const cards = elements["review-sections"].children;
  assert.equal(cards.length, 4);
  cards[0].children[0].click();
  assert.equal(elements["day-events"].children.length, 1);
  assert.equal(elements["day-filter"].hidden, true);
  elements.back.click();
  assert.equal(elements.review.hidden, false);
  cards[2].children[0].click();
  assert.equal(elements["day-empty"].hidden, false);
  elements.back.click();
  elements["review-back"].click();
  elements.dates.querySelector('[aria-current="date"]').click();
  assert.equal(elements["day-events"].children.length, 2);
  assert.equal(elements["day-filter"].hidden, false);
  elements.back.click();

  app.nav.settings.click();
  app.form.elements.reviewTime.value = "09:30";
  app.submit();
  assert.equal(elements["today-review"].hidden, true);
  const reopened = openApp(storage, [2027, 0, 1, 9, 31]);
  assert.equal(reopened.elements["today-review"].hidden, false);
});

test("напоминания с нулевым интервалом и через полночь пересчитываются без смены экрана", () => {
  const app = openApp(new Map(), [2027, 0, 1, 23, 39]);
  const { elements } = app;
  elements["add-event"].click();
  saveEvent(app, { name: "За полночь", date: "2027-01-02", time: "00:10", reminder: "30" });
  elements["add-event"].click();
  saveEvent(app, { name: "В момент события", date: "2027-01-01", time: "23:41", reminder: "0" });
  assert.equal(elements.reminders.hidden, true);
  elements.dates.querySelector('[aria-current="date"]').click();
  const row = elements["day-events"].children[0];
  assert.equal(row.dataset.due, "false");
  app.setClock(2027, 0, 1, 23, 40);
  app.documentListeners.visibilitychange();
  assert.equal(elements["reminder-list"].children.length, 1);
  assert.equal(elements.day.hidden, false);
  app.setClock(2027, 0, 1, 23, 41);
  app.tick();
  assert.equal(elements["reminder-list"].children.length, 2);
  assert.equal(row.dataset.due, "true");
  row.children.at(-1).children[0].click();
  assert.equal(elements["reminder-list"].children.length, 1);
  app.setClock(2027, 0, 2, 0, 1);
  app.documentListeners.visibilitychange();
  assert.equal(elements.dates.querySelector('[aria-current="date"]').dataset.date, "2027-01-02");
  assert.equal(elements.day.hidden, false);
});

function importedEvent(overrides = {}) {
  return {
    id: "a5cc3b6a-b718-4e5a-aeb7-2d609817bd37",
    kind: "task", title: "Пробное событие", sectionId: "business",
    startDate: "2027-01-01", time: "09:00", comment: "", reminderMinutes: null,
    recurrence: { type: "once", days: [], endDate: null },
    seriesCancelled: false, dosage: null, ...overrides
  };
}

async function chooseImport(app, text) {
  const input = app.elements["import-file"];
  input.files = [{ name: "events.json", text: async () => text }];
  await input.listeners.change();
}

function eventFile(...events) {
  return JSON.stringify({ schemaVersion: 1, type: "events", events });
}

test("импорт требует подтверждения, отменяется и не дублирует события", async () => {
  const storage = new Map();
  const app = openApp(storage);
  const task = importedEvent();
  const medicine = importedEvent({ id: "af8cfab6-829a-4034-8e18-1c81ee3d016a",
    kind: "medication", sectionId: "medication", title: "Синтетический приём", dosage: "Условно" });
  const { elements } = app;
  await chooseImport(app, eventFile(task, medicine));
  assert.equal(elements["import-preview"].children.length, 2);
  assert.equal(storage.size, 0);
  elements["import-cancel"].click();
  elements["import-confirm"].click();
  assert.equal(storage.size, 0);
  await chooseImport(app, eventFile(task, medicine));
  elements["import-confirm"].click();
  assert.equal(JSON.parse(storage.get("planner.v1")).events.length, 2);
  const reopened = openApp(storage);
  await chooseImport(reopened, "\uFEFF" + eventFile(task, medicine));
  assert.equal(reopened.elements["import-confirm"].disabled, true);
  reopened.elements["import-confirm"].click();
  assert.equal(JSON.parse(storage.get("planner.v1")).events.length, 2);
});

test("конфликт ID сохраняет локальную отмену и позволяет добавить новые события", async () => {
  const storage = new Map();
  const app = openApp(storage);
  const cancelled = importedEvent({ seriesCancelled: true });
  await chooseImport(app, eventFile(cancelled));
  app.elements["import-confirm"].click();
  const snapshot = JSON.parse(storage.get("planner.v1"));
  const fresh = importedEvent({ id: "a101ae81-93ed-4213-9755-ae388f9a68c2" });
  await chooseImport(app, eventFile(importedEvent(), fresh));
  assert.equal(app.elements["import-confirm"].disabled, false);
  app.elements["import-confirm"].click();
  const actual = JSON.parse(storage.get("planner.v1"));
  assert.deepEqual(actual.events, [...snapshot.events, fresh]);
  assert.deepEqual(actual.marks, snapshot.marks);
  assert.equal(app.evaluate("dayEvents('2027-01-01', '').length"), 1);
});

test("импорт пропускает прошедшие даты и перепроверяет предпросмотр после полуночи", async () => {
  const app = openApp();
  const { elements } = app;
  const yesterday = importedEvent({ id: "a101ae81-93ed-4213-9755-ae388f9a68c2",
    startDate: "2026-12-31", recurrence: { type: "daily", days: [], endDate: null } });
  const today = importedEvent();
  const tomorrow = importedEvent({ id: "af8cfab6-829a-4034-8e18-1c81ee3d016a", startDate: "2027-01-02" });
  await chooseImport(app, eventFile(yesterday));
  assert.equal(elements["import-confirm"].disabled, true);
  await chooseImport(app, eventFile(yesterday, today, tomorrow));
  app.setClock(2027, 0, 2, 0, 1);
  elements["import-confirm"].click();
  assert.equal(app.evaluate("model.events.length"), 0);
  elements["import-confirm"].click();
  assert.equal(app.evaluate("model.events.length"), 1);
  assert.equal(app.evaluate("model.events[0].startDate"), "2027-01-02");
  await chooseImport(app, eventFile(yesterday, today, tomorrow));
  assert.equal(elements["import-confirm"].disabled, true);
});

test("неверный JSON или одна неверная запись отменяют импорт целиком", async () => {
  const storage = new Map();
  const app = openApp(storage);
  const task = importedEvent();
  for (const text of ["{broken", JSON.stringify({ schemaVersion: 2, type: "events", events: [] }),
    eventFile(task, task), eventFile(task, importedEvent({ sectionId: "unknown" })),
    eventFile(importedEvent({ startDate: "2027-02-29" })),
    eventFile(importedEvent({ recurrence: { type: "weekdays", days: [1, 1], endDate: null } })),
    eventFile(importedEvent({ reminderMinutes: undefined }))]) {
    await chooseImport(app, text);
    assert.equal(app.elements["import-actions"].hidden, true);
    app.elements["import-confirm"].click();
    assert.equal(storage.size, 0);
  }
});

async function chooseBackup(app, backup) {
  const field = app.elements["backup-file"];
  field.files = [{ text: async () => JSON.stringify(backup) }];
  await field.listeners.change();
}

test("скачивание копии и полное восстановление переносят настройки, события и отметки", async () => {
  const original = openApp(new Map(), [2027, 0, 1, 10, 0]);
  const task = importedEvent();
  await chooseImport(original, eventFile(task));
  original.elements["import-confirm"].click();
  original.elements.dates.querySelector('[aria-current="date"]').click();
  original.elements["day-events"].children[0].children.at(-1).children[0].click();
  original.form.elements.reviewTime.value = "11:30";
  original.submit();
  assert.equal(original.elements["backup-reminder"].hidden, false);
  original.elements["backup-export"].click();
  const backup = JSON.parse(await original.document.download.text());
  assert.equal(backup.marks[0].status, "done");
  assert.equal(backup.settings.lastBackupDate, "2027-01-01");
  assert.equal(original.elements["backup-reminder"].hidden, true);
  original.setClock(2027, 0, 7, 10, 0);
  original.tick();
  assert.equal(original.elements["backup-reminder"].hidden, true);
  original.setClock(2027, 0, 8, 10, 0);
  original.tick();
  assert.equal(original.elements["backup-reminder"].hidden, false);
  const storage = new Map();
  const fresh = openApp(storage, [2027, 0, 2, 10, 0]);
  await chooseBackup(fresh, backup);
  assert.equal(storage.size, 0);
  fresh.elements["backup-cancel"].click();
  fresh.elements["backup-confirm"].click();
  assert.equal(storage.size, 0);
  await chooseBackup(fresh, backup);
  fresh.elements["backup-confirm"].click();
  assert.deepEqual(JSON.parse(storage.get("planner.v1")), backup);
  assert.equal(openApp(storage).form.elements.reviewTime.value, "11:30");
});

test("слияние не подменяет настройки, отметки и конфликтующие записи", async () => {
  const storage = new Map();
  const app = openApp(storage);
  const task = importedEvent();
  await chooseImport(app, eventFile(task));
  app.elements["import-confirm"].click();
  app.elements.dates.querySelector('[aria-current="date"]').click();
  app.elements["day-events"].children[0].children.at(-1).children[0].click();
  const previous = JSON.parse(storage.get("planner.v1"));
  const extra = importedEvent({ id: "af8cfab6-829a-4034-8e18-1c81ee3d016a", sectionId: "personal" });
  const skipped = importedEvent({ id: "a101ae81-93ed-4213-9755-ae388f9a68c2" });
  const backup = {
    ...previous,
    sections: previous.sections.map((section) => section.id === "business" ? { ...section, name: "Другой бизнес" } : section),
    events: [{ ...task, title: "Изменённое" }, extra, skipped],
    marks: [{ ...previous.marks[0], status: "cancelled" }, { eventId: skipped.id, date: skipped.startDate, status: "done" }],
    settings: { ...previous.settings, reviewTime: "12:00" }
  };
  await chooseBackup(app, backup);
  assert.equal(app.elements["backup-conflicts"].children.length, 5);
  app.elements["backup-confirm"].click();
  const actual = JSON.parse(storage.get("planner.v1"));
  assert.deepEqual(actual, { ...previous, events: [task, extra] });
  await chooseBackup(app, backup);
  assert.equal(app.elements["backup-confirm"].disabled, true);
  app.elements["backup-confirm"].click();
  assert.deepEqual(JSON.parse(storage.get("planner.v1")), actual);
});

test("повреждённая копия не изменяет текущие данные", async () => {
  const storage = new Map();
  const app = openApp(storage);
  const task = importedEvent();
  await chooseImport(app, eventFile(task));
  app.elements["import-confirm"].click();
  const snapshot = storage.get("planner.v1");
  const valid = JSON.parse(snapshot);
  for (const invalid of [
    { ...valid, schemaVersion: 2 },
    { ...valid, sections: [] },
    { ...valid, marks: [{ eventId: task.id, date: "2027-01-02", status: "done" }] },
    { ...valid, marks: [{ eventId: "missing", date: task.startDate, status: "done" }] }
  ]) {
    await chooseBackup(app, invalid);
    assert.equal(app.elements["backup-actions"].hidden, true);
    app.elements["backup-confirm"].click();
    assert.equal(storage.get("planner.v1"), snapshot);
  }
});
