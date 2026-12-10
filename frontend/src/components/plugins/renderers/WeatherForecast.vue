<template>
  <section
    v-if="data && !data.error"
    ref="rootEl"
    class="weather-forecast-renderer"
    :class="{
      'weather-forecast-renderer--compact': compact,
      'weather-forecast-renderer--forecast-only': !current,
    }"
  >
    <div v-if="current" class="weather-forecast-renderer__current">
      <div class="weather-forecast-renderer__main">
        <svg class="weather-forecast-renderer__icon" viewBox="0 0 24 24" aria-hidden="true">
          <path :d="weatherIconPath(currentIcon)" />
        </svg>
        <div class="weather-forecast-renderer__temp">
          <span class="weather-forecast-renderer__temp-value">{{ round(currentTemperature) }}</span>
          <span class="weather-forecast-renderer__temp-unit">{{ temperatureUnit }}</span>
        </div>
        <div v-if="currentDescription" class="weather-forecast-renderer__desc">
          {{ capitalize(currentDescription) }}
        </div>
      </div>

      <div v-if="!hideDetails" class="weather-forecast-renderer__details">
        <div v-if="hasValue(feelsLike)" class="calvin-plugin-readout">
          <span class="calvin-plugin-readout__label">Feels like</span>
          <span class="weather-forecast-renderer__detail-value">
            {{ round(feelsLike) }}{{ temperatureUnit }}
          </span>
        </div>
        <div v-if="hasValue(humidity)" class="calvin-plugin-readout">
          <span class="calvin-plugin-readout__label">Humidity</span>
          <span class="weather-forecast-renderer__detail-value">{{ round(humidity) }}%</span>
        </div>
        <div v-if="hasValue(windSpeed)" class="calvin-plugin-readout">
          <span class="calvin-plugin-readout__label">Wind</span>
          <span class="weather-forecast-renderer__detail-value">
            {{ round(windSpeed) }} {{ windUnit }}
          </span>
        </div>
        <div v-if="hasValue(pressure)" class="calvin-plugin-readout">
          <span class="calvin-plugin-readout__label">Pressure</span>
          <span class="weather-forecast-renderer__detail-value">{{ round(pressure) }} hPa</span>
        </div>
      </div>
    </div>

    <div v-if="forecast.length" class="weather-forecast-renderer__forecast">
      <h4 class="calvin-plugin-readout__label">Forecast</h4>
      <div
        ref="itemsEl"
        class="weather-forecast-renderer__items"
        :class="shadeClass"
        :style="[stripStyle, clampStyle]"
      >
        <article
          v-for="(day, index) in forecast"
          :key="dateFor(day) || index"
          class="weather-forecast-renderer__item"
        >
          <div class="weather-forecast-renderer__date">{{ formatForecastDate(dateFor(day)) }}</div>
          <svg class="weather-forecast-renderer__small-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path :d="weatherIconPath(iconFor(day))" />
          </svg>
          <div class="weather-forecast-renderer__temps">
            <span class="weather-forecast-renderer__high">
              {{ round(tempMaxFor(day)) }}{{ temperatureUnit }}
            </span>
            <span class="weather-forecast-renderer__low">
              {{ round(tempMinFor(day)) }}{{ temperatureUnit }}
            </span>
          </div>
          <div v-if="descriptionFor(day)" class="weather-forecast-renderer__forecast-desc">
            {{ capitalize(descriptionFor(day)) }}
          </div>
        </article>
      </div>
    </div>
  </section>
  <div v-else-if="data?.error" class="weather-forecast-renderer weather-forecast-renderer--error">
    <EmptyState
      compact
      :inset="false"
      message="Couldn't get the weather."
      help="It will try again soon."
    />
  </div>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { useResizeObserver } from "@vueuse/core";
import { resolvePath } from "../../../utils/jsonPath";
import { parseDateValue } from "../../../utils/eventDays";
import { weatherIconPath } from "../../../utils/weatherIcons";
import { useFitScroll } from "../../../composables/useFitScroll.js";
import { logError } from "../../../utils/logger";
import EmptyState from "../../ui/EmptyState.vue";

const props = defineProps({
  schema: { type: Object, required: true },
  data: { type: [Object, Array], default: null },
});

// The plugin's own error text stays in the log: a failed fetch gets one plain
// sentence on the wall, never the raw message.
watch(
  () => props.data?.error,
  error => {
    if (error) logError("[WeatherForecast]", error);
  },
  { immediate: true }
);

const currentSpec = computed(() => props.schema.current || {});
const forecastSpec = computed(() => props.schema.forecast || {});
const units = computed(() => props.schema.units || {});

const current = computed(() =>
  props.schema.current_path
    ? resolvePath(props.data, props.schema.current_path)
    : props.data?.current
);
const forecast = computed(() => {
  const items = props.schema.forecast_path
    ? resolvePath(props.data, props.schema.forecast_path)
    : props.data?.forecast;
  return Array.isArray(items) ? items : [];
});

// A short region (an 800x480 kiosk) keeps the forecast on screen: the hero goes
// on one row first, then the facts give way, since the forecast matters more.
// Heights are the region's own, so this follows the region, not the viewport.
const COMPACT_BELOW = 520;
const HIDE_DETAILS_BELOW = 420;
const rootEl = ref(null);
const regionHeight = ref(Infinity);
useResizeObserver(rootEl, ([entry]) => {
  regionHeight.value = entry.contentRect.height;
});
const compact = computed(() => regionHeight.value < COMPACT_BELOW);
const hideDetails = computed(() => regionHeight.value < HIDE_DETAILS_BELOW);

const itemsEl = ref(null);
const { clampStyle, shadeClass } = useFitScroll(itemsEl, {
  axis: "inline",
  itemSelector: ".weather-forecast-renderer__item",
  data: () => props.data,
});
// Columns never shrink below their natural width, so a strip wider than the
// region OVERFLOWS (what useFitScroll clamps/scrolls); a strip narrower than the
// region shares the spare width so the days span it.
const stripStyle = { gridAutoColumns: "minmax(max-content, 1fr)" };

const temperatureUnit = computed(() => units.value.temperature || "°C");
const windUnit = computed(() => units.value.wind || "m/s");

function pick(source, path, literal) {
  return path ? resolvePath(source, path) : literal;
}

function currentPick(pathKey, literalKey) {
  const spec = currentSpec.value;
  return pick(current.value, spec[pathKey], spec[literalKey]);
}

const currentIcon = computed(() => currentPick("icon_path", "icon") || "mdi:weather-cloudy");
const currentTemperature = computed(() => currentPick("temperature_path", "temperature"));
const currentDescription = computed(() => currentPick("description_path", "description"));
const feelsLike = computed(() => currentPick("feels_like_path", "feels_like"));
const humidity = computed(() => currentPick("humidity_path", "humidity"));
const pressure = computed(() => currentPick("pressure_path", "pressure"));
const windSpeed = computed(() => currentPick("wind_speed_path", "wind_speed"));

function forecastPick(day, pathKey, literalKey) {
  const spec = forecastSpec.value;
  return pick(day, spec[pathKey], spec[literalKey]);
}

const dateFor = day => forecastPick(day, "date_path", "date");
const iconFor = day => forecastPick(day, "icon_path", "icon") || "mdi:weather-cloudy";
const descriptionFor = day => forecastPick(day, "description_path", "description");
const tempMinFor = day => forecastPick(day, "temp_min_path", "temp_min");
const tempMaxFor = day => forecastPick(day, "temp_max_path", "temp_max");

function hasValue(value) {
  return value !== undefined && value !== null && value !== "";
}

function round(value) {
  if (typeof value !== "number" || Number.isNaN(value)) return "";
  return Math.round(value);
}

function formatForecastDate(dateString) {
  if (!dateString) return "";
  // A bare YYYY-MM-DD is a calendar date, not UTC midnight (calvin-efyr.1).
  const date = parseDateValue(dateString);
  if (Number.isNaN(date.getTime())) return dateString;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const forecastDate = new Date(date);
  forecastDate.setHours(0, 0, 0, 0);
  const diffDays = Math.round((forecastDate - today) / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Tomorrow";
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function capitalize(value) {
  if (!value) return "";
  const str = String(value);
  return str.charAt(0).toUpperCase() + str.slice(1);
}
</script>

<style scoped>
.weather-forecast-renderer {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--gap-5);
  /* A region shorter than the whole readout scrolls it instead of cutting the
     forecast off. */
  overflow-x: hidden;
  overflow-y: auto;
  box-sizing: border-box;
}

/* A failed fetch is one err note plus its detail, centred in the region. */
.weather-forecast-renderer--error {
  align-items: center;
  justify-content: center;
  text-align: center;
}

/* The hero (icon, temperature) takes the spare height and centres in it; the
   facts and the forecast stay together at the foot of the region. */
.weather-forecast-renderer__current {
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--gap-5);
}

/* The current conditions are the panel's one big display moment: open air,
   no box — the temperature carries the hierarchy by size alone. */
.weather-forecast-renderer__main {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--gap-2);
  padding: var(--gap-3) 0 var(--gap-1);
  flex: 1 0 auto;
}

/* Short region: icon, temperature and description side by side. */
.weather-forecast-renderer--compact .weather-forecast-renderer__main {
  flex-direction: row;
  justify-content: center;
  gap: var(--gap-4);
}
.weather-forecast-renderer--compact .weather-forecast-renderer__icon {
  width: 48px;
  height: 48px;
}
.weather-forecast-renderer--compact .weather-forecast-renderer__current {
  gap: var(--gap-3);
}

.weather-forecast-renderer__icon {
  width: 72px;
  height: 72px;
  fill: var(--ink-2);
}

.weather-forecast-renderer__temp {
  display: flex;
  align-items: baseline;
  gap: var(--gap-1);
}

.weather-forecast-renderer__temp-value {
  font-family: var(--font-data);
  font-variant-numeric: tabular-nums;
  font-size: 4em;
  font-weight: var(--weight-strong);
  color: var(--ink);
  line-height: 1;
}

.weather-forecast-renderer__temp-unit {
  font-family: var(--font-data);
  font-size: 1.75em;
  font-weight: var(--weight-body);
  color: var(--ink-3);
}

.weather-forecast-renderer__desc {
  font-size: 1.05em;
  color: var(--ink-2);
}

.weather-forecast-renderer__details {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: var(--gap-4);
  border-top: 1px solid var(--line-soft);
  padding-top: var(--gap-4);
}

.weather-forecast-renderer__detail-value {
  font-family: var(--font-data);
  font-variant-numeric: tabular-nums;
  font-size: 1.2em;
  font-weight: var(--weight-title);
  color: var(--ink);
}

.weather-forecast-renderer__forecast {
  flex: none;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top: 1px solid var(--line-soft);
  padding-top: var(--gap-4);
}

/* No current conditions: the forecast is all there is, so it takes the region and
   centres its strip instead of sitting at the top of it. */
.weather-forecast-renderer--forecast-only .weather-forecast-renderer__forecast {
  flex: 1 0 auto;
  border-top: 0;
}
.weather-forecast-renderer--forecast-only .weather-forecast-renderer__items {
  flex: 1;
  align-content: center;
}

.weather-forecast-renderer__forecast h4 {
  margin: 0 0 var(--gap-3) 0;
  flex-shrink: 0;
}

/* Day columns separated by hairlines — chassis, not boxes. */
.weather-forecast-renderer__items {
  display: grid;
  grid-auto-flow: column;
  overflow-y: hidden;
}

.weather-forecast-renderer__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--gap-2);
  text-align: center;
  min-width: 90px;
  padding: var(--gap-1) var(--gap-2);
  scroll-snap-align: start;
}

.weather-forecast-renderer__item + .weather-forecast-renderer__item {
  border-left: 1px solid var(--line-soft);
}

.weather-forecast-renderer__date {
  font-family: var(--font-ui);
  font-size: 0.7em;
  font-weight: var(--weight-title);
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--ink-3);
}

.weather-forecast-renderer__small-icon {
  width: 40px;
  height: 40px;
  fill: var(--ink-2);
}

.weather-forecast-renderer__temps {
  display: flex;
  gap: var(--gap-2);
  align-items: baseline;
  font-family: var(--font-data);
  font-variant-numeric: tabular-nums;
}

.weather-forecast-renderer__high {
  font-size: 1.1em;
  font-weight: var(--weight-title);
  color: var(--ink);
}

.weather-forecast-renderer__low {
  font-size: 0.9em;
  color: var(--ink-3);
}

.weather-forecast-renderer__forecast-desc {
  font-size: 0.8em;
  color: var(--ink-2);
}
</style>
