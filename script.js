"use strict";

const STORAGE_KEY = "planner.v1";
const MIN_YEAR = 2026;
const MAX_YEAR = 9999;
const dateFormat = new Intl.DateTimeFormat("ru", { dateStyle: "full" });
const monthFormat = new Intl.DateTimeFormat("ru", { month: "long" });
const get = (id) => document.getElementById(id);
const todayDate = () => new Date();
const dateKey = (date) => [
  date.getFullYear(),
  String(date.getMonth() + 1).padStart(2, "0"),
  String(date.getDate()).padStart(2, "0")
].join("-");
const addDays = (date, delta) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta);
const monthStart = (date, delta = 0) => new Date(date.getFullYear(), date.getMonth() + delta, 1);
const supported = (date) => date.getFullYear() >= MIN_YEAR && date.getFullYear() <= MAX_YEAR;
const monthName = (date) => {
  const name = monthFormat.format(date);
  return name[0].toUpperCase() + name.slice(1);
};

function defaultModel() {
  return {
    schemaVersion: 1,
    type: "backup",
    sections: [
      { id: "personal", name: "Личное", color: "#48D6B7" },
      { id: "business", name: "Бизнес", color: "#429BFF" },
      { id: "medication", name: "Лекарства", color: "#B99BFF" }
    ],
    events: [],
    marks: [],
    settings: { reviewTime: "08:00", backupReminderDays: 7, lastBackupDate: null }
  };
}

function showStorageError(message) {
  get("storage-error").textContent = message;
  get("storage-error").hidden = false;
}

function loadModel() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultModel();
    const saved = JSON.parse(raw);
    if (saved?.schemaVersion !== 1 || saved.type !== "backup" ||
        !Array.isArray(saved.sections) || !Array.isArray(saved.events) ||
        !Array.isArray(saved.marks) || !saved.settings) throw new Error("Invalid model");
    return saved;
  } catch {
    storageBlocked = true;
    showStorageError("Не удалось прочитать данные браузера. Сохранение отключено, существующая запись не изменена.");
    return defaultModel();
  }
}

let storageBlocked = false;
let model = loadModel();
let month = monthStart(todayDate());
let selectedDay = todayDate();
let currentView = "calendar";
let lastDateTrigger = null;
let calendarFilter = "";
let dayFilter = "";
let dayFromReview = false;
let activeReviewSection = "";
const timedRows = new WeakMap();
let editingSection = null;
const navButtons = [...document.querySelectorAll("[data-view]")];

function showView(view, focus = true) {
  currentView = view;
  for (const name of ["calendar", "review", "day", "sections", "settings", "history"]) {
    get(name).hidden = name !== view;
  }
  for (const button of navButtons) {
    if (button.dataset.view === view || (["day", "review"].includes(view) && button.dataset.view === "calendar")) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  }
  updateAddEventButton();
  if (view === "history") renderHistory();
  if (view === "review") renderReviewSections(todayDate());
  if (focus && view !== "calendar") get(view + "-title").focus();
}

function canOpenNewEvent(today = dateKey(todayDate())) {
  return currentView === "calendar" ||
    (currentView === "day" && dateKey(selectedDay) >= today);
}

function updateAddEventButton(today) {
  get("add-event").hidden = !canOpenNewEvent(today);
}

function openDay(date, trigger = null, fromSection = null) {
  if (!supported(date)) return;
  selectedDay = date;
  if (currentView === "calendar") {
    lastDateTrigger = trigger;
    dayFromReview = false;
    dayFilter = "";
    get("day-filter").value = "";
  }
  if (fromSection !== null) {
    dayFromReview = true;
    activeReviewSection = fromSection;
    dayFilter = fromSection;
    get("day-filter").value = fromSection;
  }
  get("day-filter").hidden = dayFromReview;
  get("day-filter-label").hidden = dayFromReview;
  get("day-title").textContent = dateFormat.format(date);
  get("previous-day").disabled = !supported(addDays(date, -1));
  get("next-day").disabled = !supported(addDays(date, 1));
  renderDayEvents();
  showView("day");
}

function renderMonth() {
  get("jump-month").value = String(month.getMonth());
  get("jump-year").value = String(month.getFullYear());
  get("month-title").textContent = monthName(month) + " " + month.getFullYear();
  const next = monthStart(month, 1);
  get("next-month").textContent = monthName(next) + " →";
  get("next-month").disabled = !supported(next);
  get("previous-month").disabled = !supported(monthStart(month, -1));
  get("yesterday").disabled = !supported(addDays(todayDate(), -1));
  get("tomorrow").disabled = !supported(addDays(todayDate(), 1));

  const start = addDays(month, -((month.getDay() + 6) % 7));
  const end = addDays(monthStart(month, 1), -1);
  const count = Math.ceil((((month.getDay() + 6) % 7) + end.getDate()) / 7) * 7;
  const today = dateKey(todayDate());
  const cells = document.createDocumentFragment();
  for (let index = 0; index < count; index++) {
    const date = addDays(start, index);
    const key = dateKey(date);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cell";
    button.textContent = date.getDate();
    button.dataset.date = key;
    button.setAttribute("aria-label", dateFormat.format(date));
    button.disabled = !supported(date);
    if (date.getMonth() !== month.getMonth()) button.classList.add("outside");
    if (key === today) button.setAttribute("aria-current", "date");
    const events = dayEvents(key, calendarFilter);
    const sections = [...new Set(events.map((event) => event.sectionId))];
    if (sections.length) {
      const markers = document.createElement("span");
      markers.className = "markers";
      markers.setAttribute("aria-hidden", "true");
      for (const id of sections.slice(0, 3)) markers.append(sectionDot(model.sections.find((section) => section.id === id)));
      button.append(markers);
      button.setAttribute("aria-label", dateFormat.format(date) + ", событий: " + events.length);
    }
    button.addEventListener("click", () => openDay(date, button));
    cells.append(button);
  }
  get("dates").replaceChildren(cells);
}

function moveMonth(delta) {
  const candidate = monthStart(month, delta);
  if (!supported(candidate)) return;
  month = candidate;
  renderMonth();
}

function parseDate(key) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const [year, monthNumber, day] = key.split("-").map(Number);
  const date = new Date(year, monthNumber - 1, day);
  return supported(date) && dateKey(date) === key ? date : null;
}

function occursOn(event, key) {
  const repeat = event.recurrence || { type: "once" };
  if (event.seriesCancelled || key < event.startDate || (repeat.endDate && key > repeat.endDate)) return false;
  if (repeat.type === "once") return key === event.startDate;
  const date = parseDate(key);
  const start = parseDate(event.startDate);
  if (!date || !start) return false;
  switch (repeat.type) {
    case "daily": return true;
    case "weekdays": return repeat.days.includes(date.getDay() || 7);
    case "weekly": return date.getDay() === start.getDay();
    case "monthly": return date.getDate() === start.getDate();
    case "yearly": return key.slice(5) === event.startDate.slice(5);
    default: return false;
  }
}

function dayEvents(date, filter) {
  return model.events.filter((event) => occursOn(event, date) &&
    model.sections.some((section) => section.id === event.sectionId) &&
    (!filter || event.sectionId === filter));
}

function sectionDot(section) {
  const dot = document.createElement("span");
  dot.className = "dot";
  dot.style.backgroundColor = section.color;
  dot.setAttribute("aria-hidden", "true");
  return dot;
}

const statusLabels = {
  done: "Выполнено", taken: "Принято", skipped: "Пропущено", cancelled: "Отменено"
};

function getMark(event, date) {
  return model.marks.find((mark) => mark.eventId === event.id && mark.date === date);
}

function overdue(event, date, now) {
  const today = dateKey(now);
  const time = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  return date < today || (date === today && event.time && event.time <= time);
}

function markEvent(event, date, status) {
  if (getMark(event, date) || !occursOn(event, date)) return;
  if (status === "cancelled" && !confirm("Отменить это событие на выбранную дату?")) return;
  if (saveModel({ ...model, marks: [...model.marks, { eventId: event.id, date, status }] })) refreshEvents();
}

function action(label, handler) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", handler);
  return button;
}

function renderEvent(event, date, showDate = false) {
  const section = model.sections.find((item) => item.id === event.sectionId);
  const row = document.createElement("li");
  const medication = event.kind === "medication";
  const mark = getMark(event, date);

  const content = document.createElement("div");
  content.className = "event-copy";
  const headline = document.createElement("strong");
  headline.textContent = event.title;
  const details = document.createElement("p");
  const description = [showDate ? date : "", event.time || "Без времени", section?.name,
    medication ? event.dosage : ""].filter(Boolean).join(" · ");
  timedRows.set(row, { event, date, details, description });
  updateEventRow(row, todayDate());
  content.append(headline, details);
  if (event.comment) {
    const note = document.createElement("p");
    note.textContent = event.comment;
    content.append(note);
  }
  const exact = (event.time || "Без времени") + " · " + event.title + " · " + section?.name;
  row.setAttribute("aria-label", exact);
  row.append(sectionDot(section || { color: "#8996A7" }), content);
  const controls = document.createElement("div");
  controls.className = "event-actions";
  if (!mark) controls.append(
    action(medication ? "Принято" : "Выполнено", () => markEvent(event, date, medication ? "taken" : "done")),
    action("Пропустить", () => markEvent(event, date, "skipped")),
    action("Отменить", () => markEvent(event, date, "cancelled"))
  );
  const repeated = event.recurrence?.type && event.recurrence.type !== "once";
  if (event.id && ((repeated && date >= dateKey(todayDate())) || (!repeated && !mark))) {
    controls.append(action(repeated ? "Изменить серию" : "Изменить", () => openEventEditor(event, date)));
  }
  if (repeated && date >= dateKey(todayDate())) {
    controls.append(action("Завершить серию", () => stopSeries(event, date)));
  }
  row.append(controls);
  return row;
}

function renderDayEvents() {
  const date = dateKey(selectedDay);
  const events = dayEvents(date, dayFilter)
    .sort((a, b) => (a.time || "24:00").localeCompare(b.time || "24:00"));
  get("day-empty").hidden = events.length > 0;
  const untimed = events.filter((event) => !event.time);
  get("day-events").replaceChildren(...events.filter((event) => event.time).map((event) => renderEvent(event, date)));
  get("untimed-group").hidden = untimed.length === 0;
  get("untimed-events").replaceChildren(...untimed.map((event) => renderEvent(event, date)));
}

function refreshEvents() {
  renderMonth();
  if (currentView === "day") renderDayEvents();
  if (currentView === "history") renderHistory();
  updateClock();
}

function renderHistory() {
  const now = todayDate();
  const today = dateKey(now);
  const missed = [];
  for (const event of model.events) {
    const first = parseDate(event.startDate);
    if (!first || event.seriesCancelled) continue;
    const repeat = event.recurrence || { type: "once" };
    const end = [today, repeat.endDate || today, repeat.type === "once" ? event.startDate : today].sort()[0];
    for (let date = first; dateKey(date) <= end; date = addDays(date, 1)) {
      const key = dateKey(date);
      if (occursOn(event, key) && overdue(event, key, now) && !getMark(event, key)) missed.push({ event, date: key });
    }
  }
  const order = (a, b) => b.date.localeCompare(a.date) || (a.event.time || "24:00").localeCompare(b.event.time || "24:00");
  const marked = model.marks.map((mark) => ({
    event: model.events.find((event) => event.id === mark.eventId), date: mark.date
  })).filter(({ event }) => event);
  for (const [id, entries] of [
    ["overdue-list", missed.filter(({ event }) => event.kind !== "medication")],
    ["untaken-list", missed.filter(({ event }) => event.kind === "medication")],
    ["history-list", marked]
  ]) {
    const rows = entries.sort(order).map(({ event, date }) => renderEvent(event, date, true));
    if (!rows.length) {
      const empty = document.createElement("li");
      empty.textContent = "Записей нет.";
      rows.push(empty);
    }
    get(id).replaceChildren(...rows);
  }
}

const builtInIds = new Set(["personal", "business", "medication"]);
function renderSections(target) {
  const sections = model.sections.filter((section) =>
    target !== "legend" || !calendarFilter || section.id === calendarFilter);
  get(target).replaceChildren(...sections.map((section) => {
    const item = document.createElement("li");
    item.dataset.sectionId = section.id;
    item.append(sectionDot(section), document.createTextNode(section.name));
    if (target === "section-list" && !builtInIds.has(section.id)) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = "Переименовать";
      edit.addEventListener("click", () => setSectionEditor(section));
      item.append(edit);
    }
    return item;
  }));
}

function refreshSections() {
  for (const [id, value] of [["calendar-filter", calendarFilter], ["day-filter", dayFilter]]) {
    const select = get(id);
    const options = [["", "Все разделы"], ...model.sections.map(({ id, name }) => [id, name])];
    select.replaceChildren(...options.map(([key, label]) => {
      const option = document.createElement("option");
      option.value = key;
      option.textContent = label;
      return option;
    }));
    select.value = value;
  }
  renderSections("legend");
  renderSections("section-list");
  updateClock();
}

function setSectionEditor(section = null) {
  editingSection = section;
  get("section-name").value = section?.name || "";
  get("section-color").value = section?.color || "#429bff";
  get("section-color").disabled = Boolean(section);
  get("section-save").textContent = section ? "Сохранить название" : "Добавить раздел";
  get("section-cancel").hidden = !section;
  get("section-status").textContent = "";
  get("section-name").focus();
}

function saveModel(changed) {
  if (storageBlocked) return false;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(changed));
    model = changed;
    return true;
  } catch {
    showStorageError("Браузер не сохранил данные.");
    return false;
  }
}

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

get("section-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = get("section-name").value.trim();
  if (!name || name.length > 80) {
    get("section-status").textContent = "Введи название до 80 символов.";
    return;
  }
  const color = get("section-color").value;
  if (!editingSection && !/^#[0-9a-f]{6}$/i.test(color)) return;
  const sections = editingSection
    ? model.sections.map((section) => section.id === editingSection.id ? { ...section, name } : section)
    : [...model.sections, { id: newId(), name, color }];
  if (!saveModel({ ...model, sections })) {
    get("section-status").textContent = "Сохранить раздел не удалось.";
    return;
  }
  setSectionEditor();
  refreshSections();
  renderMonth();
  renderDayEvents();
  get("section-status").textContent = "Раздел сохранён.";
});
get("section-cancel").addEventListener("click", () => setSectionEditor());

const form = get("settings-form");
form.elements.reviewTime.value = model.settings.reviewTime;
form.elements.backupReminderDays.value = model.settings.backupReminderDays;
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!form.reportValidity() || storageBlocked) return;
  const values = new FormData(form);
  const changed = {
    ...model,
    settings: {
      ...model.settings,
      reviewTime: values.get("reviewTime"),
      backupReminderDays: Number(values.get("backupReminderDays"))
    }
  };
  get("settings-status").textContent = saveModel(changed)
    ? "Настройки сохранены."
    : "Сохранить настройки не удалось.";
  updateClock();
});

get("previous-month").addEventListener("click", () => moveMonth(-1));
get("next-month").addEventListener("click", () => moveMonth(1));
let reviewTrigger = null;

function openTodayReview(event) {
  reviewTrigger = event.currentTarget;
  month = monthStart(todayDate());
  renderMonth();
  showView("review");
}

get("today").addEventListener("click", openTodayReview);
get("yesterday").addEventListener("click", (event) => openDay(addDays(todayDate(), -1), event.currentTarget));
get("tomorrow").addEventListener("click", (event) => openDay(addDays(todayDate(), 1), event.currentTarget));
get("previous-day").addEventListener("click", () => openDay(addDays(selectedDay, -1)));
get("next-day").addEventListener("click", () => openDay(addDays(selectedDay, 1)));
get("back").addEventListener("click", () => {
  if (dayFromReview) {
    showView("review", false);
    const card = [...get("review-sections").children].find((row) => row.dataset.sectionId === activeReviewSection);
    (card?.children[0] || get("review-title")).focus();
    return;
  }
  showView("calendar");
  (lastDateTrigger?.isConnected ? lastDateTrigger : get("today")).focus();
});
for (const button of navButtons) {
  button.addEventListener("click", () => showView(button.dataset.view));
}

for (let index = 0; index < 12; index++) {
  const option = document.createElement("option");
  option.value = String(index);
  option.textContent = monthName(new Date(MIN_YEAR, index, 1));
  get("jump-month").append(option);
}
get("jump-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const year = Number(get("jump-year").value);
  const target = Number(get("jump-month").value);
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR ||
      !Number.isInteger(target) || target < 0 || target > 11) return;
  month = new Date(year, target, 1);
  renderMonth();
});
get("calendar-filter").addEventListener("change", (event) => {
  calendarFilter = event.currentTarget.value;
  renderSections("legend");
  renderMonth();
});
get("day-filter").addEventListener("change", (event) => {
  dayFilter = event.currentTarget.value;
  renderDayEvents();
});

const dateGrid = get("dates");
let swipeStart = null;
let blockSwipeClick = false;
dateGrid.addEventListener("pointerdown", (event) => {
  blockSwipeClick = false;
  if (event.pointerType !== "touch" || !event.isPrimary) return;
  swipeStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
dateGrid.addEventListener("pointercancel", (event) => {
  if (swipeStart?.id === event.pointerId) swipeStart = null;
});
dateGrid.addEventListener("pointerup", (event) => {
  if (swipeStart?.id !== event.pointerId) return;
  const dx = event.clientX - swipeStart.x;
  const dy = event.clientY - swipeStart.y;
  swipeStart = null;
  if (Math.abs(dx) < 45 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
  blockSwipeClick = true;
  moveMonth(dx < 0 ? 1 : -1);
});
dateGrid.addEventListener("click", (event) => {
  if (!blockSwipeClick || event.detail === 0) return;
  blockSwipeClick = false;
  event.stopPropagation();
}, true);

let editingEvent = null;
const weekdayNumbers = [1, 2, 3, 4, 5, 6, 7];

function updateEventFields() {
  const medicine = get("event-section").value === "medication";
  const repeat = get("event-repeat").value;
  get("dosage-field").hidden = !medicine;
  get("event-dosage").required = medicine;
  get("event-time").required = medicine;
  get("event-weekdays").hidden = repeat !== "weekdays";
  get("end-field").hidden = repeat === "once";
}

function openEventEditor(event = null, date = dateKey(todayDate())) {
  editingEvent = event;
  get("event-title").textContent = event
    ? (event.recurrence?.type !== "once" ? "Изменить серию с даты" : "Изменить событие")
    : "Добавить событие";
  const sectionSelect = get("event-section");
  sectionSelect.replaceChildren(...model.sections.map(({ id, name }) => {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = name;
    return option;
  }));
  sectionSelect.value = event?.sectionId || (currentView === "day" ? dayFilter : calendarFilter) || "personal";
  get("event-name").value = event?.title || "";
  get("event-date").value = date;
  get("event-time").value = event?.time || "";
  get("event-repeat").value = event?.recurrence?.type || "once";
  get("event-end").value = event?.recurrence?.endDate || "";
  get("event-dosage").value = event?.dosage || "";
  get("event-reminder").value = event?.reminderMinutes ?? "";
  get("event-comment").value = event?.comment || "";
  for (const number of weekdayNumbers) {
    get("weekday-" + number).checked = event?.recurrence?.days?.includes(number) || false;
  }
  get("event-error").textContent = "";
  updateEventFields();
  get("event-dialog").showModal();
}

function readEventForm() {
  const value = (name) => String(get("event-" + name).value);
  const sectionId = value("section");
  const medicine = sectionId === "medication";
  const type = value("repeat");
  const reminder = value("reminder");
  return {
    id: editingEvent?.id || newId(),
    kind: medicine ? "medication" : "task",
    title: value("name").trim(),
    sectionId,
    startDate: value("date"),
    time: value("time") || null,
    comment: value("comment"),
    reminderMinutes: reminder === "" ? null : Number(reminder),
    recurrence: {
      type,
      days: type === "weekdays" ? weekdayNumbers.filter((number) => get("weekday-" + number).checked) : [],
      endDate: type === "once" ? null : value("end") || null
    },
    seriesCancelled: false,
    dosage: medicine ? value("dosage").trim() : null
  };
}

function eventError(event, sections = model.sections) {
  if (!event.title || event.title.length > 200 || event.comment.length > 2000) return "Проверь название и комментарий.";
  if (!sections.some((section) => section.id === event.sectionId)) return "Выбери существующий раздел.";
  if (!parseDate(event.startDate)) return "Укажи корректную дату начала.";
  if (event.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(event.time)) return "Укажи корректное время.";
  if (event.kind === "medication" && (!event.time || !event.dosage || event.dosage.length > 200)) {
    return "Для приёма лекарства укажи время и назначенную дозировку.";
  }
  if (event.reminderMinutes !== null && (!event.time || !Number.isInteger(event.reminderMinutes) ||
      event.reminderMinutes < 0 || event.reminderMinutes > 1440)) return "Для напоминания нужны время и интервал от 0 до 1440 минут.";
  const { type, days, endDate } = event.recurrence;
  if (!["once", "daily", "weekdays", "weekly", "monthly", "yearly"].includes(type) ||
      (type === "weekdays" && !days.length)) return "Укажи правило повторения и дни недели.";
  if (endDate && (!parseDate(endDate) || endDate < event.startDate)) return "Дата окончания должна быть не раньше начала.";
  return "";
}

function editedEvents(event) {
  if (!editingEvent) return [...model.events, event];
  const original = editingEvent;
  const marks = model.marks.filter((mark) => mark.eventId === original.id);
  if (original.recurrence?.type === "once" || !original.recurrence) {
    if (marks.length) throw new Error("Событие с отметкой уже в истории.");
    return model.events.map((item) => item.id === original.id ? event : item);
  }
  if (event.startDate < dateKey(todayDate()) || event.startDate < original.startDate ||
      (original.recurrence.endDate && event.startDate > original.recurrence.endDate) ||
      marks.some((mark) => mark.date >= event.startDate)) {
    throw new Error("Выбери дату в пределах серии, начиная с сегодняшнего дня и позже всех отметок серии.");
  }
  if (event.startDate === original.startDate) {
    return model.events.map((item) => item.id === original.id ? event : item);
  }
  const previous = {
    ...original,
    recurrence: { ...original.recurrence, endDate: dateKey(addDays(parseDate(event.startDate), -1)) }
  };
  return [...model.events.map((item) => item.id === original.id ? previous : item), { ...event, id: newId() }];
}

function stopSeries(event, date) {
  const marks = model.marks.filter((mark) => mark.eventId === event.id);
  const today = dateKey(todayDate());
  if (date < today || date < event.startDate || marks.some((mark) => mark.date >= date)) {
    showStorageError("Выбери дату не раньше сегодняшней и позже всех отметок серии.");
    return;
  }
  if (!confirm("Остановить повторы с выбранной даты?")) return;
  const stopped = date === event.startDate
    ? { ...event, seriesCancelled: true }
    : { ...event, recurrence: { ...event.recurrence, endDate: dateKey(addDays(parseDate(date), -1)) } };
  if (saveModel({ ...model, events: model.events.map((item) => item.id === event.id ? stopped : item) })) {
    get("storage-error").hidden = true;
    refreshEvents();
  }
}

get("add-event").addEventListener("click", () => {
  const today = dateKey(todayDate());
  if (!canOpenNewEvent(today)) return;
  openEventEditor(null, currentView === "day" ? dateKey(selectedDay) : today);
});
get("event-close").addEventListener("click", () => get("event-dialog").close());
get("event-section").addEventListener("change", updateEventFields);
get("event-repeat").addEventListener("change", updateEventFields);
get("event-form").addEventListener("submit", (submission) => {
  submission.preventDefault();
  const event = readEventForm();
  const error = eventError(event) || (event.startDate < dateKey(todayDate())
    ? "Выбери сегодняшнюю дату или дату в будущем."
    : "");
  if (error) {
    get("event-error").textContent = error;
    return;
  }
  let events;
  try {
    events = editedEvents(event);
  } catch (conflict) {
    get("event-error").textContent = conflict.message;
    return;
  }
  if (!saveModel({ ...model, events })) {
    get("event-error").textContent = "Сохранить событие не удалось.";
    return;
  }
  get("event-dialog").close();
  refreshEvents();
});

function localTime(date) {
  return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
}

function updateEventRow(row, now) {
  const entry = timedRows.get(row);
  if (!entry) return;
  const { event, date, details, description } = entry;
  const mark = getMark(event, date);
  const due = !mark && Boolean(overdue(event, date, now));
  const label = mark ? statusLabels[mark.status] : due
    ? (event.kind === "medication" ? "Не отмечено вовремя" : "Просрочено") : "Запланировано";
  const text = description + " · " + label;
  if (details.textContent !== text) details.textContent = text;
  row.dataset.due = String(due);
}

function reviewCounts(now) {
  const date = dateKey(now);
  const pending = dayEvents(date, "").filter((event) => !getMark(event, date));
  const missed = pending.filter((event) => overdue(event, date, now)).length;
  return { upcoming: pending.length - missed, missed };
}

function renderReviewSections(now) {
  const date = dateKey(now);
  const events = dayEvents(date, "");
  const list = get("review-sections");
  const previous = [...list.children];
  if (previous.length === model.sections.length && model.sections.every((section, index) =>
      previous[index].dataset.sectionId === section.id &&
      previous[index].dataset.reviewDate === date &&
      previous[index].children[0].textContent === reviewSectionLabel(section, events))) return;
  list.replaceChildren(...model.sections.map((section) => {
    const row = document.createElement("li");
    row.dataset.sectionId = section.id;
    row.dataset.reviewDate = date;
    const button = action(reviewSectionLabel(section, events), () => openDay(parseDate(date), null, section.id));
    button.className = "review-card";
    button.style.borderColor = section.color;
    row.append(button);
    return row;
  }));
}

function reviewSectionLabel(section, events) {
  return section.name + " · Событий: " + events.filter((event) => event.sectionId === section.id).length;
}

function remindersAt(now) {
  const today = dateKey(now);
  const tomorrow = dateKey(addDays(now, 1));
  const reminders = [];
  for (const date of [today, tomorrow]) {
    for (const event of dayEvents(date, "")) {
      if (!event.time || !Number.isInteger(event.reminderMinutes) || getMark(event, date)) continue;
      const scheduled = parseDate(date);
      if (!scheduled) continue;
      const [hours, minutes] = event.time.split(":").map(Number);
      scheduled.setHours(hours, minutes, 0, 0);
      const dueAt = scheduled.getTime() - event.reminderMinutes * 60000;
      if (now.getTime() >= dueAt) reminders.push({ event, date, dueAt });
    }
  }
  return reminders.sort((a, b) => a.dueAt - b.dueAt);
}

function updateReminders(now) {
  const labels = remindersAt(now).map(({ event, date }) =>
    (date === dateKey(now) ? "Сегодня" : "Завтра") + ", " + event.time + " · " + event.title);
  get("reminders").hidden = !labels.length;
  const list = get("reminder-list");
  const previous = [...list.children];
  if (labels.length === previous.length && labels.every((label, index) => previous[index].textContent === label)) return;
  list.replaceChildren(...labels.map((label) => {
    const row = document.createElement("li");
    row.textContent = label;
    return row;
  }));
}

let lastClockDate = dateKey(todayDate());

function updateClock() {
  const now = todayDate();
  const date = dateKey(now);
  if (date !== lastClockDate) {
    lastClockDate = date;
    renderMonth();
    updateAddEventButton(date);
  }
  get("today-review").hidden = localTime(now) < model.settings.reviewTime;
  const { upcoming, missed } = reviewCounts(now);
  const summary = "Предстоящих: " + upcoming + " · Не отмечено вовремя: " + missed;
  if (get("review-count").textContent !== summary) get("review-count").textContent = summary;
  if (currentView === "review") renderReviewSections(now);
  if (currentView === "day") {
    for (const row of [...get("day-events").children, ...get("untimed-events").children]) updateEventRow(row, now);
  }
  updateReminders(now);
  get("backup-reminder").hidden = !backupIsDue(now);
}

get("today-review").addEventListener("click", openTodayReview);
get("review-back").addEventListener("click", () => {
  showView("calendar");
  (reviewTrigger?.hidden ? get("today") : reviewTrigger)?.focus();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    updateClock();
    if (currentView === "history") renderHistory();
  }
});
setInterval(() => {
  if (!document.hidden) updateClock();
}, 15000);

const importFile = get("import-file");
const importStatus = get("import-status");
let importRevision = 0;
let pendingImport = null;

function normalizeImportedEvent(raw, sections = model.sections) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Ожидается объект события.");
  const { id, kind, title, sectionId, startDate, time, comment, reminderMinutes,
    recurrence, seriesCancelled, dosage } = raw;
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error("Нужен ID в формате UUID v4.");
  }
  if (typeof sectionId !== "string" || !sections.some((section) => section.id === sectionId)) {
    throw new Error("Раздел отсутствует в планировщике.");
  }
  if (kind !== (sectionId === "medication" ? "medication" : "task")) throw new Error("Тип события не соответствует разделу.");
  if (typeof title !== "string" || typeof comment !== "string" || typeof startDate !== "string" ||
      (time !== null && (typeof time !== "string" || !time)) || typeof seriesCancelled !== "boolean" ||
      (kind === "task" ? dosage !== null : typeof dosage !== "string")) {
    throw new Error("Пропущено обязательное поле или указан неверный тип.");
  }
  if (!recurrence || !Array.isArray(recurrence.days) ||
      !recurrence.days.every((day) => Number.isInteger(day) && day >= 1 && day <= 7) ||
      new Set(recurrence.days).size !== recurrence.days.length ||
      (recurrence.type !== "weekdays" && recurrence.days.length !== 0) ||
      (recurrence.endDate !== null && (typeof recurrence.endDate !== "string" || !recurrence.endDate)) ||
      (recurrence.type === "once" && recurrence.endDate !== null)) {
    throw new Error("Некорректное правило повторения.");
  }
  const event = {
    id: id.toLowerCase(), kind, title, sectionId, startDate, time, comment, reminderMinutes,
    recurrence: { type: recurrence.type, days: [...recurrence.days].sort((a, b) => a - b), endDate: recurrence.endDate },
    seriesCancelled, dosage
  };
  if (!title.trim() || (kind === "medication" && !dosage.trim())) throw new Error("Заполни название и обязательную дозировку.");
  const error = eventError(event, sections);
  if (error) throw new Error(error);
  return event;
}

function parseImport(text) {
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Файл не удалось прочитать как JSON.");
  }
  if (data?.schemaVersion !== 1 || data.type !== "events" || !Array.isArray(data.events)) {
    throw new Error("Нужен файл событий JSON версии 1.");
  }
  const ids = new Set();
  return data.events.map((raw, index) => {
    try {
      const event = normalizeImportedEvent(raw);
      if (ids.has(event.id)) throw new Error("ID повторяется внутри файла.");
      ids.add(event.id);
      return event;
    } catch (error) {
      throw new Error("Запись " + (index + 1) + ". " + error.message);
    }
  });
}

function compareImport(events, today) {
  const existing = new Map(model.events.map((event) => [event.id.toLowerCase(), event]));
  return events.map((event) => {
    if (event.startDate < today) return { event, outcome: "past" };
    const local = existing.get(event.id);
    if (!local) return { event, outcome: "add" };
    let identical = false;
    try {
      identical = JSON.stringify(normalizeImportedEvent(local)) === JSON.stringify(event);
    } catch {
      // Keep legacy records unchanged if their schema cannot be normalized.
    }
    return { event, outcome: identical ? "duplicate" : "conflict" };
  });
}

function previewImport(rows) {
  const labels = { add: "Добавить", duplicate: "Уже есть", conflict: "Конфликт ID, сохранена локальная запись", past: "Пропущено: прошедшая дата" };
  const count = (outcome) => rows.filter((row) => row.outcome === outcome).length;
  importStatus.textContent = "Новых: " + count("add") + " · Совпадений: " + count("duplicate") +
    " · Конфликтов: " + count("conflict") + " · Прошедших: " + count("past");
  get("import-preview").replaceChildren(...rows.map(({ event, outcome }) => {
    const row = document.createElement("li");
    row.textContent = [event.startDate, event.time, event.title, labels[outcome]].filter(Boolean).join(" · ");
    return row;
  }));
  get("import-actions").hidden = false;
  get("import-confirm").disabled = !count("add") || storageBlocked;
}

function resetImport() {
  importRevision++;
  pendingImport = null;
  importFile.value = "";
  importStatus.textContent = "";
  get("import-preview").replaceChildren();
  get("import-actions").hidden = true;
}

importFile.addEventListener("change", async () => {
  const file = importFile.files[0];
  resetImport();
  if (!file) return;
  const revision = importRevision;
  importStatus.textContent = "Проверяю файл…";
  try {
    const text = await file.text();
    if (revision !== importRevision) return;
    const events = parseImport(text);
    const today = dateKey(todayDate());
    pendingImport = { events, snapshot: model, today };
    previewImport(compareImport(events, today));
  } catch (error) {
    if (revision === importRevision) importStatus.textContent = error.message || "Файл прочитать не удалось.";
  }
});
get("import-cancel").addEventListener("click", resetImport);
get("import-confirm").addEventListener("click", () => {
  if (!pendingImport) return;
  const today = dateKey(todayDate());
  const rows = compareImport(pendingImport.events, today);
  if (pendingImport.snapshot !== model || pendingImport.today !== today) {
    pendingImport.snapshot = model;
    pendingImport.today = today;
    previewImport(rows);
    importStatus.textContent += ". Данные изменились, проверь список и подтверди ещё раз.";
    return;
  }
  const additions = rows.filter(({ outcome }) => outcome === "add").map(({ event }) => event);
  if (!additions.length) return;
  if (!saveModel({ ...model, events: [...model.events, ...additions] })) {
    importStatus.textContent = "Импорт не сохранён.";
    return;
  }
  resetImport();
  importStatus.textContent = "Добавлено событий: " + additions.length;
  refreshEvents();
});

function backupIsDue(now) {
  const last = parseDate(model.settings.lastBackupDate || "");
  return !last || dateKey(now) >= dateKey(addDays(last, model.settings.backupReminderDays));
}

function parseBackup(text) {
  const data = JSON.parse(text.replace(/^\uFEFF/, ""));
  if (data?.schemaVersion !== 1 || data.type !== "backup" ||
      ![data.sections, data.events, data.marks].every(Array.isArray)) {
    throw new Error("Нужна резервная копия JSON версии 1.");
  }
  const sectionIds = new Set();
  const sections = data.sections.map((section) => {
    const { id, name, color } = section || {};
    if (typeof id !== "string" || (!builtInIds.has(id) &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) ||
      typeof name !== "string" || !name.trim() || name.length > 80 ||
      typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color) || sectionIds.has(id)) {
      throw new Error("Некорректный раздел или повторяющийся ID раздела.");
    }
    sectionIds.add(id);
    return { id, name, color };
  });
  if ([...builtInIds].some((id) => !sectionIds.has(id))) throw new Error("В копии отсутствует стартовый раздел.");

  const eventMap = new Map();
  const events = data.events.map((rawEvent) => {
    const event = normalizeImportedEvent(rawEvent, sections);
    if (eventMap.has(event.id)) throw new Error("ID события повторяется.");
    eventMap.set(event.id, event);
    return event;
  });
  const markKeys = new Set();
  const marks = data.marks.map((mark) => {
    const { eventId, date, status } = mark || {};
    const event = typeof eventId === "string" && eventMap.get(eventId.toLowerCase());
    if (!event || typeof date !== "string" || !parseDate(date) || !occursOn(event, date)) {
      throw new Error("Отметка ссылается на отсутствующее событие или дату.");
    }
    const statuses = [event.kind === "medication" ? "taken" : "done", "cancelled", "skipped"];
    const key = event.id + ":" + date;
    if (!statuses.includes(status) || markKeys.has(key)) throw new Error("Некорректная или повторная отметка.");
    markKeys.add(key);
    return { eventId: event.id, date, status };
  });
  const { reviewTime, backupReminderDays, lastBackupDate } = data.settings || {};
  if (typeof reviewTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(reviewTime) ||
      !Number.isInteger(backupReminderDays) || backupReminderDays < 1 || backupReminderDays > 365 ||
      (lastBackupDate !== null && (typeof lastBackupDate !== "string" || !parseDate(lastBackupDate)))) {
    throw new Error("Некорректные настройки резервной копии.");
  }
  return { schemaVersion: 1, type: "backup", sections, events, marks,
    settings: { reviewTime, backupReminderDays, lastBackupDate } };
}

const markKey = (mark) => mark.eventId.toLowerCase() + ":" + mark.date;
const sameRecord = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function planBackupRestore(backup) {
  if (sameRecord(model, defaultModel())) {
    return { merged: backup, additions: backup.sections.length + backup.events.length + backup.marks.length,
      duplicates: 0, conflicts: [], fullRestore: true };
  }
  const conflicts = [];
  let additions = 0;
  let duplicates = 0;
  const sections = new Map(model.sections.map((item) => [item.id, item]));
  const events = new Map(model.events.map((item) => [item.id.toLowerCase(), item]));
  const marks = new Map(model.marks.map((item) => [markKey(item), item]));
  const conflictingSections = new Set();
  const conflictingEvents = new Set();
  for (const item of backup.sections) {
    const local = sections.get(item.id);
    if (!local) { sections.set(item.id, item); additions++; }
    else if (local.name === item.name && local.color === item.color) duplicates++;
    else {
      conflictingSections.add(item.id);
      conflicts.push("Раздел «" + item.name + "»: сохранена локальная версия.");
    }
  }
  for (const item of backup.events) {
    const local = events.get(item.id);
    if (!local && !conflictingSections.has(item.sectionId)) { events.set(item.id, item); additions++; continue; }
    if (local) {
      try {
        if (sameRecord(normalizeImportedEvent(local), item)) { duplicates++; continue; }
      } catch {
        // Preserve the local record if it cannot be compared.
      }
    }
    conflictingEvents.add(item.id);
    conflicts.push("Событие «" + item.title + "»: " + (local ? "сохранена локальная версия." : "конфликт раздела."));
  }
  for (const item of backup.marks) {
    const key = markKey(item);
    const local = marks.get(key);
    if (local?.status === item.status) { duplicates++; continue; }
    if (!local && !conflictingEvents.has(item.eventId)) { marks.set(key, item); additions++; continue; }
    conflicts.push("Отметка " + item.date + ": совпадение ID с разными данными или конфликт события.");
  }
  return { merged: { ...model, sections: [...sections.values()], events: [...events.values()], marks: [...marks.values()] },
    additions, duplicates, conflicts, fullRestore: false };
}

const backupFile = get("backup-file");
const backupStatus = get("backup-status");
let backupRevision = 0;
let pendingBackup = null;

function resetBackup() {
  backupRevision++;
  pendingBackup = null;
  backupFile.value = "";
  backupStatus.textContent = "";
  get("backup-conflicts").replaceChildren();
  get("backup-actions").hidden = true;
}

function previewBackup(result) {
  backupStatus.textContent = (result.fullRestore ? "Полное восстановление. " : "Сохранены локальные настройки. ") +
    "Добавлений: " + result.additions + " · Совпадений: " + result.duplicates + " · Конфликтов: " + result.conflicts.length;
  const rows = document.createDocumentFragment();
  for (const conflict of result.conflicts) {
    const row = document.createElement("li");
    row.textContent = conflict;
    rows.append(row);
  }
  get("backup-conflicts").replaceChildren(rows);
  get("backup-actions").hidden = false;
  get("backup-confirm").disabled = storageBlocked || (!result.additions && !result.fullRestore);
}

backupFile.addEventListener("change", async () => {
  const file = backupFile.files[0];
  resetBackup();
  if (!file) return;
  const revision = backupRevision;
  try {
    const text = await file.text();
    if (revision !== backupRevision) return;
    const backup = parseBackup(text);
    pendingBackup = { backup, snapshot: model };
    previewBackup(planBackupRestore(backup));
  } catch (error) {
    if (revision === backupRevision) backupStatus.textContent = "Копия не загружена. " + error.message;
  }
});

get("backup-cancel").addEventListener("click", resetBackup);
get("backup-confirm").addEventListener("click", () => {
  if (!pendingBackup) return;
  const result = planBackupRestore(pendingBackup.backup);
  if (pendingBackup.snapshot !== model) {
    pendingBackup.snapshot = model;
    previewBackup(result);
    backupStatus.textContent += ". Данные изменились. Проверь список и подтверди снова.";
    return;
  }
  if (!result.additions && !result.fullRestore) return;
  if (!saveModel(result.merged)) {
    backupStatus.textContent = "Восстановление не сохранено.";
    return;
  }
  form.elements.reviewTime.value = model.settings.reviewTime;
  form.elements.backupReminderDays.value = model.settings.backupReminderDays;
  resetBackup();
  backupStatus.textContent = "Восстановление завершено. Добавлений: " + result.additions;
  refreshSections();
  refreshEvents();
});

get("backup-export").addEventListener("click", () => {
  if (storageBlocked) {
    backupStatus.textContent = "Копия недоступна: данные браузера не прочитались.";
    return;
  }
  const date = dateKey(todayDate());
  const backup = { ...model, settings: { ...model.settings, lastBackupDate: date } };
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "planner-backup-" + date + ".json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  backupStatus.textContent = saveModel(backup) ? "Запущено скачивание копии." :
    "Запущено скачивание. Дату экспорта сохранить не удалось.";
  updateClock();
});

refreshSections();
renderMonth();
showView("calendar", false);
