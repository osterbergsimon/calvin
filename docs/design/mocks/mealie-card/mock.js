// Mealie card mocks (CLV-537). Fixed data, no clock, no network: the same page every time.
// Query: ?dir=current|a|b|c &state=week|empty|error|stale|noimage &layout=single|split
//        &theme=light|dark (default: follows the system) &focus=1 (a forced focus ring)
// The week is the payload calvin-plugins PR #37 produces for a plan with Wednesday empty
// (run against mocked Mealie answers); "today" is Sunday 6 December, 12:30.

const q = new URLSearchParams(location.search);
const dir = q.get("dir") || document.body.dataset.dir || "b";
const state = q.get("state") || "week";
const layout = q.get("layout") || "single";
const focus = q.get("focus") === "1";
const theme =
  q.get("theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
document.documentElement.classList.toggle("dark", theme === "dark");

const R = slug => `http://mealie.local:9000/g/home/r/${slug}`;
const WEEK = [
  {
    name: "Today",
    date: "Sun 6 Dec",
    today: true,
    meals: [
      ["Breakfast", "Overnight oats with blueberries", R("overnight-oats")],
      ["Lunch", "Tomato soup and grilled cheese", R("tomato-soup")],
      ["Dinner", "Salmon with dill potatoes", R("salmon-dill")],
    ],
  },
  {
    name: "Tomorrow",
    date: "Mon 7 Dec",
    meals: [
      ["Lunch", "Chicken caesar wrap", R("caesar-wrap")],
      ["Dinner", "Slow-cooked beef stew with root vegetables", R("beef-stew")],
    ],
  },
  {
    name: "Tuesday",
    date: "8 Dec",
    meals: [
      ["Breakfast", "Pancakes with lingonberry jam", R("pancakes")],
      ["Dinner", "Pad thai with prawns", R("pad-thai")],
    ],
  },
  { name: "Wednesday", date: "9 Dec", meals: [] },
  {
    name: "Thursday",
    date: "10 Dec",
    meals: [
      ["Lunch", "Falafel bowl", R("falafel-bowl")],
      ["Dinner", "Spaghetti carbonara", R("carbonara")],
    ],
  },
  { name: "Friday", date: "11 Dec", meals: [["Dinner", "Pizza night", null]] },
  {
    name: "Saturday",
    date: "12 Dec",
    meals: [
      ["Breakfast", "Veggie omelette", R("veggie-omelette")],
      ["Dinner", "Roast chicken with lemon and thyme", R("roast-chicken")],
    ],
  },
];

const esc = s =>
  String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// ---- today's renderer (CardGrid.vue), fed the PR #37 payload or direction A's ----
function cardGrid({ days, columns, lowerTypes, errorCard, emptyCard }) {
  const cards = errorCard
    ? [{ name: errorCard.title, meals: [[errorCard.label, errorCard.text, null]] }]
    : emptyCard
      ? [{ name: emptyCard, meals: [] }]
      : days;
  const body = cards
    .map(card => {
      const rows = card.meals
        .map(([type, name, url]) => {
          const label = type ? `<span class="card-grid__item-label">${esc(lowerTypes ? type.toLowerCase() : type)}</span>` : "";
          const value = `<span class="card-grid__item-value">${esc(name)}</span>`;
          return url
            ? `<li class="card-grid__item calvin-plugin-row card-grid__item--clickable"><button type="button" class="calvin-plugin-clickable">${label}${value}</button></li>`
            : `<li class="card-grid__item calvin-plugin-row">${label}${value}</li>`;
        })
        .join("");
      const inner = rows
        ? `<ul class="card-grid__items calvin-plugin-list">${rows}</ul>`
        : `<div class="empty-state empty-state--compact empty-state--flush"><div class="empty-state__body"><p class="empty-state__title">Nothing planned.</p></div></div>`;
      return `<div class="card card-grid__card"><header class="card-grid__title">${esc(card.name)}</header>${inner}</div>`;
    })
    .join("");
  return `<div class="card-grid calvin-plugin-grid" style="grid-template-columns:repeat(auto-fit,minmax(${columns}px,1fr));grid-auto-rows:minmax(max-content,1fr)">${body}</div>`;
}

// ---- direction B: card-grid with states, aligned 44px rows and the today mark ----
function dayCard(day, i) {
  const cls = ["mc-day", day.today ? "mc-day--today" : "", day.meals.length ? "" : "mc-day--empty"]
    .filter(Boolean)
    .join(" ");
  const title = `<h3 class="mc-day__title"><span class="mc-day__name">${esc(day.name)}</span><span class="mc-day__date">${esc(day.date)}</span></h3>`;
  if (!day.meals.length) return `<article class="${cls}">${title}<p class="mc-day__none">Nothing planned</p></article>`;
  const rows = day.meals
    .map(([type, name, url], j) => {
      const inner = `<span class="mc-meal__type">${esc(type)}</span><span class="mc-meal__name">${esc(name)}</span>`;
      const f = focus && i === 1 && j === 1 ? " is-focus" : "";
      return url
        ? `<li><button type="button" class="mc-meal${f}">${inner}</button></li>`
        : `<li><span class="mc-meal">${inner}</span></li>`;
    })
    .join("");
  return `<article class="${cls}">${title}<ul class="mc-day__meals">${rows}</ul></article>`;
}

function directionB() {
  if (state === "empty")
    return `<div class="mc-state"><p class="mc-state__title">Nothing planned for the next 7 days</p><p class="mc-state__help">Meals you plan in Mealie show up here.</p></div>`;
  if (state === "error")
    return `<div class="mc-state mc-state--error" role="status"><p class="mc-state__title"><span class="mc-lamp" aria-hidden="true"></span>Couldn't get the meal plan</p><p class="mc-state__help">Calvin tries again every 15 minutes. Settings › Plugins shows what went wrong.</p></div>`;
  const grid = `<div class="mc-grid">${WEEK.map(dayCard).join("")}</div>`;
  if (state === "stale")
    return `<div class="mc-stack"><p class="mc-note" role="status"><span class="mc-lamp" aria-hidden="true"></span>Couldn't update the meal plan. This is from 11:45.</p>${grid}</div>`;
  return grid;
}

// ---- direction C: tonight's dinner as the hero, the rest of the week as a list ----
function directionC() {
  if (state === "error") return directionB();
  const empty = state === "empty";
  const noimage = state === "noimage";
  const hero = empty
    ? `<div class="mc-state"><p class="mc-state__title">Nothing planned for tonight</p><p class="mc-state__help">Meals you plan in Mealie show up here.</p></div>`
    : `<button type="button" class="sp-hero${focus ? " is-focus" : ""}">${
        noimage ? "" : `<div class="sp-hero__img sp-photo" role="presentation"></div>`
      }<span class="sp-hero__text"><span class="sp-hero__kicker">Tonight</span><span class="sp-hero__title">Salmon with dill potatoes</span><span class="sp-hero__meta">Ready in 35 minutes, serves 4</span></span></button>`;
  const rows = WEEK.slice(1)
    .map(day => {
      const meals = empty ? [] : day.meals;
      const day_ = `<span class="sp-row__day">${esc(day.name)}</span>`;
      if (!meals.length)
        return `<li><span class="sp-row">${day_}<span class="sp-row__none">Nothing planned</span></span></li>`;
      const main = meals.find(m => m[0] === "Dinner") || meals[0];
      const more = meals.filter(m => m !== main).map(m => `${m[0]}: ${m[1]}`).join(". ");
      const body = `<span class="sp-row__main"><span class="sp-row__name">${esc(main[1])}</span>${more ? `<span class="sp-row__more">${esc(more)}</span>` : ""}</span>`;
      return main[2]
        ? `<li><button type="button" class="sp-row">${day_}${body}</button></li>`
        : `<li><span class="sp-row">${day_}${body}</span></li>`;
    })
    .join("");
  return `<div class="sp${noimage ? " sp--noimage" : ""}">${hero}<section class="sp-list"><h3 class="sp-list__title">This week</h3><ul>${rows}</ul></section></div>`;
}

function renderer() {
  if (dir === "current") {
    // PR #37: days with nothing planned are dropped; an error is a card with a fake meal row.
    if (state === "error")
      return cardGrid({ errorCard: { title: "Meal plan unavailable", label: "", text: "Authentication failed — check the API token." }, columns: 220 });
    if (state === "empty") return cardGrid({ emptyCard: "Next 7 days", columns: 220 });
    const days = WEEK.filter(d => d.meals.length).map(d => ({ ...d, name: d.name }));
    return cardGrid({ days, columns: 220, lowerTypes: true });
  }
  if (dir === "a") {
    // Plugin only: every day of the range, meal names as Mealie writes them, a wall-worded
    // failure. The renderer is unchanged, so the columns stay at 220px: at 160px (a strip
    // of seven) today's rows break names mid-word.
    if (state === "error")
      return cardGrid({ errorCard: { title: "Meal plan", label: "", text: "Couldn't get the meal plan. Trying again every 15 minutes." }, columns: 220 });
    if (state === "empty") return cardGrid({ emptyCard: "Next 7 days", columns: 220 });
    return cardGrid({ days: WEEK, columns: 220 });
  }
  if (dir === "c") return directionC();
  return directionB();
}

function calendar() {
  const dows = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => `<div class="cal__dow">${d}</div>`).join("");
  let cells = "";
  for (let i = 0; i < 35; i++) {
    const n = i; // 30 Nov is the first cell
    const day = n === 0 ? 30 : n;
    const cls = ["cal__day", n === 0 || n > 31 ? "cal__day--out" : "", n === 6 ? "cal__day--today" : ""].filter(Boolean).join(" ");
    cells += `<div class="${cls}">${n > 31 ? n - 31 : day}</div>`;
  }
  return `<section class="panel"><h2 class="panel__title">December 2026</h2><div class="panel__body"><div class="cal">${dows}${cells}</div></div></section>`;
}

const mealie = `<section class="panel" aria-label="Mealie"><h2 class="panel__title">Mealie</h2><div class="panel__body">${renderer()}</div></section>`;
document.getElementById("app").innerHTML = `
  <header class="bar"><span class="bar__logo">CAL·VIN</span><span class="bar__time">12:30</span><span class="bar__menu" aria-hidden="true">⋯</span></header>
  <main class="regions regions--${layout}">${layout === "split" ? calendar() : ""}${mealie}</main>`;

// The fit-clamp: content taller than its region scrolls, with the shared edge shade.
requestAnimationFrame(() => {
  for (const body of document.querySelectorAll(".panel__body")) {
    const el = body.firstElementChild;
    if (el && el.scrollHeight > el.clientHeight + 1) el.classList.add("is-clamped", "calvin-plugin-scroll-shade", "calvin-plugin-scroll-shade--block");
  }
  document.body.dataset.galleryReady = "";
});
