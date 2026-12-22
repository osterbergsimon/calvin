<template>
  <div v-for="theme in themes" :key="theme" :class="{ dark: theme === 'dark' }">
    <div class="gallery" :data-theme="theme">
      <h1 class="gallery__heading">Renderer gallery — {{ theme }}</h1>

      <!-- weather-forecast: every state with fixed, past dates, so no label
           depends on the clock ("Today" and "Tomorrow" are pinned in
           WeatherForecastDates.spec.js). ?section=weather-forecast shows this
           alone. -->
      <template v-if="section === 'weather-forecast'">
        <section
          v-for="state in weatherStates"
          :key="state.id"
          class="gallery__panel gallery__panel--weather"
          :data-test="`gallery-weather-forecast-${state.id}`"
        >
          <header class="gallery__panel-header">weather-forecast: {{ state.title }}</header>
          <div class="gallery__panel-body">
            <SchemaRenderer :schema="state.schema" :data="state.data" />
          </div>
        </section>
      </template>

      <template v-else>
        <!-- statusbar strip -->
        <div class="gallery__bar">
          <span class="gallery__clock">21:47</span>
          <SchemaRenderer
            :schema="fixtures.statusRow.schema"
            :data="fixtures.statusRow.data"
            context="statusbar"
          />
        </div>

        <!-- A crowded bar (CLV-514): at 260 px a tile below the four-character
           floor drops with its divider, while the short whole "2°" stays. -->
        <p class="gallery__caption">
          Status bar at 260 px: an unreadable value drops its whole tile; a short whole value stays.
        </p>
        <GalleryNarrowBar>
          <span class="gallery__clock">21:47</span>
          <div class="gallery__tiles">
            <SchemaRenderer
              v-for="tile in fixtures.statusCrowded"
              :key="tile.label"
              :schema="tile.schema"
              :data="tile.data"
              context="statusbar"
            />
          </div>
        </GalleryNarrowBar>

        <div class="gallery__grid">
          <section
            v-for="f in panels"
            :key="f.title"
            class="gallery__panel focus-panel-mock"
            :class="{ 'gallery__panel--wide': f.wide }"
          >
            <header class="gallery__panel-header">{{ f.title }}</header>
            <div class="gallery__panel-body">
              <SchemaRenderer :schema="f.schema" :data="f.data" :context="f.context || 'panel'" />
            </div>
          </section>
        </div>

        <!-- spotlight reads its own size (a container query), so each state is
           drawn in a stage of a fixed size: the wide region (two columns), the
           800x480 wall's region (short: 2:1 photo, one line per day) and a
           narrow region (stacked). -->
        <section class="gallery__spotlight" data-test="gallery-spotlight">
          <h2 class="gallery__section-title">spotlight</h2>
          <div class="gallery__stages">
            <figure
              v-for="stage in spotlightStages"
              :key="stage.id"
              class="gallery__stage"
              :class="`gallery__stage--${stage.size}`"
              :data-test="`gallery-spotlight-${stage.id}`"
            >
              <figcaption class="gallery__caption">{{ stage.label }}</figcaption>
              <div class="gallery__panel gallery__stage-panel focus-panel-mock">
                <div class="gallery__stage-body">
                  <SchemaRenderer
                    :schema="spotlight.schema"
                    :data="stage.data"
                    plugin-id="gallery"
                  />
                </div>
              </div>
            </figure>
          </div>
        </section>

        <!-- card-grid: every state it has (calvin-phkx). Open the page with forced
           colours on to see the today border and lamps there. -->
        <section
          v-for="state in cardGridStates"
          :key="state.id"
          class="gallery__panel gallery__panel--cards"
          :class="`gallery__panel--${state.id}`"
          :data-test="`gallery-card-grid-${state.id}`"
        >
          <header class="gallery__panel-header">card-grid: {{ state.title }}</header>
          <div class="gallery__panel-body">
            <SchemaRenderer :schema="state.schema" :data="state.data" />
          </div>
        </section>

        <!-- switch-grid acts, so it gets a stub runner instead of the API:
           Lamp A/B switch, Fan C fails to reach the hub, Plug E is refused. -->
        <section class="gallery__panel gallery__panel--switch" data-test="gallery-switch-grid">
          <header class="gallery__panel-header">switch-grid</header>
          <div class="gallery__panel-body">
            <SwitchGrid
              :schema="switchGrid.schema"
              :data="switchGrid.data"
              :run-action="galleryRunAction"
            />
          </div>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup>
import SchemaRenderer from "../components/plugins/SchemaRenderer.vue";
import SwitchGrid from "../components/plugins/renderers/SwitchGrid.vue";
import GalleryNarrowBar from "./GalleryNarrowBar.vue";

// ?theme=dark / ?theme=light renders a single theme (handy for screenshots)
const themeParam = new URLSearchParams(window.location.search).get("theme");
const themes = themeParam ? [themeParam] : ["light", "dark"];
const section = new URLSearchParams(window.location.search).get("section");

const svgImage =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='800' height='500'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='%23334155'/><stop offset='1' stop-color='%230e7490'/></linearGradient></defs><rect width='800' height='500' fill='url(%23g)'/><circle cx='620' cy='120' r='60' fill='%23f3b052' opacity='0.9'/></svg>`
  );

const switchItem = (id, label, group, state) => ({
  id,
  label,
  group,
  state,
  action:
    state === "unavailable"
      ? null
      : { name: "set_onoff", params: { device: id, on: state !== "on" } },
});

const switchGrid = {
  schema: { kind: "switch-grid", unreachable_text: "Couldn't reach Homey" },
  data: {
    items: [
      switchItem("lamp-a", "Lamp A", "Group A", "on"),
      switchItem("lamp-b", "Lamp B", "Group A", "off"),
      switchItem("fan-c", "Fan C", "Group A", "off"),
      switchItem("plug-d", "Plug D", "Group B", "unavailable"),
      switchItem("plug-e", "Plug E", "Group B", "on"),
    ],
  },
};

// A drawn plate stands in for a recipe photo: no photo may be committed, and
// the gallery takes no network.
const platePhoto =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='640' height='400'><rect width='640' height='400' fill='#3b4a42'/><circle cx='320' cy='200' r='150' fill='#dcd6cc'/><circle cx='320' cy='200' r='132' fill='#f6f3ee'/><ellipse cx='285' cy='185' rx='70' ry='42' fill='#e48a66'/><circle cx='365' cy='235' r='30' fill='#e9d8a6'/><circle cx='330' cy='255' r='24' fill='#e9d8a6'/><circle cx='380' cy='160' r='16' fill='#6f8f4e'/></svg>`
  );

const spotlightWeek = {
  hero: {
    label: "Tonight",
    name: "Salmon with dill potatoes",
    meta: "Ready in 35 minutes, serves 4",
    image: platePhoto,
    url: "https://mealie.example/recipes/salmon",
  },
  days: [
    {
      day: "Tomorrow",
      main: "Slow-cooked beef stew with root vegetables",
      more: "Breakfast: Overnight oats. Lunch: Chicken caesar salad",
      url: "https://mealie.example/recipes/stew",
    },
    {
      day: "Tuesday",
      main: "Pad thai with prawns",
      more: "Lunch: Tomato soup",
      url: "https://mealie.example/recipes/pad-thai",
    },
    { day: "Wednesday" },
    {
      day: "Thursday",
      main: "Spaghetti carbonara",
      url: "https://mealie.example/recipes/carbonara",
    },
    { day: "Friday", main: "Pizza night" },
    {
      day: "Saturday",
      main: "Roast chicken",
      more: "Breakfast: Pancakes with berries",
      url: "https://mealie.example/recipes/roast-chicken",
    },
  ],
};

const spotlight = {
  schema: {
    kind: "spotlight",
    error_path: "$.error",
    error_text: "Couldn't get the meal plan",
    empty_text: "Nothing planned for tonight",
    empty_help: "Meals you plan in Mealie show up here.",
    hero: {
      path: "$.hero",
      kicker_path: "$.label",
      title_path: "$.name",
      meta_path: "$.meta",
      image_url_path: "$.image",
      click_url_path: "$.url",
    },
    list: {
      title: "This week",
      items_path: "$.days",
      item: {
        day_path: "$.day",
        main_path: "$.main",
        more_path: "$.more",
        click_url_path: "$.url",
      },
    },
  },
};

const noImageWeek = { ...spotlightWeek, hero: { ...spotlightWeek.hero, image: "" } };
const emptyWeek = { hero: null, days: spotlightWeek.days.map(d => ({ day: d.day })) };
const failedWeek = { error: "Authentication failed: check the API token." };
// A 110-character recipe name: the hero clamps it and keeps its meta line.
const longWeek = {
  ...spotlightWeek,
  hero: {
    ...spotlightWeek.hero,
    name: "Grandmother's slow-roasted lamb shoulder with rosemary, garlic and lemon potatoes and a fresh minted pea purée",
  },
};
// A photo that fails to load: the hero falls back to type only.
const badPhotoWeek = {
  ...spotlightWeek,
  hero: { ...spotlightWeek.hero, image: "data:image/png;base64,AAAA" },
};

const spotlightStages = [
  { id: "week-wide", size: "wide", label: "Week, a wide region", data: spotlightWeek },
  { id: "week-wall", size: "wall", label: "Week, the 800×480 wall", data: spotlightWeek },
  { id: "week-narrow", size: "narrow", label: "Week, a narrow region", data: spotlightWeek },
  { id: "noimage-wall", size: "wall", label: "No photo: type-only hero", data: noImageWeek },
  { id: "noimage-narrow", size: "narrow", label: "No photo, narrow", data: noImageWeek },
  { id: "empty-wall", size: "wall", label: "Nothing planned this week", data: emptyWeek },
  { id: "nothing-wall", size: "wall", label: "Empty payload", data: {} },
  { id: "error-wall", size: "wall", label: "Couldn't get the plan", data: failedWeek },
  { id: "week-panorama", size: "panorama", label: "Week, a 1920×720 region", data: spotlightWeek },
  { id: "long-wall", size: "wall-low", label: "A long name, 800×480 single", data: longWeek },
  { id: "week-pocket", size: "pocket", label: "Week, a short narrow split", data: spotlightWeek },
  { id: "long-pocket", size: "pocket", label: "A long name, short and narrow", data: longWeek },
  { id: "badphoto-wall", size: "wall", label: "The photo fails to load", data: badPhotoWeek },
];

const galleryFailure = (status, code) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data: { detail: { code, message: "" } } },
  });

// Answers after a short wait so the pending label shows, like a real hub. The
// answered item carries its new action, whose params target the opposite state
// (docs: PLUGIN_FRONTEND_COMPONENTS.md), so a second tap sends the other way.
function galleryRunAction(action) {
  const { device, on } = action.params;
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      if (device === "fan-c") reject(galleryFailure(502, "plugin_action_failed"));
      else if (device === "plug-e") reject(galleryFailure(403, "plugin_action_refused"));
      else {
        const item = switchGrid.data.items.find(i => i.id === device);
        resolve({
          item: {
            ...item,
            state: on ? "on" : "off",
            action: { name: action.name, params: { ...action.params, on: !on } },
          },
        });
      }
    }, 400);
  });
}

const fixtures = {
  statusRow: {
    schema: {
      kind: "status",
      data_path: "$.items",
      item: {
        icon_path: "$.icon",
        label_path: "$.label",
        value_path: "$.value",
        unit_path: "$.unit",
        status_path: "$.status",
      },
    },
    data: {
      items: [
        { icon: "", label: "CPU", value: "34", unit: "%", status: "ok" },
        { icon: "", label: "Temp", value: "71", unit: "°C", status: "warn" },
        { icon: "", label: "Disk", value: "82", unit: "%", status: "ok" },
      ],
    },
  },
  statusCrowded: [
    {
      label: "departures",
      schema: {
        kind: "status",
        data_path: "$.items",
        item: { label_path: "$.label", value_path: "$.value", unit_path: "$.unit" },
      },
      data: {
        items: [{ label: "Departures from the central station", value: "Pendeltåg 41 · 3 min" }],
      },
    },
    {
      label: "yr",
      schema: {
        kind: "status",
        data_path: "$.items",
        item: { label_path: "$.label", value_path: "$.value", unit_path: "$.unit" },
      },
      data: { items: [{ label: "Yr", value: "2", unit: "°" }] },
    },
    {
      label: "energy",
      schema: {
        kind: "status",
        data_path: "$.items",
        item: { label_path: "$.label", value_path: "$.value", unit_path: "$.unit" },
      },
      data: { items: [{ label: "Elpris just nu", value: "148,2 öre/kWh" }] },
    },
  ],
};

const mealSchema = {
  kind: "card-grid",
  data_path: "$.days",
  layout: { columns: "auto-fit-160" },
  error_path: "$.error",
  error_text: "Couldn't get the meal plan",
  stale_text: "Couldn't update the meal plan",
  empty_text: "Nothing planned for the next 7 days",
  empty_help: "Meals you plan in Mealie show up here.",
  poll_interval_ms: 900000,
  card: {
    title_path: "$.day",
    date_path: "$.date",
    items_path: "$.meals",
    highlight_path: "$.today",
    item: { label_path: "$.type", value_path: "$.name", click_url_path: "$.url" },
  },
};

const meal = (type, name, url = `https://mealie.example/recipes/${type}`) => ({ type, name, url });
const week = [
  {
    day: "Today",
    date: "Sun 6 Dec",
    today: true,
    meals: [
      meal("Breakfast", "Overnight oats with blueberries"),
      meal("Lunch", "Tomato soup and grilled cheese"),
      meal("Dinner", "Salmon with dill potatoes"),
    ],
  },
  {
    day: "Tomorrow",
    date: "Mon 7 Dec",
    meals: [meal("Dinner", "Slow-cooked beef stew with root vegetables")],
  },
  { day: "Tuesday", date: "8 Dec", meals: [] },
  { day: "Wednesday", date: "9 Dec", meals: [meal("Dinner", "Pizza night", null)] },
];

const cardGridStates = [
  { id: "week", title: "week with today and an empty day", data: { days: week } },
  { id: "narrow", title: "narrow cards", data: { days: week.slice(0, 2) } },
  { id: "focus", title: "focused row", data: { days: week.slice(0, 2) } },
  {
    id: "stale",
    title: "stale",
    data: { error: "x", as_of: "2026-01-05T11:45:00", days: week.slice(0, 3) },
  },
  { id: "error", title: "failure", data: { error: "x", days: [] } },
  { id: "empty", title: "nothing in range", data: { days: [] } },
  {
    id: "all-empty",
    title: "every day empty",
    data: { days: week.map(day => ({ ...day, meals: [] })) },
  },
].map(state => ({ ...state, schema: mealSchema }));

// A payload from before the new keys: no date, no today, lower-case types.
cardGridStates.push({
  id: "older",
  title: "older schema",
  schema: {
    kind: "card-grid",
    data_path: "$.days",
    layout: { columns: 3 },
    card: {
      title_path: "$.day",
      items_path: "$.meals",
      item: { label_path: "$.type", value_path: "$.name" },
    },
    empty_text: "Nothing planned.",
  },
  data: {
    days: [
      { day: "Tuesday", meals: [meal("lunch", "Tomato soup with grilled cheese", null)] },
      { day: "Wednesday", meals: [meal("dinner", "Pasta carbonara", null)] },
      { day: "Thursday", meals: [] },
    ],
  },
});

const panels = [
  {
    title: "status · tile",
    schema: {
      kind: "status",
      layout: "tile",
      data_path: "$.items",
      item: {
        label_path: "$.label",
        value_path: "$.value",
        unit_path: "$.unit",
        status_path: "$.status",
      },
    },
    data: {
      items: [
        { label: "Indoor", value: "21.4", unit: "°C", status: "ok" },
        { label: "CPU temp", value: "78", unit: "°C", status: "warn" },
        { label: "Feed", value: "down", unit: "", status: "error" },
      ],
    },
  },
  {
    title: "status · list",
    schema: {
      kind: "status",
      layout: "list",
      data_path: "$.items",
      item: {
        label_path: "$.label",
        value_path: "$.value",
        unit_path: "$.unit",
        status_path: "$.status",
      },
    },
    data: {
      items: [
        { label: "Uptime", value: "14 d", status: "ok" },
        { label: "Memory", value: "612", unit: "MB", status: "ok" },
        { label: "SD card", value: "94", unit: "%", status: "error" },
        { label: "Wi-Fi", value: "-52", unit: "dBm", status: "ok" },
      ],
    },
  },
  {
    title: "metric-dashboard",
    schema: {
      kind: "metric-dashboard",
      data_path: "$.metrics",
      layout: { columns: 2 },
      tile: {
        label_path: "$.label",
        value_path: "$.value",
        unit_path: "$.unit",
        status_path: "$.status",
      },
    },
    data: {
      metrics: [
        { label: "CPU", value: "34", unit: "%", status: "ok" },
        { label: "Memory", value: "58", unit: "%", status: "ok" },
        { label: "Temp", value: "78", unit: "°C", status: "warn" },
        { label: "Disk", value: "94", unit: "%", status: "error" },
      ],
    },
  },
  {
    title: "weather-forecast",
    wide: true,
    schema: {
      kind: "weather-forecast",
      current_path: "$.current",
      forecast_path: "$.forecast",
      current: {
        temperature_path: "$.temp",
        description_path: "$.desc",
        icon_path: "$.icon",
        feels_like_path: "$.feels",
        humidity_path: "$.humidity",
        wind_speed_path: "$.wind",
      },
      forecast: {
        date_path: "$.date",
        icon_path: "$.icon",
        temp_min_path: "$.min",
        temp_max_path: "$.max",
      },
      units: { temperature: "°", wind: "m/s" },
    },
    data: {
      current: {
        temp: 3.6,
        desc: "light snow",
        icon: "mdi:weather-snowy",
        feels: -1.2,
        humidity: 86,
        wind: 6.4,
      },
      forecast: [
        { date: "2026-07-01", icon: "mdi:weather-snowy", min: -2, max: 4 },
        { date: "2026-07-02", icon: "mdi:weather-partly-cloudy", min: -1, max: 6 },
        { date: "2026-07-03", icon: "mdi:weather-sunny", min: 0, max: 8 },
        { date: "2026-07-04", icon: "mdi:weather-rainy", min: 2, max: 7 },
        { date: "2026-07-05", icon: "mdi:weather-cloudy", min: 1, max: 5 },
      ],
    },
  },
  {
    title: "item-list",
    schema: {
      kind: "item-list",
      data_path: "$.entries",
      item: {
        timestamp_path: "$.time",
        label_path: "$.title",
        value_path: "$.detail",
        click_url_path: "$.url",
      },
    },
    data: {
      entries: [
        {
          time: "08:12",
          title: "Backup finished",
          detail: "412 photos synced from Immich",
          url: "https://immich.example/albums",
        },
        {
          time: "07:30",
          title: "Mail checked",
          detail: "2 new photo attachments saved",
          url: "https://mail.example/inbox",
        },
        {
          time: "06:00",
          title: "Meal plan updated",
          detail: "This week from Mealie",
          url: "https://mealie.example/meal-plans",
        },
      ],
    },
  },
  {
    title: "image-with-caption",
    schema: {
      kind: "image-with-caption",
      image_url_path: "$.url",
      title_path: "$.title",
      caption_path: "$.caption",
      metadata_path: "$.meta",
    },
    data: {
      url: svgImage,
      title: "Sunset over the bay",
      caption: "From the family album",
      meta: "2026-06-28 · Immich",
    },
  },
  {
    title: "status · empty payload",
    schema: { kind: "status", layout: "list", data_path: "$.missing", item: { label: "x" } },
    data: {},
  },
];
const weather = panels.find(f => f.title === "weather-forecast");
const weatherStates = [
  { id: "full", title: "current and forecast", data: weather.data },
  {
    id: "forecast-only",
    title: "forecast only",
    data: { forecast: weather.data.forecast },
  },
  {
    id: "long",
    title: "long descriptions",
    data: {
      forecast: weather.data.forecast.map(day => ({
        ...day,
        desc: "heavy sleet showers and thunder",
      })),
    },
    forecast: { ...weather.schema.forecast, description_path: "$.desc" },
  },
  { id: "error", title: "failed fetch", data: { error: "gallery fixture" } },
].map(({ forecast, ...state }) => ({
  ...state,
  schema: forecast ? { ...weather.schema, forecast } : weather.schema,
}));
</script>

<style scoped>
.gallery {
  background: var(--bg-0);
  padding: 2rem;
  min-height: 100vh;
  font-family: var(--font-ui);
}

.gallery__heading {
  color: var(--ink-3);
  font-size: var(--fs-xs);
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  margin: 0 0 1rem;
}

.gallery__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 1.25rem;
  background: var(--bg-1);
  border: 1px solid var(--line);
  border-radius: var(--radius-inset);
  padding: 0.4rem 1rem;
  margin-bottom: 1.5rem;
  width: fit-content;
}

:deep(.gallery__bar--narrow) {
  width: 260px;
  max-width: 100%;
  overflow: hidden;
  flex-wrap: nowrap;
}

.gallery__tiles {
  display: flex;
  align-items: center;
  gap: var(--gap-inline);
  min-width: 0;
  overflow: hidden;
}

.gallery__caption {
  max-width: 40rem;
  margin: 0 0 0.5rem;
  color: var(--ink-3);
  font-size: var(--fs-xs);
}

.gallery__clock {
  font-family: var(--font-data);
  font-weight: 600;
  color: var(--ink);
}

.gallery__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.5rem;
  max-width: 1400px;
}

.gallery__panel {
  background: var(--bg-1);
  border: 1px solid var(--line);
  border-radius: var(--radius-inset);
  display: flex;
  flex-direction: column;
  min-height: 320px;
  overflow: hidden;
}

.gallery__panel--wide {
  grid-column: span 2;
}

.gallery__panel--cards {
  max-width: 1400px;
  margin-top: 1.5rem;
  min-height: 0;
}

.gallery__panel--narrow {
  max-width: 34rem;
}

/* A still shot cannot hold focus, so this entry draws the ring itself. */
.gallery__panel--focus :deep(.card-grid__card:nth-child(2) button.card-grid__row) {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

.gallery__panel-header {
  padding: 0.5rem 1rem;
  color: var(--ink);
  font-family: var(--font-display);
  font-size: var(--fs-xl);
  font-weight: 700;
}

.gallery__spotlight {
  max-width: 1920px;
  margin-top: 1.5rem;
}

.gallery__section-title {
  margin: 0 0 0.75rem;
  color: var(--ink);
  font-family: var(--font-display);
  font-size: var(--fs-xl);
  font-weight: 700;
}

.gallery__stages {
  display: flex;
  flex-wrap: wrap;
  gap: 1.5rem;
  align-items: flex-start;
}

.gallery__stage {
  margin: 0;
  max-inline-size: 100%;
}

/* Region sizes, not page sizes: the renderer reads its own box. */
.gallery__stage--wide .gallery__stage-panel {
  inline-size: 1200px;
  block-size: 600px;
}

.gallery__stage--wall .gallery__stage-panel {
  inline-size: 768px;
  block-size: 400px;
}

.gallery__stage--narrow .gallery__stage-panel {
  inline-size: 358px;
  block-size: 640px;
}

/* The reviewers' regions (the renderer box is the panel less 2 x 16px): a
   1920x720 single region, an 800x480 single region and a 292x321 split. */
.gallery__stage--panorama .gallery__stage-panel {
  inline-size: 1888px;
  block-size: 625px;
}

.gallery__stage--wall-low .gallery__stage-panel {
  inline-size: 768px;
  block-size: 361px;
}

.gallery__stage--pocket .gallery__stage-panel {
  inline-size: 324px;
  block-size: 353px;
}

.gallery__stage-panel {
  max-inline-size: 100%;
  min-height: 0;
}

.gallery__stage-body {
  flex: 1;
  min-height: 0;
  padding: var(--gap-4);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.gallery__panel--weather {
  max-width: 1400px;
  margin-top: 1.5rem;
}

.gallery__panel--switch {
  max-width: 1400px;
  margin-top: 1.5rem;
  min-height: 0;
}

.gallery__panel-body {
  flex: 1;
  min-height: 0;
  padding: 1rem;
  overflow: hidden;
}

/* Doctrine §4.8: a phone gets one column with a 16px page gutter and never a
   horizontal page scroll. The strip wraps its clock onto its own line, and on
   the smallest phones its status cells wrap too. */
@media (max-width: 600px) {
  .gallery {
    padding: var(--gap-4);
  }
  .gallery__grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .gallery__panel--wide {
    grid-column: auto;
  }
  .gallery__bar:not(.gallery__bar--narrow) > :deep(.status) {
    flex-wrap: wrap;
    min-width: 0;
    max-width: 100%;
  }
}
</style>
