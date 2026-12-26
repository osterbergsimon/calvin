<template>
  <div
    ref="calendarView"
    class="calendar-view"
    :class="{ 'calendar-view--fullscreen': isFullscreen }"
    tabindex="0"
    @keydown="handleKeydown"
  >
    <DashboardPanel
      title="Calendar"
      :show-title="false"
      :header-visible="!isFullscreen"
      :focused="focused"
      :dim="dim"
    >
      <div class="calendar-content">
        <!-- Always-visible header: month/year label, navigation + view switch -->
        <div ref="headerEl" class="calendar-header">
          <div class="calendar-header__label">{{ currentMonthYear }}</div>
          <!-- Always in the layout while a pointer exists, hidden until the region is
               focused: showing them on focus used to add a wrapped row and relayout
               the whole calendar (calvin-mbze). visibility:hidden also drops them
               from the tab order and the accessibility tree. -->
          <RegionHeaderControls
            v-if="controlsReserved"
            class="calendar-header__controls"
            :class="{ 'calendar-header__controls--hidden': !showControls }"
            :aria-hidden="showControls ? null : 'true'"
          >
            <Button
              v-if="!isCurrentPeriod"
              class="calendar-header__today"
              variant="primary"
              size="custom"
              title="Jump to today"
              aria-label="Jump to today"
              @click="goToToday"
            >
              Today
            </Button>
            <IconButton
              size="custom"
              :icon="mdiChevronLeft"
              label="Previous"
              title="Previous"
              @click="previousMonth"
            />
            <!-- The view is picked directly. A narrow region cannot fit three
                 segments, so it gets the same choice in a SelectPill. The
                 header's own width, measured at mount, picks one; a header with
                 no width yet shows neither (CLV-524). -->
            <template v-if="headerMeasured">
              <SegmentedControl
                v-if="!isNarrowHeader"
                class="calendar-header__view-switch"
                :model-value="viewMode"
                :options="viewOptions"
                :aria-label="viewSwitchLabel"
                @update:model-value="setViewMode"
              />
              <SelectPill
                v-else
                class="calendar-header__view-switch"
                :model-value="viewMode"
                :options="viewOptions"
                :aria-label="viewSwitchLabel"
                @update:model-value="setViewMode"
              />
            </template>
            <IconButton
              size="custom"
              :icon="mdiChevronRight"
              label="Next"
              title="Next"
              @click="nextMonth"
            />
            <CalendarViewOptions v-if="view" :region-id="regionId" :view="view" />
            <IconButton
              v-if="!isFullscreen"
              size="custom"
              class="calendar-header__fullscreen"
              :icon="mdiFullscreen"
              label="Fullscreen calendar"
              title="Fullscreen"
              @click="enterFullscreen"
            />
          </RegionHeaderControls>
        </div>

        <!-- First run: no calendar sources yet → say so and link to the fix (F4) -->
        <div v-if="noSources" class="calendar-empty-overlay">
          <EmptyState
            message="No calendars yet"
            help="Add an iCal, Google or Proton calendar link in Settings › Content › Calendars."
            action-label="Add a calendar"
            setting-id="content-calendars"
            :setup="setupEmpty"
            :region-key="regionId || ''"
            :phone-hint="setupEmpty ? null : false"
          />
        </div>
        <div
          class="calendar-grid"
          :class="{
            'agenda-view': isAgenda,
            'day-view': viewMode === 'day',
            [`week-${weekStrip.spacing}`]: isAgenda && weekStrip.spacing !== 'wide',
            'week-dense': isAgenda && weekStrip.dense,
            'week-wrapped': isWrappedWeek,
            'show-week-numbers': showWeekNumbers && !isAgenda && viewMode !== 'day',
          }"
        >
          <!-- MONTH VIEW: each week is a row of day cells, and its spanning
               ribbons ride a compact strip in the seam above it. -->
          <template v-if="isMonthView">
            <div class="calendar-weekdays month-weekdays">
              <div v-if="showWeekNumbers" class="week-spine-head">wk</div>
              <div v-for="header in weekdayHeaders" :key="header.key" class="weekday">
                {{ header.label }}
              </div>
            </div>
            <div class="calendar-weeks">
              <template v-for="(wk, weekIndex) in monthWeeks" :key="wk.key">
                <!-- Ribbon strip: a compact band in the seam above this week -->
                <div
                  v-if="wk.laneCount > 0"
                  class="mv-strip"
                  :class="{ 'has-spine': showWeekNumbers }"
                  :style="stripStyle(wk)"
                >
                  <CalendarRibbon
                    v-for="seg in wk.ribbons"
                    :key="seg.focusKey"
                    :ref="el => setMonthRef(el, seg.focusKey)"
                    :ribbon="seg"
                    :date="seg.date"
                    :is-focused="isMonthFocused(seg.focusKey)"
                    :is-selected="isEventSelected(seg.event, seg.date)"
                    @click="selectEvent"
                    @focus="() => setMonthFocus(seg.focusKey)"
                  />
                </div>

                <!-- Day-cell row: every week's is the same height while each can
                     hold an event row, else as tall as what it holds (planMonthRows) -->
                <div
                  class="week-days"
                  :class="{
                    'has-spine': showWeekNumbers,
                    'is-tight': !!monthPlan.basis,
                    'counts-under': countsUnder,
                    'is-nameless': monthPlan.nameless?.[weekIndex],
                  }"
                  :style="weekRowStyle(weekIndex)"
                >
                  <div
                    v-if="showWeekNumbers"
                    class="week-spine"
                    :class="{ 'current-week': wk.isCurrent }"
                    :aria-label="`Week ${wk.weekNumber}`"
                  >
                    <span class="week-spine-num">{{ wk.weekNumber }}</span>
                  </div>
                  <div
                    v-for="day in wk.days"
                    :key="day.date.toISOString()"
                    class="calendar-day"
                    :class="{
                      'other-month': day.otherMonth,
                      today: day.isToday,
                      weekend: isWeekend(day.date) || !!holidayName(day),
                      'red-day': !!holidayName(day),
                      'last-col': day.col === 6,
                      'has-timed': day.timedCount > 0,
                    }"
                  >
                    <div class="day-header" :title="holidayName(day) || undefined">
                      <div class="day-number">{{ day.date.getDate() }}</div>
                      <!-- On the number's line, not under the list: a wall cell has room
                           for one event row, and a count below it was clipped. -->
                      <MonthMoreCount
                        v-if="day.hiddenCount > 0"
                        :count="day.hiddenCount"
                        :all-day="day.hiddenAllDay"
                        :date="day.date"
                        :data-day-more="day.date.getTime()"
                        @open="openDay(day.date)"
                      />
                      <HolidayName v-if="holidayName(day)" :name="holidayName(day)" />
                    </div>
                    <div class="mv-timed">
                      <CalendarTimedEvent
                        v-for="item in day.timed"
                        :key="item.focusKey"
                        :ref="el => setMonthRef(el, item.focusKey)"
                        :event="item.ev"
                        :date="day.date"
                        :is-focused="isMonthFocused(item.focusKey)"
                        :is-selected="isEventSelected(item.ev, day.date)"
                        @click="selectEvent"
                        @focus="() => setMonthFocus(item.focusKey)"
                      />
                    </div>
                  </div>
                </div>
              </template>
            </div>
          </template>

          <!-- AGENDA (week strip) / DAY: per-day chip grid -->
          <template v-else>
            <div class="calendar-weekdays" :style="rollingColumnStyle">
              <div v-for="header in weekdayHeaders" :key="header.key" class="weekday">
                {{ header.label }}
              </div>
            </div>
            <div class="calendar-days" :style="rollingColumnStyle">
              <template v-for="(day, dayIndex) in calendarDays" :key="day.date.toISOString()">
                <div
                  :class="[
                    'calendar-day',
                    {
                      'other-month': day.otherMonth,
                      today: day.isToday,
                      'week-start': isWeekStart(dayIndex),
                      weekend: isWeekend(day.date) || !!holidayName(day),
                      'red-day': !!holidayName(day),
                    },
                  ]"
                >
                  <div class="day-header" :title="holidayName(day) || undefined">
                    <div class="day-number">
                      {{ day.date.getDate() }}
                    </div>
                    <!-- Only a strip in rows of seven counts what it hides (fitWeek). -->
                    <MonthMoreCount
                      v-if="hiddenInDay(day, dayIndex) > 0"
                      :count="hiddenInDay(day, dayIndex)"
                      :date="day.date"
                      :data-day-more="day.date.getTime()"
                      @open="openDay(day.date)"
                    />
                    <!-- The day view's one column is as wide as the region, so
                         its name sits beside the number, never in the date
                         header it would share with the controls. -->
                    <HolidayName
                      v-if="holidayName(day)"
                      :name="holidayName(day)"
                      :layout="isAgenda ? 'week' : 'day'"
                    />
                    <!-- Agenda/day layouts keep the inline week chip (no row to label) -->
                    <div v-if="showWeekNumbers && isWeekStart(dayIndex)" class="week-number">
                      {{ getWeekNumberForDay(dayIndex) }}
                    </div>
                  </div>
                  <div class="day-events" @transitionend="revealAfterTransition">
                    <CalendarEventItem
                      v-for="(event, eventIndex) in eventsInDay(day, dayIndex)"
                      :key="eventChipKey(day, event, eventIndex)"
                      :ref="el => setEventRef(el, dayIndex, eventIndex)"
                      :class="{ 'is-clamped': titleLines(dayIndex) }"
                      :style="{ '--title-lines': titleLines(dayIndex) }"
                      :event="event"
                      :day-index="dayIndex"
                      :event-index="eventIndex"
                      :day-date="day.date"
                      :is-focused="isFocused(dayIndex, eventIndex)"
                      :is-selected="isEventSelected(event, day.date)"
                      @click="selectEvent"
                      @focus="setFocusedEvent"
                    />
                  </div>
                </div>
              </template>
            </div>
          </template>
        </div>
      </div>
    </DashboardPanel>
    <!-- Fullscreen close button (only in fullscreen mode). After the panel and on
         --z-sticky, so it paints over the header (also --z-sticky) whether or
         not the panel makes a stacking context of its own. -->
    <div v-if="isFullscreen" class="fullscreen-close-overlay">
      <IconButton
        class="btn-close-fullscreen"
        size="lg"
        shape="circle"
        data-action="exit-fullscreen"
        :icon="mdiClose"
        title="Close Fullscreen (ESC)"
        label="Exit fullscreen"
        @click.stop="handleCloseFullscreen"
      />
    </div>

    <!-- Event Detail Panel -->
    <!-- Scrim first: both sit on --z-dialog, so the panel after it paints on top. -->
    <DialogScrim v-if="calendarStore.selectedEvent" @dismiss="closeEventDetail" />
    <EventDetailPanel
      v-if="calendarStore.selectedEvent"
      :event="calendarStore.selectedEvent"
      @close="closeEventDetail"
    />
    <!-- A day's full list, opened by its "+N more" (calvin-5f30). -->
    <DayEventsSheet
      :model-value="!!dayDate"
      :date="dayDate"
      :events="dayEvents"
      :focus-key="openedKey"
      :close-label="isMonthView ? 'Back to the month' : 'Back to the week'"
      @update:model-value="value => !value && closeDay()"
      @select="openEventFromDay"
    />
  </div>
</template>

<script setup>
import {
  ref,
  shallowRef,
  computed,
  watch,
  onMounted,
  onUnmounted,
  onActivated,
  nextTick,
} from "vue";
import { useRoute } from "vue-router";
import { useCalendarStore } from "../stores/calendar";
import { useConfigStore } from "../stores/config";
import { useModeStore } from "../stores/mode";
import { useProgressStore } from "../stores/progress";
import EventDetailPanel from "./EventDetailPanel.vue";
import { eventCoversDay, eventDayRange } from "../utils/eventDays";
import DialogScrim from "./ui/DialogScrim.vue";
import DayEventsSheet from "./DayEventsSheet.vue";
import CalendarEventItem from "./CalendarEventItem.vue";
import CalendarRibbon from "./CalendarRibbon.vue";
import CalendarTimedEvent from "./CalendarTimedEvent.vue";
import HolidayName from "./HolidayName.vue";
import MonthMoreCount from "./MonthMoreCount.vue";
import { useHolidaysStore } from "../stores/holidays";
import { buildMonthWeeks } from "../composables/useMonthLayout";
import {
  DEFAULT_EVENT_ROW_HEIGHT,
  planMonthRows,
  settleMonthRows,
  visibleTimedRows,
  MIN_ROW_EMS,
} from "@/utils/calendarDensity";
import { addMonths } from "@/utils/dateMath";
import { fitWeekRows, weekStripLayout } from "@/utils/weekStrip";
import DashboardPanel from "./DashboardPanel.vue";
import Button from "./ui/Button.vue";
import IconButton from "./ui/IconButton.vue";
import SegmentedControl from "./ui/SegmentedControl.vue";
import SelectPill from "./ui/SelectPill.vue";
import EmptyState from "./ui/EmptyState.vue";
import CalendarViewOptions from "./dashboard/CalendarViewOptions.vue";
import RegionHeaderControls from "./dashboard/RegionHeaderControls.vue";
import { useTouchCapability } from "@/composables/useTouchCapability";
import { isPhoneWidth } from "@/styles/breakpoints.js";
import { mdiChevronLeft, mdiChevronRight, mdiClose, mdiFullscreen } from "@mdi/js";

const props = defineProps({
  focused: {
    type: Boolean,
    default: false,
  },
  // Header controls follow hide/show controls; the focus light follows input.
  // null = fall back to `focused` (standalone use and older callers).
  controlsVisible: {
    type: Boolean,
    default: null,
  },
  dim: {
    type: Boolean,
    default: false,
  },
  sourceIds: {
    type: Array,
    default: () => [],
  },
  isFullscreen: {
    type: Boolean,
    default: false,
  },
  // Per-region view config: { mode, rolling, weeks, days }. Owns the calendar's
  // base granularity + rolling-window modifier (replaces the old global config).
  view: {
    type: Object,
    default: null,
  },
  // Region id this calendar belongs to — target for view-mutating controls.
  regionId: {
    type: String,
    default: null,
  },
});

const configStore = useConfigStore();
const { hasPointer } = useTouchCapability();
const showControls = computed(() => props.controlsVisible ?? props.focused);
// The controls' row is reserved only while they can actually appear: a pointer
// exists and the UI is shown, or a tap anywhere will reveal it. With the UI
// hidden and only the hot corner to reveal it, an empty row would just waste
// space (calvin-mbze review S5). Standalone use (no controlsVisible) always can.
const controlsReserved = computed(
  () =>
    hasPointer.value &&
    (props.controlsVisible === null ||
      configStore.shouldShowUI ||
      configStore.effectiveTapAnywhereReveal)
);
const sourceKey = computed(() =>
  [
    ...new Set(
      props.sourceIds.filter(id => typeof id === "string" && id.trim()).map(id => id.trim())
    ),
  ]
    .sort()
    .join(",")
);
// Base granularity + rolling modifier come from the region's `view` prop.
const viewMode = computed(() => props.view?.mode ?? "month");
const rolling = computed(() => props.view?.rolling === true);
// Display settings belong to the region: no household default layer. Missing
// weekNumbers means off; missing maxVisibleEvents means Auto (measured below).
const showWeekNumbers = computed(() => props.view?.weekNumbers === true);
const eventDensity = computed(() => {
  const value = Number(props.view?.maxVisibleEvents);
  return Number.isFinite(value) ? value : "auto";
});

// The month's fit, measured on the rendered month (settleMonthRows): what the
// weeks are planned from (`plan`) and each day's list in day order (`lists`: its
// height and what a "+N more" on its own line takes from it), which that day's
// rows follow (calvin-dvj6). Null until the month has been measured; `lists` is
// null while a fit is looking at the month with no day's rows cut.
const monthFit = shallowRef(null);
// What the last fit was made for and measured: nothing to do while it holds.
let fittedTo = "";
let fitRun = 0;
let densityObserver = null;
let fitFrame = 0;
const weekStartDay = computed(() => configStore.weekStartDay ?? 1);
const weekendDays = computed(() => configStore.weekendDays || [0, 6]);
const rollingWeeks = computed(() => Math.min(12, Math.max(1, props.view?.weeks ?? 4)));
const rollingDays = computed(() => Math.min(14, Math.max(1, props.view?.days ?? 7)));
// Look-ahead weeks appended after a non-rolling month (0 = just the month).
const extraWeeks = computed(() => Math.min(8, Math.max(0, props.view?.extraWeeks ?? 0)));
// Rolling as a windowing modifier: the base view sets the unit + count, and
// rolling only flips the anchor (period-start when off, today when on).
//   month → `weeks` weeks (off: from the month's first week; on: from today's week)
//   week  → `days` days    (off: from the current week's start; on: from today)
//   day   → a single day (no count, no rolling)
const isAgenda = computed(() => viewMode.value === "week");
// Month is the only layout that uses the ribbon band; agenda/day keep chips.
const isMonthView = computed(() => viewMode.value === "month");

// First day cell of the rendered window (month + week views).
const windowStart = computed(() => {
  if (viewMode.value === "week") {
    if (rolling.value) {
      const d = new Date(currentDate.value);
      d.setHours(0, 0, 0, 0);
      return d;
    }
    return getWeekStart(currentDate.value);
  }
  const anchor = rolling.value
    ? currentDate.value
    : new Date(currentDate.value.getFullYear(), currentDate.value.getMonth(), 1);
  return getWeekStart(anchor);
});

// Weeks needed to render the anchor month in full — leading days from the
// previous month plus trailing days to complete the last week (4–6 weeks
// depending on the month). Non-rolling month always shows all of these, so no
// day is ever hidden by the count.
const monthGridWeeks = computed(() => {
  const y = currentDate.value.getFullYear();
  const m = currentDate.value.getMonth();
  const start = getWeekStart(new Date(y, m, 1));
  const lastOfMonth = new Date(y, m + 1, 0);
  const span = Math.round((lastOfMonth - start) / 86400000) + 1;
  return Math.ceil(span / 7);
});

// Number of day cells in the window (day view is handled separately).
//   week          → `days` cells
//   rolling month → `weeks` cells (a pure N-week window from today's week)
//   non-rolling month → the full month grid + `extraWeeks` look-ahead weeks
const windowLength = computed(() => {
  if (viewMode.value === "week") return rollingDays.value;
  if (viewMode.value === "month" && !rolling.value) {
    return (monthGridWeeks.value + extraWeeks.value) * 7;
  }
  return rollingWeeks.value * 7;
});

// The agenda strip lays out `days` columns in one row, or rows of seven where a
// column would hold no word; the count is dynamic, so feed it to the
// (!important) grid rule via a custom property.
const rollingColumnStyle = computed(() =>
  isAgenda.value ? { "--rolling-cols": `repeat(${weekStrip.value.columns}, minmax(0, 1fr))` } : null
);

// The one view list: the header selector and the keyboard/cycle path share it.
const VIEW_OPTIONS = [
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
  { value: "day", label: "Day" },
];
const viewOptions = VIEW_OPTIONS;

const viewModeLabel = computed(() => {
  const labels = { month: "Month", week: "Week", day: "Day" };
  const base = labels[viewMode.value] || "Month";
  return rolling.value && viewMode.value !== "day" ? `${base} · Rolling` : base;
});

// The selector's accessible name carries the rolling modifier, which the
// segment labels themselves do not show.
const viewSwitchLabel = computed(() => `Calendar view, currently ${viewModeLabel.value}`);

const calendarStore = useCalendarStore();
const progressStore = useProgressStore();

// Calendar fetches light this region's frame (the app frame in fullscreen, which
// belongs to no region). The light replaces the old loading overlay (CLV-115).
const trackLoad = (kind, work) =>
  progressStore.track(`calendar:${kind}:${props.regionId || "fullscreen"}`, work, {
    regionId: props.regionId || null,
  });
const fetchSources = () => trackLoad("sources", () => calendarStore.fetchSources());
const modeStore = useModeStore();
const route = useRoute();

// Pick this region's base view and persist it to the region. Rolling stays out
// of it — that is a separate windowing toggle.
const setViewMode = mode => {
  if (mode === viewMode.value || !VIEW_OPTIONS.some(option => option.value === mode)) return;
  configStore.updateRegionView(props.regionId, { mode }).catch(err => {
    console.error("Failed to update calendar view mode:", err);
  });
};

// True when the visible window already contains today — used to hide the
// "Today" jump button when it would be a no-op.
const isCurrentPeriod = computed(() => {
  const t = new Date(today.value);
  t.setHours(0, 0, 0, 0);
  const cd = currentDate.value;
  if (viewMode.value === "day") {
    return (
      cd.getFullYear() === t.getFullYear() &&
      cd.getMonth() === t.getMonth() &&
      cd.getDate() === t.getDate()
    );
  }
  // Month and week are both day-windows: today is "current" when it falls in
  // the rendered [windowStart, windowStart + windowLength) span.
  const start = new Date(windowStart.value);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(start.getDate() + windowLength.value - 1);
  return t >= start && t <= end;
});

const goToToday = () => {
  calendarStore.setCurrentDate(new Date());
  focusedDayIndex.value = null;
  focusedEventIndex.value = null;
  focusedMonthKey.value = null;
};

const handleCloseFullscreen = () => {
  modeStore.exitFullscreen();
};

const enterFullscreen = () => {
  // Carry the region's sources and view so the maximized calendar matches.
  modeStore.enterFullscreen(modeStore.MODES.CALENDAR, {
    sourceIds: props.sourceIds,
    view: props.view,
  });
};

// Reactive today date that updates periodically to refresh the calendar
const today = ref(new Date());
let todayRefreshInterval = null;
let calendarAutoRefreshInterval = null;
let lastLoadedAt = 0;

const calendarRefreshIntervalMinutes = computed(() =>
  Math.max(1, configStore.calendarRefreshInterval || 15)
);

const startCalendarAutoRefresh = () => {
  if (calendarAutoRefreshInterval) clearInterval(calendarAutoRefreshInterval);
  const ms = calendarRefreshIntervalMinutes.value * 60 * 1000;
  calendarAutoRefreshInterval = setInterval(() => loadEvents(true), ms);
};

// Refresh "today" and, on date rollover, advance currentDate if the user is
// viewing the month that just ended. setInterval can fire late after the
// browser/device has been asleep, so this is also called on visibilitychange.
const refreshToday = () => {
  const previousToday = today.value;
  const newToday = new Date();
  const dayChanged =
    previousToday.getFullYear() !== newToday.getFullYear() ||
    previousToday.getMonth() !== newToday.getMonth() ||
    previousToday.getDate() !== newToday.getDate();
  if (!dayChanged) return;
  today.value = newToday;
  const cd = currentDate.value;
  const wasTrackingToday =
    cd.getFullYear() === previousToday.getFullYear() && cd.getMonth() === previousToday.getMonth();
  if (wasTrackingToday) {
    calendarStore.setCurrentDate(newToday);
  }
};

const handleVisibilityChange = () => {
  if (document.visibilityState === "visible") {
    refreshToday();
  }
};

// Load calendar sources on mount
onMounted(async () => {
  if (typeof ResizeObserver !== "undefined") {
    measureHeaderAtMount();
    headerObserver = new ResizeObserver(entries => {
      // contentRect is the cached measurement: no clientWidth read (which
      // forces layout) per render or input event. Always defer the delivery:
      // the newest measurement must win even when it returns to the width
      // already committed (CLV-524).
      const width = entries[0]?.contentRect?.width;
      if (width > 0) applyHeaderWidth(width);
    });
    if (headerEl.value) headerObserver.observe(headerEl.value);
  }

  await fetchSources();
  sourcesChecked.value = true;

  // Update today's date every minute to refresh the calendar
  // This ensures the "today" highlight updates automatically
  todayRefreshInterval = setInterval(refreshToday, 60000);

  document.addEventListener("visibilitychange", handleVisibilityChange);

  startCalendarAutoRefresh();
});

onUnmounted(() => {
  if (todayRefreshInterval) {
    clearInterval(todayRefreshInterval);
  }
  if (calendarAutoRefreshInterval) {
    clearInterval(calendarAutoRefreshInterval);
  }
  densityObserver?.disconnect();
  cancelAnimationFrame(fitFrame);
  fitRun += 1;
  densityObserver = null;
  headerObserver?.disconnect();
  headerObserver = null;
  if (headerWidthFrame !== null) {
    cancelAnimationFrame(headerWidthFrame);
    headerWidthFrame = null;
  }
  document.removeEventListener("visibilitychange", handleVisibilityChange);
});

watch(calendarRefreshIntervalMinutes, () => {
  startCalendarAutoRefresh();
});

const currentDate = computed(() => calendarStore.currentDate);
const events = computed(() => calendarStore.getEventsForSource(props.sourceIds));
const loading = computed(() => calendarStore.loading);
// Only claim "no calendars" once the sources request has answered, so the
// overlay never flashes over a grid that is about to fill.
const sourcesChecked = ref(false);
const noSources = computed(
  () => sourcesChecked.value && !loading.value && calendarStore.sources.length === 0
);
// Only a real "nothing configured" is setup-empty (CLV-20): an offline or
// stale cache is its own state and must not trigger the setup prompt.
const setupEmpty = computed(() => noSources.value && !calendarStore.error && !calendarStore.stale);
const selectedEvent = computed(() => calendarStore.selectedEvent);

const calendarView = ref(null);
// The header decides between segments and a pill from its OWN width, not the
// viewport: a dashboard region can be narrow on a wide desktop screen. The
// width is measured at mount; a header with no width yet holds the view
// selector until the observer reports one, so a wide viewport guess never
// paints the wrong control over a narrow region (CLV-524). With no
// ResizeObserver there is nothing to wait for, so the viewport is the fallback.
const headerEl = ref(null);
const headerMeasured = ref(typeof ResizeObserver === "undefined");
const headerWidth = ref(typeof window !== "undefined" ? window.innerWidth : 0);
let headerObserver = null;
let headerWidthFrame = null;
const isNarrowHeader = computed(() => isPhoneWidth(headerWidth.value));
// What the fullscreen header keeps free for the close button, and the strip under
// it does not: its 4rem of padding less the usual 0.5rem.
const FULLSCREEN_HEADER_REM = 3.5;
// The header's content is otherwise as wide as the week strip (both 0.5rem in; a
// phone's strip a few pixels wider), so the strip needs no measuring of its own.
const weekStrip = computed(() => {
  const rem = isAgenda.value ? rootFontSize() : 16;
  const closeRoom = props.isFullscreen ? FULLSCREEN_HEADER_REM * rem : 0;
  return weekStripLayout({ width: headerWidth.value + closeRoom, days: rollingDays.value, rem });
});
const isWrappedWeek = computed(() => isAgenda.value && weekStrip.value.columns < rollingDays.value);
// One synchronous read at mount, before the first paint: waiting for the
// observer's frame painted a header without its selector, which then jumped
// (calvin-4cwc). Content width, to match the observer's contentRect. Nothing is
// observed yet, so the re-render cannot raise the observer's loop error.
const measureHeaderAtMount = () => {
  const header = headerEl.value;
  if (!header) return;
  const style = window.getComputedStyle(header);
  const width =
    header.getBoundingClientRect().width -
    (parseFloat(style.paddingLeft) || 0) -
    (parseFloat(style.paddingRight) || 0);
  if (width > 0) {
    headerWidth.value = width;
    headerMeasured.value = true;
  }
};
// Apply a measured width on the next animation frame, never inside the
// ResizeObserver callback. A narrow width swaps the header's view selector,
// which changes the header's own height; resizing an observed element inside
// its callback is what makes the browser report "ResizeObserver loop completed
// with undelivered notifications" (CLV-524).
const applyHeaderWidth = width => {
  if (typeof requestAnimationFrame !== "function") {
    headerWidth.value = width;
    headerMeasured.value = true;
    return;
  }
  if (headerWidthFrame !== null) cancelAnimationFrame(headerWidthFrame);
  headerWidthFrame = requestAnimationFrame(() => {
    headerWidthFrame = null;
    headerWidth.value = width;
    headerMeasured.value = true;
  });
};
const focusedDayIndex = ref(null);
const focusedEventIndex = ref(null);
const eventRefs = ref({});

// Week day names
const weekDayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// Computed week days based on week start day
const weekDays = computed(() => {
  const startDay = weekStartDay.value;
  const days = [];
  for (let i = 0; i < 7; i++) {
    days.push(weekDayNames[(startDay + i) % 7]);
  }
  return days;
});

// Column headers for the grid. Fixed weekday names for month; a single weekday
// for day view; per-day date labels ("Wed 2") for the week agenda strip, since
// a variable day count breaks fixed weekday columns, or the weekday alone where
// its columns are too narrow for both.
const weekdayHeaders = computed(() => {
  if (viewMode.value === "day") {
    return [{ key: "day", label: getCurrentWeekdayName() }];
  }
  if (isAgenda.value) {
    const { columns, dense } = weekStrip.value;
    // Over rows of seven a header stands for a weekday, not a date.
    const weekdayOnly = dense || isWrappedWeek.value;
    return calendarDays.value.slice(0, columns).map(d => ({
      key: d.date.toISOString(),
      label: weekdayOnly
        ? weekDayNames[d.date.getDay()]
        : `${weekDayNames[d.date.getDay()]} ${d.date.getDate()}`,
    }));
  }
  return weekDays.value.map(name => ({ key: name, label: name }));
});

// Format an inclusive start–end date range: "Jan 1 - 7, 2024" when the range
// stays inside one month, otherwise "Dec 31 - Jan 6, 2025".
const formatDateRange = (startDate, endDate) => {
  if (
    startDate.getMonth() === endDate.getMonth() &&
    startDate.getFullYear() === endDate.getFullYear()
  ) {
    // Ask for the day and year separately: an Intl pattern with day+year but no
    // month renders as "2026 (day: 7)" under some ICU builds, which read like
    // debug text in the header.
    const start = startDate.toLocaleDateString("en-US", { month: "long", day: "numeric" });
    const endDay = endDate.toLocaleDateString("en-US", { day: "numeric" });
    const endYear = endDate.toLocaleDateString("en-US", { year: "numeric" });
    return `${start} - ${endDay}, ${endYear}`;
  }
  const start = startDate.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const end = endDate.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return `${start} - ${end}`;
};

const currentMonthYear = computed(() => {
  if (viewMode.value === "day") {
    // Show full date for day view
    return currentDate.value.toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  }
  // Non-rolling month is anchored to one calendar month, so name it plainly
  // ("July 2026"); the leading/trailing padding days are dimmed rather than
  // spelled out in the header.
  if (viewMode.value === "month" && !rolling.value) {
    return currentDate.value.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }
  // Rolling month and week are count-driven windows with no single "month";
  // label them with the inclusive range they actually span.
  const startDate = new Date(windowStart.value);
  const endDate = new Date(startDate);
  endDate.setDate(startDate.getDate() + windowLength.value - 1);
  return formatDateRange(startDate, endDate);
});

// A date's local calendar date (year, month, day), as a local midnight or as
// components for direct comparison. The grid is in local time, so these read
// local getters only; an all-day event's own dates are read by
// utils/eventDays.js, never through these.
const getCalendarDate = date => {
  const d = new Date(date);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};

const getDateComponents = date => {
  const d = new Date(date);
  return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
};

// Helper function to compare two date components
const compareDateComponents = (date1, date2) => {
  if (date1.year !== date2.year) return date1.year - date2.year;
  if (date1.month !== date2.month) return date1.month - date2.month;
  return date1.day - date2.day;
};

// Helper function to get events for a specific date
const getEventsForDate = date => {
  if (!events.value || events.value.length === 0) return [];

  // Calendar grid date is in local time
  const dateOnly = getCalendarDate(date);
  const dateEnd = new Date(dateOnly);
  dateEnd.setHours(23, 59, 59, 999);

  // Get grid date components (local time)
  const gridDateComponents = getDateComponents(date);

  return events.value
    .filter(event => {
      // An all-day event covers whole calendar dates (utils/eventDays.js); a
      // timed event covers this day when its time range overlaps it.
      if (event.all_day) return eventCoversDay(event, date);
      const eventStart = new Date(event.start);
      const eventEnd = new Date(event.end);
      return eventStart <= dateEnd && eventEnd >= dateOnly;
    })
    .map(event => {
      // Add metadata about event position for styling
      const { first, last } = eventDayRange(event);
      const eventStartComponents = getDateComponents(first);
      const eventEndComponents = getDateComponents(last);

      // Check if event spans multiple calendar days
      const isMultiDay = compareDateComponents(eventStartComponents, eventEndComponents) !== 0;

      // Check if current date is the start or end day
      const isStart = compareDateComponents(eventStartComponents, gridDateComponents) === 0;
      const isEnd = compareDateComponents(eventEndComponents, gridDateComponents) === 0;

      return {
        ...event,
        _isStart: isStart,
        _isEnd: isEnd,
        _isMultiDay: isMultiDay,
        _isMiddle: isMultiDay && !isStart && !isEnd,
      };
    })
    .sort((a, b) => {
      // First, sort multi-day events before single-day events
      // Multi-day events get priority (return -1 means a comes before b)
      if (a._isMultiDay && !b._isMultiDay) return -1;
      if (!a._isMultiDay && b._isMultiDay) return 1;

      // If both are the same type, sort by start date/time (earlier first)
      const aStart = new Date(a.start).getTime();
      const bStart = new Date(b.start).getTime();
      return aStart - bStart;
    });
};

// Local calendar-day identity (YYYY-MM-DD). Dates in the grid are local
// midnights, so this is stable regardless of the timezone offset that
// `toISOString()` would apply.
const localDateKey = date =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;

// Agenda/day chips key on date + event id, so inserting or reordering one
// event does not remount every later chip in the day. The occurrence counter
// only disambiguates duplicate ids on the same day.
const occurrenceBefore = (items, index, id) => {
  let occurrence = 0;
  for (let i = 0; i < index; i++) {
    if (items[i]?.id === id) occurrence++;
  }
  return occurrence;
};

const eventChipKey = (day, event, eventIndex) =>
  `e-${localDateKey(day.date)}-${event.id}-${occurrenceBefore(day.events, eventIndex, event.id)}`;

// Event helper functions moved to useEventHelpers composable

// Helper function to get week number for a date (ISO 8601 week numbering)
const getWeekNumber = date => {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
};

// Helper function to adjust day of week based on week start day
const adjustDayOfWeek = dayOfWeek => {
  // dayOfWeek: 0=Sunday, 1=Monday, ..., 6=Saturday
  // weekStartDay: 0=Sunday, 1=Monday, ..., 6=Saturday
  // Return adjusted day where 0 = week start day
  return (dayOfWeek - weekStartDay.value + 7) % 7;
};

// Helper function to get date at start of week for a given date
const getWeekStart = date => {
  const d = new Date(date);
  const dayOfWeek = d.getDay();
  const adjustedDay = adjustDayOfWeek(dayOfWeek);
  d.setDate(d.getDate() - adjustedDay);
  d.setHours(0, 0, 0, 0);
  return d;
};

// Helper function to get current weekday name for day view
const getCurrentWeekdayName = () => {
  const dayOfWeek = currentDate.value.getDay();
  return weekDayNames[dayOfWeek];
};

const calendarDays = computed(() => {
  const todayDate = new Date(today.value);
  todayDate.setHours(0, 0, 0, 0);

  if (viewMode.value === "day") {
    const dayDate = new Date(currentDate.value);
    dayDate.setHours(0, 0, 0, 0);
    return [
      {
        date: dayDate,
        otherMonth: false,
        isToday: dayDate.getTime() === todayDate.getTime(),
        events: getEventsForDate(dayDate),
      },
    ];
  }

  // Month and week are both windows of consecutive days beginning at
  // windowStart (rolling only shifts the anchor). For a non-rolling month the
  // window is anchored to one calendar month, so the leading/trailing padding
  // days are flagged `otherMonth` and dimmed. Rolling month and week are pure
  // windows — the window IS the view, so nothing is greyed.
  const dimOutOfMonth = viewMode.value === "month" && !rolling.value;
  const anchorMonth = currentDate.value.getMonth();
  const anchorYear = currentDate.value.getFullYear();

  const windowDays = [];
  const windowFirst = new Date(windowStart.value);
  windowFirst.setHours(0, 0, 0, 0);
  for (let i = 0; i < windowLength.value; i++) {
    const date = new Date(windowFirst);
    date.setDate(windowFirst.getDate() + i);
    const dateOnly = new Date(date);
    dateOnly.setHours(0, 0, 0, 0);
    const otherMonth =
      dimOutOfMonth && (date.getMonth() !== anchorMonth || date.getFullYear() !== anchorYear);
    windowDays.push({
      date,
      otherMonth,
      isToday: dateOnly.getTime() === todayDate.getTime(),
      events: getEventsForDate(date),
    });
  }
  return windowDays;
});

// Public holidays (calvin-xlyk): asked for the dates on screen, and again when
// they, the household's choice or the day change. Matched on local date keys.
const holidaysStore = useHolidaysStore();
const holidayDays = ref({});
const holidayRequest = computed(() => {
  const country = configStore.holidaysCountry;
  if (!country) return null;
  const days = calendarDays.value;
  return {
    country,
    region: configStore.holidaysRegion,
    start: localDateKey(days[0].date),
    end: localDateKey(days[days.length - 1].date),
  };
});
let holidaySequence = 0;
let holidayChoice = "";
watch(
  () => JSON.stringify([holidayRequest.value, localDateKey(today.value)]),
  async () => {
    const request = holidayRequest.value;
    const sequence = ++holidaySequence;
    // Another country's days must not linger while the new answer loads.
    const choice = request ? `${request.country}/${request.region}` : "";
    if (choice !== holidayChoice) holidayDays.value = {};
    holidayChoice = choice;
    if (!request) return;
    const found = await holidaysStore.fetchRange(request);
    if (sequence === holidaySequence) holidayDays.value = found;
  },
  { immediate: true }
);
// Days outside the month are dimmed: no highlight and no name there.
const holidayName = day =>
  day.otherMonth ? "" : (holidayDays.value[localDateKey(day.date)]?.join(" · ") ?? "");

// Helper function to check if a day is the start of a week
const isWeekStart = dayIndex => {
  // First day of calendar is always a week start
  if (dayIndex === 0) return true;
  // Every 7th day is a week start (based on week start day setting)
  return dayIndex % 7 === 0;
};

// Helper function to get week number for a specific day
const getWeekNumberForDay = dayIndex => {
  if (!showWeekNumbers.value || dayIndex >= calendarDays.value.length) {
    return null;
  }

  const day = calendarDays.value[dayIndex];
  if (!day) return null;

  // Get the first day of the week that contains this date
  const weekStart = getWeekStart(day.date);
  const weekNum = getWeekNumber(weekStart);
  return weekNum;
};

// --- Month ribbon-band layout -------------------------------------------------
// A lane's height, the band's top padding and the gap between lanes (and the
// band's bottom padding): the `.mv-strip` geometry, read by the lane cap.
const RIBBON_LANE_REM = 0.95;
const RIBBON_STRIP_PAD_REM = 0.2;
const RIBBON_LANE_GAP_PX = 2;
// A tight week's top padding, today's edge included (`.week-days.is-tight`).
const DAY_TIGHT_TOP_PX = 1;
const rootFontSize = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
// Turn the flat day window into week rows: spanning events become lane-assigned
// ribbons, timed events stay a per-day list. Decorate each week/segment with the
// week number, current-week flag, a representative date, and a stable focus key.
//
// Weeks are identified by their first day, never by position: the same week is
// the same row in a rolling window, a non-rolling month and its extra weeks.
// When the window shifts, a shared week keeps its object (and therefore its
// focus keys) so Vue patches it instead of tearing down every cell and chip.

// Event fields that change what a chip/ribbon renders; the per-week cache uses
// them to decide whether a week can be reused verbatim across a window shift.
const monthEventSignature = event =>
  [
    event.id,
    event.start,
    event.end,
    event.all_day ? 1 : 0,
    event.color ?? "",
    event.source ?? "",
    event.title ?? "",
    event._isStart ? 1 : 0,
    event._isEnd ? 1 : 0,
    event._isMultiDay ? 1 : 0,
  ].join("\u0001");

const monthWeekSignature = (wk, days) =>
  `${wk.laneCount}\u0002${wk.days.map(day => `${day.timed.length}/${day.hiddenCount}`)}\u0002${days
    .map(day =>
      [
        localDateKey(day.date),
        day.otherMonth ? 1 : 0,
        day.isToday ? 1 : 0,
        (day.events || []).map(monthEventSignature).join("\u0003"),
      ].join("\u0001")
    )
    .join("\u0002")}`;

const buildMonthWeek = (wk, days) => {
  const key = `w-${localDateKey(days[0].date)}`;
  return {
    key,
    laneCount: wk.laneCount,
    weekNumber: getWeekNumber(getWeekStart(days[0].date)),
    isCurrent: days.some(d => d.isToday),
    ribbons: wk.ribbons.map(seg => ({
      ...seg,
      date: days[seg.startCol].date,
      focusKey: `m-r-${key}-${seg.event.id}`,
    })),
    days: wk.days.map((day, col) => ({
      ...day,
      col,
      timed: day.timed.map((ev, ti) => ({
        ev,
        focusKey: `m-t-${localDateKey(day.date)}-${ev.id}-${occurrenceBefore(day.timed, ti, ev.id)}`,
      })),
    })),
  };
};

// The month with nothing cut, which says what each week has to draw.
const uncutWeeks = computed(() => (isMonthView.value ? buildMonthWeeks(calendarDays.value) : []));

// How many ribbon lanes a week may draw, and each week's height when the weeks
// cannot all hold an event row (planMonthRows, calvin-0wme).
const monthPlan = computed(() => {
  const plan = monthFit.value?.plan;
  const weeks = uncutWeeks.value;
  if (plan?.weeks.length !== weeks.length) return { maxLanes: Infinity, basis: null };
  const rem = rootFontSize();
  return planMonthRows({
    height: plan.height,
    weeks: weeks.map((wk, i) => ({
      lanes: wk.laneCount,
      days: wk.days.map((day, col) => ({
        timed: day.timedCount,
        lanes: Math.max(
          0,
          ...wk.ribbons
            .filter(seg => seg.startCol <= col && col < seg.startCol + seg.span)
            .map(seg => seg.lane + 1)
        ),
      })),
      current: wk.days.some(day => day.isToday),
      ...plan.weeks[i],
    })),
    lane: RIBBON_LANE_REM * rem,
    gap: RIBBON_LANE_GAP_PX,
    pad: RIBBON_STRIP_PAD_REM * rem + RIBBON_LANE_GAP_PX,
    listGap: plan.listGap,
    row: plan.row || DEFAULT_EVENT_ROW_HEIGHT,
    // Until a title has been measured its line is unknown: keep whole rows.
    line: plan.minRow || plan.row || DEFAULT_EVENT_ROW_HEIGHT,
    countLine: plan.countLine,
  });
});

// In a tight week of narrow cells a row stands in the place of the "+N more" it
// replaces, right under the number: the day has no gap over its list then.
const countsUnder = computed(() => !!monthPlan.value.basis && monthFit.value.plan.countLine > 0);

const weekRowStyle = weekIndex => {
  const basis = monthPlan.value.basis?.[weekIndex];
  return basis ? { flexBasis: `${basis}px` } : undefined;
};

const dayRowCap = ({ index, timed, hiddenRibbons }) => {
  const fit = monthFit.value;
  if (fit && !fit.lists) return Infinity;
  const list = fit?.lists[index];
  const { rowGap: gap = 0, row = 0, minRow = 0, countLine = 0, listGap = 0 } = fit?.plan ?? {};
  return visibleTimedRows({
    height: list?.height > 0 ? list.height + gap : 0,
    countLine: countLine + (countsUnder.value ? listGap : 0),
    timed,
    hiddenRibbons,
    row: (row || DEFAULT_EVENT_ROW_HEIGHT) + gap,
    minRow: minRow ? minRow + gap : 0,
    fixed: eventDensity.value === "auto" ? null : eventDensity.value,
  });
};

let monthWeekCache = new Map();

const monthWeeks = computed(() => {
  const days = calendarDays.value;
  const weeks = buildMonthWeeks(days, {
    maxTimed: dayRowCap,
    maxLanes: monthPlan.value.maxLanes,
  });
  const nextCache = new Map();
  const result = weeks.map((wk, weekIndex) => {
    const weekDays = days.slice(weekIndex * 7, weekIndex * 7 + 7);
    const cacheKey = localDateKey(wk.days[0].date);
    const signature = monthWeekSignature(wk, weekDays);
    const cached = monthWeekCache.get(cacheKey);
    const week =
      cached && cached.signature === signature ? cached.week : buildMonthWeek(wk, weekDays);
    nextCache.set(cacheKey, { signature, week });
    return week;
  });
  monthWeekCache = nextCache;
  return result;
});

// The line a "+N more" takes under the day number; 0 when it stands beside it.
const countLineOf = header => {
  const more = header.querySelector(".month-more-count");
  const number = header.querySelector(".day-number");
  const wrapped = more && number && more.offsetTop >= number.offsetTop + number.offsetHeight / 2;
  return wrapped ? layoutHeight(more) : 0;
};

// What a day cell spends besides its list, and apart from that the line a "+N
// more" has of its own in a narrow cell: it is there only while the day hides
// something, so it is the plan's to give, never a cost of the week.
const measureDayCell = (list, listGap, rem) => {
  const cell = list.parentElement;
  const header = cell?.querySelector(".day-header");
  if (!header) return null;
  const style = getComputedStyle(cell);
  // The cell's own paddings, not the ones in use: a tight week gives them up,
  // and the plan must read the same before and after.
  const pad = side => (parseFloat(style.getPropertyValue(`--day-pad-${side}`)) || 0) * rem;
  const edge = parseFloat(style.borderBottomWidth) || 0;
  const countLine = countLineOf(header);
  const box = header.getBoundingClientRect();
  // The last 1px is the week's rule, under the cell.
  const line = box.height - countLine + 1;
  // A holiday's name under the number reaches a little below the header, into
  // the gap; a tight week that holds nothing has only the cell's edge there.
  const name = header.querySelector(".holiday-name")?.getBoundingClientRect();
  const hang = name?.height > 0 ? Math.max(0, name.bottom - box.bottom) : 0;
  return {
    head: DAY_TIGHT_TOP_PX + line + edge,
    hang,
    chrome: pad("top") + line + listGap + Math.max(edge, pad("bottom")),
    countLine,
  };
};

const monthLists = () => [
  ...(calendarView.value?.querySelectorAll?.(".calendar-weeks .calendar-day .mv-timed") ?? []),
];
// The laid-out height, which a transform on a parent does not scale.
const layoutHeight = el => parseFloat(getComputedStyle(el).height) || 0;

// Measure the month as it is on the page now. `.mv-timed` fills what the day
// header leaves (flex: 1 1 0), so its height is the room for rows, not the rows'
// own height, and each day's rows follow its own list: a holiday's name or a
// "+N more" under the number costs that day only.
const readMonth = () => {
  const box = calendarView.value?.querySelector?.(".calendar-weeks");
  const lists = monthLists();
  const height = box ? layoutHeight(box) : 0;
  if (!lists.length || !(height > 0)) return null;
  const rem = rootFontSize();
  // A day in a tight week may have given its gap up: take one that has it.
  const listGap = Math.max(
    ...lists.map(list => parseFloat(getComputedStyle(list.parentElement).rowGap) || 0)
  );
  const cells = lists.map(list => measureDayCell(list, listGap, rem));
  const title = box.querySelector(".timed-title");
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) {
    const week = cells.slice(i, i + 7).filter(Boolean);
    weeks.push({
      head: Math.max(0, ...week.map(cell => cell.head)),
      chrome: Math.max(0, ...week.map(cell => cell.chrome)),
      hang: Math.max(0, ...week.map(cell => cell.hang)),
    });
  }
  return {
    plan: {
      height,
      width: parseFloat(getComputedStyle(box).width) || 0,
      listGap,
      rowGap: parseFloat(getComputedStyle(lists[0]).rowGap) || 0,
      // The least a timed row is drawn at: one line of its title.
      minRow: title ? parseFloat(getComputedStyle(title).fontSize) * MIN_ROW_EMS || 0 : 0,
      // A chip in a short list gives up its min-height and shrinks to the list
      // (CalendarTimedEvent): only a whole one says how tall a row is.
      row: Math.max(
        0,
        ...[...box.querySelectorAll(".timed-event")]
          .filter(chip => getComputedStyle(chip).minHeight !== "0px")
          .map(chip => chip.offsetHeight || chip.getBoundingClientRect().height)
      ),
      countLine: Math.max(0, ...cells.map(cell => cell?.countLine ?? 0)),
      weeks,
    },
    // Each list as it is with no count's line above it. 0 means "not measured"
    // to the row count; a list squeezed to nothing is.
    lists: lists.map((list, i) => {
      const { countLine = 0 } = cells[i] ?? {};
      const count = countLine && countLine + (countsUnder.value ? listGap : 0);
      return { height: layoutHeight(list) + count || 0.01 };
    }),
  };
};

// What the month has to draw, as far as its fit goes.
const monthShape = () => [
  eventDensity.value,
  uncutWeeks.value.map(wk => [
    localDateKey(wk.days[0].date),
    wk.ribbons.map(seg => [seg.lane, seg.startCol, seg.span]),
    wk.days.map(day => [day.timed.length, day.isToday]),
  ]),
];

// Fit the month if its events or its sizes are not the ones it was fitted to.
// The whole fit runs in microtasks, so the browser paints only its result, and
// a resize the fit itself causes finds nothing left to do.
const fitMonth = async () => {
  const run = ++fitRun;
  const current = () => run === fitRun && isMonthView.value;
  await nextTick();
  if (!current()) return;
  const shape = monthShape();
  const before = readMonth();
  if (!before || JSON.stringify([shape, before]) === fittedTo) return;
  fittedTo = "";
  // A "+N more" is not there while nothing is cut: give it its focus back.
  const focusedCount = calendarView.value?.contains(document.activeElement)
    ? document.activeElement.dataset?.dayMore
    : undefined;
  const seen = await settleMonthRows({
    show: async fit => {
      monthFit.value = fit;
      await nextTick();
      return current();
    },
    read: readMonth,
  });
  if (seen && current()) fittedTo = JSON.stringify([shape, seen]);
  if (focusedCount && document.activeElement === document.body) {
    calendarView.value
      ?.querySelector(`[data-day-more="${focusedCount}"]`)
      ?.focus({ preventScroll: true });
  }
};

// Look at the month again whenever a day's list or the whole changes size. The
// sizes are read then, not taken from the delivery, and a frame later: a fit
// resizes what is observed, and doing that inside the delivery is what raises
// the "ResizeObserver loop" error (calvin-r0fx).
const observeMonth = () => {
  if (typeof ResizeObserver === "undefined" || !calendarView.value || !isMonthView.value) return;
  densityObserver?.disconnect();
  densityObserver = new ResizeObserver(() => {
    cancelAnimationFrame(fitFrame);
    fitFrame = requestAnimationFrame(fitMonth);
  });
  for (const el of monthLists()) densityObserver.observe(el);
  const box = calendarView.value?.querySelector?.(".calendar-weeks");
  if (box) densityObserver.observe(box);
};

watch(
  [isMonthView, uncutWeeks, eventDensity, holidayDays],
  async () => {
    if (!isMonthView.value) {
      densityObserver?.disconnect();
      densityObserver = null;
      return;
    }
    await fitMonth();
    observeMonth();
  },
  { flush: "post", immediate: true }
);

// The week strip in rows of seven shares its height between the rows, each only
// as tall as what it holds, so a busy day can hide events: what it shows is
// measured once on the strip with every event and a count in each day, the most a
// day can need. What is cut always fits the height that look had (fitWeekRows), so
// there is nothing to measure again. Null, or made for other days: that uncut look.
const weekFit = shallowRef(null);
let weekFitRun = 0;
let weekObserver = null;
let weekFrame = 0;
const weekCut = dayIndex =>
  weekFit.value?.days === calendarDays.value ? weekFit.value.cuts[dayIndex] : null;
const eventsInDay = (day, dayIndex) =>
  isWrappedWeek.value ? day.events.slice(0, weekCut(dayIndex)?.shown) : day.events;
const hiddenInDay = (day, dayIndex) =>
  isWrappedWeek.value ? day.events.length - (weekCut(dayIndex)?.shown ?? 0) : 0;
const titleLines = dayIndex => (isWrappedWeek.value && weekCut(dayIndex)?.lines) || undefined;

const weekGrid = () => calendarView.value?.querySelector?.(".calendar-days");
const weekSize = () => {
  const { width, height } = getComputedStyle(weekGrid());
  return `${width} ${height}`;
};
const readWeekDay = cell => {
  const list = cell.querySelector(".day-events");
  const chips = [...list.querySelectorAll(".event-item")];
  const style = getComputedStyle(list);
  const chip = chips.length ? getComputedStyle(chips[0]) : {};
  const px = (from, ...keys) => keys.reduce((sum, key) => sum + (parseFloat(from[key]) || 0), 0);
  return {
    cell: layoutHeight(cell),
    heights: chips.map(layoutHeight),
    room: layoutHeight(list) - px(style, "paddingBottom"),
    countLine: countLineOf(cell.querySelector(".day-header")),
    gap: px(style, "rowGap"),
    line: px(chip, "lineHeight"),
    chrome: px(chip, "paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"),
  };
};
// In microtasks, like the month's: done before the paint, or one frame after a resize.
const fitWeek = async () => {
  const run = ++weekFitRun;
  weekFit.value = null;
  if (!isWrappedWeek.value) return;
  await nextTick();
  const grid = weekGrid();
  if (run !== weekFitRun || !isWrappedWeek.value || !grid) return;
  weekFit.value = {
    days: calendarDays.value,
    size: weekSize(),
    cuts: fitWeekRows({
      days: [...grid.querySelectorAll(".calendar-day")].map(readWeekDay),
      columns: weekStrip.value.columns,
      first: calendarDays.value.findIndex(day => day.isToday) < weekStrip.value.columns ? 0 : 1,
    }),
  };
};

watch(
  [calendarDays, weekStrip, isWrappedWeek, holidayDays, showWeekNumbers],
  async () => {
    await fitWeek();
    weekObserver?.disconnect();
    weekObserver = null;
    if (!isWrappedWeek.value || !weekGrid() || typeof ResizeObserver === "undefined") return;
    // The grid's own size, which nothing the fit does can change.
    weekObserver = new ResizeObserver(() => {
      cancelAnimationFrame(weekFrame);
      weekFrame = requestAnimationFrame(() => {
        // Off the page it has no size, and nothing to fit.
        const grid = weekGrid();
        if (grid && layoutHeight(grid) > 0 && weekFit.value?.size !== weekSize()) fitWeek();
      });
    });
    weekObserver.observe(weekGrid());
  },
  { flush: "post", immediate: true }
);
onUnmounted(() => {
  weekFitRun += 1;
  weekObserver?.disconnect();
  weekObserver = null;
  cancelAnimationFrame(weekFrame);
});

// The strip is a 7-column grid (day columns line up via a left pad for the
// spine); ribbons place themselves by column span and ride one row per lane.
const stripStyle = wk => ({
  gridTemplateRows: `repeat(${wk.laneCount}, ${RIBBON_LANE_REM}rem)`,
});

// Focus model for month view. Ribbons and timed rows aren't per-(day,index)
// like the agenda chips, so they get their own flat, ordered focus list keyed
// by a stable string: ribbons first (top band), then each day's timed events.
const focusedMonthKey = ref(null);
const monthRefs = ref({});

const setMonthRef = (el, key) => {
  if (el) monthRefs.value[key] = el;
};
const isMonthFocused = key => focusedMonthKey.value === key;
const setMonthFocus = key => {
  focusedMonthKey.value = key;
};

const monthFocusables = computed(() => {
  const list = [];
  monthWeeks.value.forEach(wk => {
    [...wk.ribbons]
      .sort((a, b) => a.lane - b.lane || a.startCol - b.startCol)
      .forEach(seg => list.push({ key: seg.focusKey, event: seg.event, date: seg.date }));
    wk.days.forEach(day => {
      day.timed.forEach(item => list.push({ key: item.focusKey, event: item.ev, date: day.date }));
    });
  });
  return list;
});

const navigateMonth = direction => {
  const list = monthFocusables.value;
  if (!list.length) return;
  const current = list.findIndex(f => f.key === focusedMonthKey.value);
  let next;
  if (direction === "next") next = current < list.length - 1 ? current + 1 : 0;
  else if (direction === "prev") next = current > 0 ? current - 1 : list.length - 1;
  else if (direction === "first") next = 0;
  else next = list.length - 1;
  if (current === -1 && (direction === "next" || direction === "prev")) next = 0;
  const target = list[next];
  focusedMonthKey.value = target.key;
  nextTick(() => monthRefs.value[target.key]?.focus());
};

// Helper function to check if a date is a weekend day
const isWeekend = date => {
  const dayOfWeek = date.getDay();
  return weekendDays.value.includes(dayOfWeek);
};

// The drawn events in a flat list for keyboard navigation
const allEvents = computed(() => {
  const flatEvents = [];
  calendarDays.value.forEach((day, dayIndex) => {
    eventsInDay(day, dayIndex).forEach((event, eventIndex) => {
      flatEvents.push({
        event,
        dayIndex,
        eventIndex,
      });
    });
  });
  return flatEvents;
});

const setEventRef = (el, dayIndex, eventIndex) => {
  if (el) {
    const key = `${dayIndex}-${eventIndex}`;
    eventRefs.value[key] = el;
  }
};

const isFocused = (dayIndex, eventIndex) => {
  return focusedDayIndex.value === dayIndex && focusedEventIndex.value === eventIndex;
};

// Simple function that checks if an event is selected for a specific day
// This function is called in the template, so Vue will track reactive dependencies
const isEventSelected = (event, dayDate) => {
  // Access reactive values - Vue tracks these as dependencies when called in template
  const currentSelectedEvent = selectedEvent.value;
  const currentSelectedDate = calendarStore.selectedDate;

  // Early returns for clarity
  if (!currentSelectedEvent || !event || !currentSelectedDate) {
    return false;
  }

  // Compare IDs - must be exact match (convert to string for safety)
  const selectedId = currentSelectedEvent.id;
  const eventId = event.id;

  // Null/undefined check
  if (selectedId == null || eventId == null) {
    return false;
  }

  // String comparison for robustness
  if (String(selectedId) !== String(eventId)) {
    return false;
  }

  // Only highlight on the selected day (critical for multi-day events)
  // This ensures a multi-day event is only highlighted on the day that was clicked
  const selectedDateComponents = getDateComponents(currentSelectedDate);
  const dayDateComponents = getDateComponents(dayDate);
  return compareDateComponents(selectedDateComponents, dayDateComponents) === 0;
};

// The day cell clips its event list. The browser's focus scroll lands on a
// whole-pixel scroll offset, and the list's rounded scroll height can leave a
// pixel or two of the chip (and its inset focus ring) under the clip; the
// list's 2px bottom padding gives the last chip the slack to clear it
// (CLV-519). Correct the residual after the browser has focused the chip.
// Only for keyboard or remote focus: a tap or click also focuses the chip, and
// the list is `overflow: hidden`, so touch could not scroll it back.
const revealFocusedChip = (dayIndex, eventIndex) => {
  const item = eventRefs.value[`${dayIndex}-${eventIndex}`];
  const chip = item?.$el ?? item;
  const list = chip?.closest?.(".day-events");
  if (!chip || !list || !chip.matches(":focus-visible")) return;
  const chipRect = chip.getBoundingClientRect();
  const listRect = list.getBoundingClientRect();
  const pastBottom = chipRect.bottom - listRect.bottom;
  const pastTop = listRect.top - chipRect.top;
  if (pastBottom > 0) list.scrollTop += Math.ceil(pastBottom);
  else if (pastTop > 0) list.scrollTop -= Math.ceil(pastTop);
};

// A safeguard (CLV-519): correct again when a chip's transition ends. With
// effects full a chip still eases on focus, though not its border width or
// padding; nothing known there still moves its top or bottom enough to need it.
const revealAfterTransition = () => {
  if (focusedDayIndex.value === null || focusedEventIndex.value === null) return;
  revealFocusedChip(focusedDayIndex.value, focusedEventIndex.value);
};

const setFocusedEvent = (dayIndex, eventIndex) => {
  focusedDayIndex.value = dayIndex;
  focusedEventIndex.value = eventIndex;
  revealFocusedChip(dayIndex, eventIndex);
};

const agendaEventIdentity = (day, event) => {
  let occurrence = 0;
  for (const candidate of day.events) {
    if (candidate === event) break;
    if (candidate.id === event.id) occurrence++;
  }
  return `${localDateKey(day.date)}\u0000${event.id}\u0000${occurrence}`;
};

// Agenda/day focus is index-based. When the window shifts (or an event is
// inserted earlier in a day) those indices point at different chips, so remap
// them by the event's stable identity to keep keyboard/remote focus on it.
watch(calendarDays, (days, previousDays) => {
  if (focusedDayIndex.value === null || focusedEventIndex.value === null) return;
  const previousDay = previousDays?.[focusedDayIndex.value];
  const previousEvent = previousDay?.events?.[focusedEventIndex.value];
  if (!previousDay || !previousEvent) return;
  const identity = agendaEventIdentity(previousDay, previousEvent);
  for (let dayIndex = 0; dayIndex < days.length; dayIndex++) {
    const eventIndex = days[dayIndex].events.findIndex(
      event => agendaEventIdentity(days[dayIndex], event) === identity
    );
    if (eventIndex !== -1) {
      focusedDayIndex.value = dayIndex;
      focusedEventIndex.value = eventIndex;
      return;
    }
  }
  focusedDayIndex.value = null;
  focusedEventIndex.value = null;
});

const focusEvent = (dayIndex, eventIndex) => {
  const key = `${dayIndex}-${eventIndex}`;
  const element = eventRefs.value[key];
  if (element && typeof element.focus === "function") {
    element.focus();
  } else if (element && element.$el) {
    // Fallback for component refs
    element.$el.focus();
  }
};

const selectEvent = (event, dayDate) => {
  calendarStore.selectEvent(event, dayDate, props.sourceIds);
};

// The day a "+N more" opened (calvin-5f30). Picking an event from its list shows
// the event's panel; closing the panel returns to the list (`resumeDay`), on the
// row that was opened (`openedKey`).
const dayDate = ref(null);
const openedKey = ref("");
let resumeDay = null;
let focusTimer = null;
const dayEvents = computed(() => (dayDate.value ? getEventsForDate(dayDate.value) : []));
const openDay = date => {
  clearTimeout(focusTimer);
  openedKey.value = "";
  dayDate.value = new Date(date);
};
// The Dialog returns focus to whatever had it when the list opened, which is
// <body> for a list reopened from an event's panel (calvin-kt49). So the day's
// count is looked up here, as it is now: it may be a new button, or gone.
const focusDayCount = date => {
  const count = calendarView.value?.querySelector(`[data-day-more="${date.getTime()}"]`);
  (count || calendarView.value)?.focus();
};
const closeDay = () => {
  const date = dayDate.value;
  dayDate.value = null;
  resumeDay = null;
  if (!date) return;
  // A task later: after the Dialog's own restore. A list open again, or focus
  // gone to another control, is left alone. The view itself is not one: the
  // restore lands there when it was the list's opener.
  clearTimeout(focusTimer);
  focusTimer = setTimeout(() => {
    const active = document.activeElement;
    const unplaced = !active || active === document.body || active === calendarView.value;
    if (unplaced && !dayDate.value) focusDayCount(date);
  }, 0);
};
const openEventFromDay = event => {
  openedKey.value = `${event.id}-${event.start}`;
  resumeDay = dayDate.value;
  const date = dayDate.value;
  dayDate.value = null;
  selectEvent(event, date);
};

// The panel can also be closed from outside (the mapped calendar_collapse key
// clears the store), which must not leave a return to the list behind.
watch(
  () => calendarStore.selectedEvent,
  event => {
    if (!event) resumeDay = null;
  }
);
// The mapped month keys stand down while the list is open (useKeyboardActions).
watch(dayDate, date => {
  calendarStore.dayListOpen = !!date;
});
onUnmounted(() => {
  clearTimeout(focusTimer);
  if (dayDate.value) calendarStore.dayListOpen = false;
});

const closeEventDetail = () => {
  calendarStore.clearSelectedEvent();
  if (resumeDay) {
    // A tick later: the Escape that closed the panel is still travelling up to
    // the document, and the list's own Escape handler would close it again.
    const back = resumeDay;
    resumeDay = null;
    setTimeout(() => {
      dayDate.value = back;
    }, 0);
    return;
  }
  // Return focus to the calendar view
  if (calendarView.value) {
    calendarView.value.focus();
  }
};

const navigateEvents = direction => {
  if (allEvents.value.length === 0) return;

  let currentIndex = -1;
  if (focusedDayIndex.value !== null && focusedEventIndex.value !== null) {
    currentIndex = allEvents.value.findIndex(
      item => item.dayIndex === focusedDayIndex.value && item.eventIndex === focusedEventIndex.value
    );
  }

  let newIndex = currentIndex;
  if (direction === "next") {
    newIndex = currentIndex < allEvents.value.length - 1 ? currentIndex + 1 : 0;
  } else if (direction === "prev") {
    newIndex = currentIndex > 0 ? currentIndex - 1 : allEvents.value.length - 1;
  } else if (direction === "first") {
    newIndex = 0;
  } else if (direction === "last") {
    newIndex = allEvents.value.length - 1;
  }

  if (newIndex >= 0 && newIndex < allEvents.value.length) {
    const target = allEvents.value[newIndex];
    setFocusedEvent(target.dayIndex, target.eventIndex);
    nextTick(() => {
      focusEvent(target.dayIndex, target.eventIndex);
    });
  }
};

const handleKeydown = event => {
  // Don't handle if event detail panel is open (let it handle its own keys)
  if (selectedEvent.value) {
    if (event.key === "Escape") {
      closeEventDetail();
      event.preventDefault();
    }
    return;
  }

  // A day's list is a dialog: it handles its own keys (Escape, Tab), and the
  // month's arrows must not move focus behind it.
  if (dayDate.value) return;

  // In fullscreen, Escape returns to the dashboard
  if (event.key === "Escape" && props.isFullscreen) {
    handleCloseFullscreen();
    event.preventDefault();
    return;
  }

  // Enter and Space on a button that opts in (a day's "+N more") are the browser's
  // own click: preventing them here would swallow the activation.
  if (
    (event.key === "Enter" || event.key === " ") &&
    event.target?.closest?.("[data-native-activation]")
  ) {
    return;
  }

  // Month view drives a separate focus model (ribbons + timed rows); agenda and
  // day views keep the per-(day,index) chip navigation.
  const stepEvents = direction =>
    isMonthView.value ? navigateMonth(direction) : navigateEvents(direction);

  switch (event.key) {
    case "ArrowRight":
      stepEvents("next");
      event.preventDefault();
      break;
    case "ArrowLeft":
      stepEvents("prev");
      event.preventDefault();
      break;
    case "Home":
      stepEvents("first");
      event.preventDefault();
      break;
    case "End":
      stepEvents("last");
      event.preventDefault();
      break;
    case "Enter":
      if (isMonthView.value) {
        // Open the focused ribbon or timed event
        const focused = monthFocusables.value.find(f => f.key === focusedMonthKey.value);
        if (focused) selectEvent(focused.event, focused.date);
      } else if (focusedDayIndex.value !== null) {
        // Expand the focused event or the first event for the focused day
        const day = calendarDays.value[focusedDayIndex.value];
        if (day && day.events.length > 0) {
          if (focusedEventIndex.value !== null && focusedEventIndex.value < day.events.length) {
            selectEvent(day.events[focusedEventIndex.value], day.date);
          } else {
            selectEvent(day.events[0], day.date);
          }
        }
      }
      event.preventDefault();
      break;
    // ArrowUp/ArrowDown/PageUp/PageDown are handled by the generic keyboard binding system
    // via calendar_next/calendar_prev actions which are context-aware (day/week/month based on view mode)
  }
};

// Context-aware navigation: moves by appropriate unit based on view mode
// - Day view: moves by 1 day
// - Week view: moves by 1 week (7 days)
// - Month/Rolling view: moves by 1 month
const navigatePrevious = () => {
  let newDate = new Date(currentDate.value);
  if (viewMode.value === "day") {
    // Day view: move to previous day
    newDate.setDate(newDate.getDate() - 1);
  } else if (viewMode.value === "week") {
    // Week agenda strip: page back by the window's own length
    newDate.setDate(newDate.getDate() - rollingDays.value);
  } else if (rolling.value) {
    // Rolling month: roll the multi-week window back by one week
    const weekStart = getWeekStart(currentDate.value);
    weekStart.setDate(weekStart.getDate() - 7);
    newDate.setTime(weekStart.getTime());
  } else {
    // Month view: move to previous month (clamped so a month-end date such as
    // Mar 31 -> Feb 28/29 never rolls over into the wrong month)
    newDate = addMonths(newDate, -1);
  }
  calendarStore.setCurrentDate(newDate);
  loadEvents();
  // Clear focus when view changes
  focusedDayIndex.value = null;
  focusedEventIndex.value = null;
  focusedMonthKey.value = null;
};

const navigateNext = () => {
  let newDate = new Date(currentDate.value);
  if (viewMode.value === "day") {
    // Day view: move to next day
    newDate.setDate(newDate.getDate() + 1);
  } else if (viewMode.value === "week") {
    // Week agenda strip: page forward by the window's own length
    newDate.setDate(newDate.getDate() + rollingDays.value);
  } else if (rolling.value) {
    // Rolling month: roll the multi-week window forward by one week
    const weekStart = getWeekStart(currentDate.value);
    weekStart.setDate(weekStart.getDate() + 7);
    newDate.setTime(weekStart.getTime());
  } else {
    // Month view: move to next month (clamped so Oct 31 -> Nov 30 instead of
    // rolling over to Dec 1)
    newDate = addMonths(newDate, 1);
  }
  calendarStore.setCurrentDate(newDate);
  loadEvents();
  // Clear focus when view changes
  focusedDayIndex.value = null;
  focusedEventIndex.value = null;
  focusedMonthKey.value = null;
};

// Legacy function names for backward compatibility (used by header buttons)
const previousMonth = navigatePrevious;
const nextMonth = navigateNext;

// The one fetched window: `viewMode`, `rolling`, the week/day counts, the
// current date and the selected sources all feed it. Watching its key (instead
// of each input separately) means a screen switch that changes several props
// still makes a single fetch.
const eventsWindow = computed(() => {
  let startDate, endDate;

  if (viewMode.value === "day") {
    // Day view: load the day plus a buffer week on each side for multi-day events
    const day = new Date(currentDate.value);
    day.setHours(0, 0, 0, 0);
    startDate = new Date(day);
    startDate.setDate(startDate.getDate() - 7);
    startDate.setHours(0, 0, 0, 0);

    endDate = new Date(day);
    endDate.setDate(endDate.getDate() + 7);
    endDate.setHours(23, 59, 59, 999);
  } else {
    // Month and week are both day-windows: fetch [windowStart, +windowLength)
    // plus a buffer week on each side so multi-day events that start/end just
    // outside the window still render. This scales with any week/day count.
    const first = new Date(windowStart.value);
    first.setHours(0, 0, 0, 0);
    startDate = new Date(first);
    startDate.setDate(startDate.getDate() - 7);
    startDate.setHours(0, 0, 0, 0);

    endDate = new Date(first);
    endDate.setDate(endDate.getDate() + windowLength.value + 6);
    endDate.setHours(23, 59, 59, 999);
  }

  return {
    key: `${startDate.toISOString()}|${endDate.toISOString()}|${sourceKey.value}`,
    startDate,
    endDate,
  };
});

const loadEvents = async (background = false, window = eventsWindow.value) => {
  lastLoadedAt = Date.now();
  const { startDate, endDate } = window;

  try {
    // Don't force refresh on navigation - the store serves a fresh cache hit
    // and revalidates older ones in the background. The periodic refresh (15
    // minutes) and explicit user refreshes are real network fetches.
    const refresh = false;

    await trackLoad("events", () =>
      calendarStore.fetchEvents(startDate, endDate, refresh, background, props.sourceIds)
    );
    console.log(
      `Loaded ${calendarStore.events.length} events (range: ${startDate.toISOString().split("T")[0]} to ${endDate.toISOString().split("T")[0]})`
    );
  } catch (error) {
    console.error("Failed to load events:", error);
  }
};

// One watcher for the fetched window.
watch(
  () => eventsWindow.value.key,
  () => loadEvents()
);

// Dropping event focus is view-only: the window watcher above decides whether
// a fetch is needed.
watch(viewMode, () => {
  focusedDayIndex.value = null;
  focusedEventIndex.value = null;
  focusedMonthKey.value = null;
});

// Watch for route changes to reload events when navigating back to dashboard
watch(
  () => route.path,
  (newPath, oldPath) => {
    // Reload events when navigating back to dashboard from settings
    if (newPath === "/" && oldPath === "/settings") {
      loadEvents();
      // Also reload sources to ensure they're up to date
      fetchSources().catch(() => {});
    }
  },
  { immediate: false }
);

onMounted(() => {
  loadEvents();
  // Focus the calendar view on mount for keyboard navigation
  if (calendarView.value) {
    calendarView.value.focus();
  }
});

// Reload events when component is activated (if using keep-alive).
// Skip if we loaded less than 30 s ago to avoid redundant API calls
// when briefly navigating to settings and back.
const ACTIVATED_DEBOUNCE_MS = 30_000;
onActivated(() => {
  if (route.path === "/") {
    if (Date.now() - lastLoadedAt > ACTIVATED_DEBOUNCE_MS) {
      loadEvents();
    }
    if (calendarStore.sources.length === 0) {
      fetchSources().catch(() => {});
    }
  }
});
</script>

<style scoped>
.calendar-view {
  width: 100%;
  max-width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-1);
  border-radius: var(--radius-control);
  overflow: visible; /* let the focused panel glow bloom out */
  outline: none;
  min-height: 0;
  min-width: 0;
  box-sizing: border-box;
}

.calendar-view:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

.calendar-view--fullscreen {
  border-radius: 0;
}

/* Keep the header controls clear of the fixed fullscreen close (×) button,
   which floats at top/right: 1rem and is 48px wide. */
.calendar-view--fullscreen .calendar-header {
  padding-right: 4rem;
}

.calendar-content {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  min-height: 0;
  position: relative;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  /* Force hardware acceleration for consistent rendering on RPI */
  transform: translateZ(0);
}

/* Always-visible calendar header: month/year label + nav + view switch.
   Lives inside the content (not the panel chrome) so it stays visible even
   when the dashboard UI chrome is hidden. */
.calendar-header {
  /* Stays above the first-run empty overlay so month navigation still works. */
  position: relative;
  z-index: var(--z-sticky);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  /* A narrow region cannot fit the title and every control on one row. Let the
     controls wrap under the title instead of clipping at the right edge and
     squeezing the month name away (CLV-91). */
  flex-wrap: wrap;
  flex-shrink: 0;
  /* The header grows to the height of its wrapped rows; never clip a row. */
  height: auto;
  overflow: visible;
  /* Panel body is flush now, so the header carries its own inset — top + sides
     line the month label up with the grid (0.5rem) instead of jamming it into
     the corner; the bottom keeps the gap above the grid. */
  padding: 0.5rem 0.5rem 0.4rem;
  min-width: 0;
}

.calendar-header__label {
  font-family: var(--font-display);
  font-size: var(--region-label-fs, var(--text-title));
  font-weight: var(--weight-title);
  color: var(--ink);
  line-height: 1.2;
  /* The title is the one thing that must never vanish. When even it alone is
     too wide (a phone at the largest size, a 1.15 theme scale) it wraps between
     words, balanced, to at most two lines, so "December 2026" never loses its
     year to an ellipsis (calvin-dugi.1 review m2). */
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  text-wrap: balance;
  overflow: hidden;
  flex: 1 1 auto;
  min-width: 0;
}

/* Shared rail geometry (height, gap, type) comes from RegionHeaderControls;
   only this header's placement and the shrinkable pill stay local. */
.calendar-header__controls {
  margin-left: auto;
  min-width: 0;
  max-width: 100%;
  /* Wrap under the label as a whole, then let the view selector shrink (and
     ellipsize) if a row is still narrower than the controls themselves. */
  flex: 0 1 auto;
}

/* Reserved, not removed: the row keeps its size so focus changes no layout. */
.calendar-header__controls--hidden {
  visibility: hidden;
}

.calendar-header__view-switch {
  flex: 0 1 auto;
  min-width: 0;
}

/* Fullscreen close button — mirrors the photos/web-service overlay. */
.fullscreen-close-overlay {
  position: absolute;
  top: 1rem;
  right: 1rem;
  z-index: var(--z-sticky);
  pointer-events: none;
}

.btn-close-fullscreen {
  pointer-events: auto;
  box-shadow: var(--elev-1);
  /* IconButton's transition covers background/border-color/color only, so
     animate the overlay's own hover-scale here (was `all 0.2s` pre-migration). */
  transition: transform var(--dur-fast) var(--ease);
}

.btn-close-fullscreen:hover {
  transform: scale(1.1);
}

.calendar-empty-overlay {
  position: absolute;
  inset: 0;
  z-index: var(--z-raised);
  background: color-mix(in srgb, var(--bg-1) 88%, transparent);
}

/* The calendar owns its own surface + spacing, so drop the panel body's default
   1rem inset — otherwise the grid is framed by a doubled 2rem border that eats
   the day cells. The grid surface now fills the panel; a slim inner pad keeps the
   day numbers off the edge. */
:deep(.dashboard-panel__body) {
  padding: 0;
}

.calendar-grid {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-1);
  border-radius: var(--radius-control);
  padding: 0.5rem;
  min-height: 0;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  overflow: hidden;
  contain: layout;
}

/* Rolling view styles can be added here if needed */

.calendar-weekdays {
  display: grid;
  /* Explicitly set 7 columns with explicit fractions for consistent calculation on RPI */
  grid-template-columns: 1fr 1fr 1fr 1fr 1fr 1fr 1fr !important;
  /* Use integer pixel gap to prevent fractional rounding issues on RPI */
  gap: 0.5rem var(--week-space, 0.5rem);
  margin-bottom: 0.5rem;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  overflow: hidden;
  /* Prevent fractional pixel overflow on RPI */
  transform: translateZ(0);
  min-width: 0;
}

.weekday {
  text-align: center;
  font-weight: var(--weight-title);
  font-size: var(--text-body);
  color: var(--ink-2);
  padding: 0.5rem;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.calendar-days {
  display: grid;
  /* Explicitly set 7 columns - never allow fewer */
  /* Use explicit fractions to force consistent column width calculation on RPI */
  grid-template-columns: 1fr 1fr 1fr 1fr 1fr 1fr 1fr !important;
  /* Use integer pixel gap to prevent fractional rounding issues on RPI */
  gap: 0.5rem var(--week-space, 0.5rem);
  flex: 1;
  min-height: 0;
  overflow: hidden;
  overflow-x: clip; /* Prevent negative margins from expanding grid */
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  align-items: stretch;
  contain: layout;
  /* Prevent fractional pixel overflow on RPI */
  transform: translateZ(0);
  /* Ensure grid fits within container accounting for gaps */
  min-width: 0;
  /* Prevent grid from expanding due to negative margins on events */
  isolation: isolate;
}

/* Day view: single column, very tall */
.calendar-grid.day-view .calendar-weekdays {
  grid-template-columns: minmax(0, 1fr) !important;
}

.calendar-grid.day-view .calendar-days {
  grid-template-columns: minmax(0, 1fr) !important;
}

.calendar-grid.day-view .calendar-day {
  min-height: 0;
}

/* Week agenda: a strip of N day columns in a single row. The count is dynamic,
   so it comes in via the --rolling-cols custom property (set inline). */
.calendar-grid.agenda-view .calendar-weekdays,
.calendar-grid.agenda-view .calendar-days {
  grid-template-columns: var(--rolling-cols) !important;
  grid-auto-rows: minmax(0, 1fr);
}

.calendar-grid.agenda-view .calendar-day {
  min-height: 0;
}

/* The full-width 800x480 wall's columns: the gap, the cells and the chips
   (CalendarEventItem) read this one step; a phone keeps its own values. */
.calendar-grid.week-snug {
  --week-space: 0.25rem;
}

/* The weekday alone; :where, so a phone keeps its own size. */
:where(.calendar-grid.week-dense) .weekday {
  font-size: var(--text-caption);
}

.calendar-day {
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  padding: 0.5rem var(--week-space, 0.5rem);
  min-height: 0;
  min-width: 0;
  max-width: 100%; /* Prevent cell from expanding beyond grid column */
  width: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-1) !important;
  transition: background var(--dur-fast) var(--ease);
  position: relative;
  overflow: hidden;
  overflow-x: clip; /* Better clipping for event overflow on RPI */
  /* Prevent negative margins from causing progressive skew */
  isolation: isolate;
  /* Allow content to expand within the cell */
  align-items: stretch;
  box-sizing: border-box;
}

.calendar-day:hover {
  background: var(--bg-2) !important;
}

/* Reset any inherited backgrounds - but allow week-number to have its own background */
.calendar-day > *:not(.week-number) {
  background: transparent !important;
}

/* Leading/trailing padding days of a non-rolling month. No grey block — they
   belong to the adjacent month, so they just recede and let the current month
   lift out of the grid. */
.calendar-day.other-month {
  opacity: 0.38;
}

/* Force reset background for all calendar days (except other-month and today) */
.calendar-day:not(.other-month):not(.today) {
  background: var(--bg-1) !important;
}

.calendar-day.today {
  border: 2px solid var(--today-edge);
  background: var(--today-tint) !important;
  opacity: 1 !important;
}

/* Ensure today's day doesn't have other-month styling */
.calendar-day.today.other-month {
  opacity: 1 !important;
  background: var(--today-tint) !important;
}

/* Ensure current month days don't have grey background */
.calendar-day:not(.other-month) {
  background: var(--bg-1) !important;
  opacity: 1 !important;
}

/* Weekend styling - very subtle background tint */
.calendar-day.weekend:not(.other-month):not(.today) {
  background: color-mix(in srgb, var(--ink) 2%, transparent) !important;
}

/* Public holiday: red number as on a printed calendar, on the weekend tint.
   Today keeps its own number colour. */
.calendar-day.red-day:not(.other-month):not(.today) .day-number {
  color: var(--holiday-ink);
  font-weight: var(--weight-title);
}

/* Ensure day-events container doesn't affect day background */
.calendar-day .day-events {
  background: transparent !important;
}

/* Ensure day-header doesn't affect day background */
.calendar-day .day-header {
  background: transparent !important;
}

.day-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 0.25rem;
  flex-shrink: 0;
  min-height: 1.2em;
  min-width: 0;
  width: 100%;
}

/* A holiday's name shares the header line with the number; in the week strip it
   takes its own line under it. */
.calendar-day.red-day .day-header {
  align-items: baseline;
}

.calendar-grid.agenda-view .calendar-day.red-day .day-header {
  flex-wrap: wrap;
}

/* Forced colours drop the red, so the number is underlined instead. */
@media (forced-colors: active) {
  .calendar-day.red-day:not(.other-month) .day-number {
    text-decoration: underline;
  }
}

.day-number {
  font-weight: var(--weight-title);
  font-size: var(--text-body);
  color: var(--ink);
  flex-shrink: 0;
  white-space: nowrap;
}

.week-number {
  font-family: var(--font-data);
  font-size: var(--text-dense);
  font-weight: var(--weight-title);
  letter-spacing: 0.04em;
  color: var(--focus-text);
  background: color-mix(in srgb, var(--focus) 12%, transparent);
  padding: 0.05rem 0.35rem;
  border-radius: var(--radius-round);
  line-height: 1.35;
  white-space: nowrap;
  align-self: flex-start;
}

/* Week-number spine: a ruler down the left edge of the month grid, one tick per
   week row. The gutter column is added to both header + day grids by the
   .show-week-numbers modifier (month layout only — agenda/day keep the chip). */
.calendar-grid.show-week-numbers .calendar-weekdays,
.calendar-grid.show-week-numbers .calendar-days {
  grid-template-columns: minmax(1.15rem, auto) 1fr 1fr 1fr 1fr 1fr 1fr 1fr !important;
}

.week-spine-head {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  font-family: var(--font-data);
  font-size: var(--text-dense);
  font-weight: var(--weight-title);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-2);
  opacity: 0.6;
  padding: 0.5rem 0;
  border-right: 1px solid var(--line);
  min-width: 0;
}

.week-spine {
  display: flex;
  align-items: center;
  justify-content: center;
  border-right: 1px solid var(--line);
  min-width: 0;
}

.week-spine-num {
  font-family: var(--font-data);
  font-size: var(--text-dense);
  font-weight: var(--weight-title);
  letter-spacing: 0.02em;
  line-height: 1.2;
  color: var(--ink-2);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.week-spine.current-week .week-spine-num {
  color: var(--focus-text);
}

.day-events {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  overflow: hidden;
  /* Focus slack: the cell clips this list, and whole-pixel scroll offsets
     cannot always reach the last chip's rounded bottom edge. Two pixels let
     the focused chip clear the clip with its inset ring (CLV-519). */
  padding-bottom: 2px;
  overflow-x: clip; /* Prevent horizontal overflow from event items */
  min-height: 0;
  min-width: 0;
  max-width: 100%; /* Prevent events container from expanding beyond cell */
  width: 100%;
  box-sizing: border-box;
  /* Allow events to expand vertically when space is available */
  align-content: flex-start;
}

/* ===== Month view: ribbon strip above the day cells =======================
   Each week is a grid: a spanning ribbon strip in the gutter above the day
   cells (never overlaying them, so it can't collide with the today border),
   then the day cells with their numbers and a light timed-event list. Bars
   cross the hairline day dividers so a multi-day event reads as one span. */
/* One fixed spine width shared by the header, strips, and day rows so every
   column lines up regardless of the week number's digit count. */
.calendar-grid.show-week-numbers .calendar-weeks,
.calendar-grid.show-week-numbers .month-weekdays {
  --spine-w: 1.6rem;
}

.month-weekdays {
  gap: 0 !important;
}
.month-weekdays.calendar-weekdays {
  grid-template-columns: 1fr 1fr 1fr 1fr 1fr 1fr 1fr !important;
}
.calendar-grid.show-week-numbers .month-weekdays.calendar-weekdays {
  grid-template-columns: var(--spine-w) 1fr 1fr 1fr 1fr 1fr 1fr 1fr !important;
}

.calendar-weeks {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  width: 100%;
  box-sizing: border-box;
  overflow: hidden;
}

/* Day-cell row: flex:1, so the day rows share one height. When the weeks cannot
   all hold an event row the plan gives each its own flex-basis (planMonthRows),
   and what is left over is shared. */
.week-days {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr 1fr 1fr 1fr 1fr;
  flex: 1;
  min-height: 0;
  border-bottom: 1px solid var(--line);
  container: week-days / inline-size;
}
.week-days.has-spine {
  grid-template-columns: var(--spine-w) 1fr 1fr 1fr 1fr 1fr 1fr 1fr;
}
.week-days:last-child {
  border-bottom: 0;
}

/* Day cell: a clean flex container (reuses .calendar-day so cell-count /
   other-month / today tests keep working). */
.calendar-weeks .calendar-day {
  border: 0 !important;
  border-right: 1px solid var(--line-soft) !important;
  border-radius: 0;
  /* Properties of their own: the row plan reads them (planMonthRows). */
  --day-pad-top: 0.2rem;
  --day-pad-bottom: 0.3rem;
  padding: var(--day-pad-top) 0.3rem var(--day-pad-bottom);
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}
.calendar-weeks .calendar-day.last-col {
  border-right: 0 !important;
}
/* Today's edge comes out of its padding (a plain cell has only the 1px divider
   on its right), so its header and list are as large as its neighbours': 1px
   less made its "+N more" alone wrap and halved its list (calvin-dvj6). */
.calendar-weeks .calendar-day.today {
  border: 1px solid var(--today-edge) !important;
  padding: calc(var(--day-pad-top) - 1px) 0.3rem calc(var(--day-pad-bottom) - 1px)
    calc(0.3rem - 1px);
  border-radius: var(--radius-control);
  background: var(--today-tint) !important;
}
/* The last column has no divider to stand in for the edge's right side. */
.calendar-weeks .calendar-day.today.last-col {
  padding-right: calc(0.3rem - 1px);
}
/* The header measures the cell for HolidayName, which drops to its own line
   when the cell is narrow. */
.calendar-weeks .calendar-day .day-header {
  margin-bottom: 0;
  min-height: 0;
  align-items: baseline;
  flex-wrap: wrap;
  container: holiday-cell / inline-size;
  /* Its own layer above the list: the "+N more" hit area reaches 6px into the
     first row, and WebKit paints a size container below the later list. */
  position: relative;
  z-index: var(--z-raised);
}
/* A wrapped name must not push the day's first event out of a wall cell: with
   events to show the name keeps to one line, and a holiday in a narrow cell
   gives up its bottom padding. A cell cannot query its own width, so the row is
   measured: seven cells whose headers fall under HolidayName's 100px (plus
   their padding and border), and the week spine when shown. */
@container week-days (width < calc(7 * (100px + 0.6rem + 1px))) {
  .calendar-weeks .week-days:not(.has-spine) > .calendar-day.red-day {
    --day-pad-bottom: 0rem;
  }
}
@container week-days (width < calc(7 * (100px + 0.6rem + 1px) + 1.6rem)) {
  .calendar-weeks .week-days.has-spine > .calendar-day.red-day {
    --day-pad-bottom: 0rem;
  }
}
/* A tight week keeps 1px above the number, whose line has leading of its own,
   and nothing under the list. Today's edge is that 1px. */
.calendar-weeks .week-days.is-tight > .calendar-day {
  padding-top: 1px;
  padding-bottom: 0;
}
.calendar-weeks .week-days.is-tight > .calendar-day.today {
  padding-top: 0;
}
/* A row in the place of a "+N more" under the number (countsUnder). */
.calendar-weeks .week-days.counts-under > .calendar-day:not(:has(.month-more-count)) {
  gap: 0;
}
/* A week that has no room for the part of a holiday's name under its header
   (planMonthRows): the number stays red. Hidden, not gone, so nothing moves. */
.calendar-weeks .week-days.is-nameless :deep(.holiday-name) {
  visibility: hidden;
}
/* Timed events, drawn or in its "+N more": the list needs the room. A day whose
   count holds only folded ribbons has no use for it (calvin-6yyl). */
.calendar-weeks .calendar-day.has-timed {
  --holiday-lines: 1;
}
.calendar-weeks .calendar-day .day-number {
  font-family: var(--font-data);
  font-size: var(--text-caption);
  font-weight: var(--weight-strong);
  color: var(--ink-2);
}
.calendar-weeks .calendar-day.today .day-number {
  color: var(--focus-text);
  font-weight: var(--weight-title);
}

.mv-timed {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  /* Fill the cell below its header: the density observer measures this box, so
     it must be the room for rows, not the height of the rows it holds. */
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  align-content: flex-start;
  /* CalendarTimedEvent drops its time when the cell is too narrow for a title. */
  container: mv-timed / size;
}

/* Ribbon strip: a compact band in the seam between weeks. flex:none so it takes
   only its lanes' height; the day rows keep all the flexible space. The 7-column
   grid is inset by the spine width so bars align to the day columns. */
.mv-strip {
  flex: none;
  display: grid;
  grid-template-columns: 1fr 1fr 1fr 1fr 1fr 1fr 1fr;
  align-content: center;
  /* A focused or selected ribbon borrows 2px above and below (CalendarRibbon):
     keep the row gap and the bottom padding at least that. */
  row-gap: 2px;
  padding: 0.2rem 0 2px;
  min-width: 0;
}
.mv-strip.has-spine {
  padding-left: var(--spine-w);
}

/* Responsive styles for smaller screens and portrait mode */
/* Use viewport units and scale everything proportionally */
@media (--bp-phone), (orientation: portrait) {
  .calendar-grid {
    padding: clamp(0.25rem, 1vw, 0.75rem);
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
  }

  .calendar-weekdays {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    gap: clamp(0.15rem, 0.5vw, 0.5rem);
    margin-bottom: clamp(0.15rem, 0.5vw, 0.5rem);
  }

  .calendar-days {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    gap: clamp(0.15rem, 0.5vw, 0.5rem);
  }

  .calendar-day {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    padding: clamp(0.15rem, 0.75vw, 0.5rem);
  }

  .weekday {
    font-size: clamp(var(--text-dense), 1.5vw, var(--text-body));
    padding: clamp(0.15rem, 0.5vw, 0.5rem);
  }

  .day-number {
    font-size: clamp(var(--text-caption), 2vw, var(--text-body));
  }

  .day-header {
    margin-bottom: clamp(0.1rem, 0.5vw, 0.25rem);
  }

  .week-number {
    font-size: clamp(var(--text-dense), 1.5vw, var(--text-caption));
    padding: clamp(0.05rem, 0.25vw, 0.125rem) clamp(0.2rem, 0.5vw, 0.375rem);
  }
}

/* Extra small screens - more aggressive scaling */
@media (--bp-phone) {
  .calendar-grid {
    padding: clamp(0.15rem, 1vw, 0.5rem);
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
  }

  .calendar-weekdays {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    gap: clamp(0.1rem, 0.5vw, 0.25rem);
  }

  .weekday {
    font-size: clamp(var(--text-dense), 2vw, var(--text-caption));
    padding: clamp(0.1rem, 0.5vw, 0.25rem);
  }

  .calendar-days {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    gap: clamp(0.1rem, 0.5vw, 0.25rem);
  }

  .calendar-day {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    padding: clamp(0.1rem, 0.75vw, 0.35rem);
  }

  .day-number {
    font-size: clamp(var(--text-dense), 2.5vw, var(--text-meta));
  }
}

/* Portrait mode with limited height - ensure everything fits */
@media (orientation: portrait) and (max-height: 800px) {
  .calendar-grid {
    padding: clamp(0.15rem, 1vh, 0.5rem);
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
  }

  .calendar-weekdays {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    gap: clamp(0.1rem, 0.5vh, 0.25rem);
    margin-bottom: clamp(0.1rem, 0.5vh, 0.25rem);
  }

  .calendar-days {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    gap: clamp(0.1rem, 0.5vh, 0.25rem);
  }

  .calendar-day {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    padding: clamp(0.1rem, 0.75vh, 0.35rem);
  }

  .weekday {
    font-size: clamp(var(--text-dense), 2vh, var(--text-caption));
    padding: clamp(0.1rem, 0.5vh, 0.25rem);
  }

  .day-number {
    font-size: clamp(var(--text-dense), 2.5vh, var(--text-meta));
  }
}

/* Very small portrait screens - maximum compression */
@media (orientation: portrait) and (max-height: 600px) {
  .calendar-grid {
    padding: 0.15rem;
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
  }

  .calendar-weekdays {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    gap: 0.1rem;
    margin-bottom: 0.1rem;
  }

  .weekday {
    font-size: var(--text-dense);
    padding: 0.1rem;
  }

  .calendar-days {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    gap: 0.1rem;
  }

  .calendar-day {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    padding: 0.1rem;
  }

  .day-number {
    font-size: var(--text-dense);
  }

  .day-events {
    gap: 0.1rem;
  }
}

/* The week strip's narrow columns (weekStripLayout): a phone, or a region of any
   screen. The gap, the cell padding and the chip padding all go to the text, so
   common words stay whole (calvin-b898, calvin-96bx); a wider word still breaks.
   After the responsive rules above, which it overrides. */
.calendar-grid.week-narrow .calendar-weekdays,
.calendar-grid.week-narrow .calendar-days {
  column-gap: 0;
}

.calendar-grid.week-narrow .weekday {
  padding-inline: 2px;
}

.calendar-grid.week-narrow .calendar-day {
  padding-inline: 0;
}

.calendar-grid.week-narrow .day-header {
  padding-inline: 3px;
}

/* A chip's text starts 3px in on every side (2px border + 1px, or 1px
   endcap border + 2px), so a ring and its band never touch it. */
.calendar-grid.week-narrow :deep(.event-item) {
  --chip-pad-inline: 1px;
  --chip-pad-cap: 2px;
}

/* Narrower still: the type of a portrait phone's strip, on any screen, and no
   holiday name, which would be cut ("Christ…"; the number stays red). */
.calendar-grid.week-dense :deep(.event-item) {
  font-size: var(--text-dense);
}

.calendar-grid.week-dense :deep(.holiday-name--week) {
  display: none;
}

/* Rows of seven (fitWeek): each as tall as what it holds, an equal share of the
   height at most while they are short of it. */
.calendar-grid.agenda-view.week-wrapped .calendar-days {
  grid-auto-rows: minmax(0, auto);
}

/* The day's "+N more" lies as in a month cell, over the list, the name under it. */
.calendar-grid.week-wrapped .day-header {
  flex-wrap: wrap;
  align-items: baseline;
  container: holiday-cell / inline-size;
  position: relative;
  z-index: var(--z-raised);
}

.calendar-grid.week-wrapped :deep(.holiday-name--week) {
  order: 3;
}

.calendar-grid.week-wrapped :deep(.event-item.is-clamped .event-text) {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: var(--title-lines);
  line-clamp: var(--title-lines);
  overflow: hidden;
}

/* The arrow shares only the first line with a continued title. */
.calendar-grid.week-narrow :deep(.event-continuation) {
  display: block;
}

/* One line there: the day's own events need the room. */
.calendar-grid.week-wrapped :deep(.event-continuation) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.calendar-grid.week-wrapped :deep(.continuation-text) {
  white-space: nowrap;
}

/* Atomic, so the line may break after the arrow. */
.calendar-grid.week-narrow :deep(.continuation-arrow) {
  display: inline-block;
  margin-inline-end: 2px;
}

.calendar-grid.week-narrow :deep(.event-item:focus),
.calendar-grid.week-narrow :deep(.event-item.focused) {
  box-shadow: inset 0 0 0 1px var(--on-event, var(--on-event-ink));
}

.calendar-grid.week-narrow :deep(.event-item.selected) {
  box-shadow: inset 0 0 0 1px var(--select-ring);
}

.calendar-grid.week-narrow :deep(.event-item:focus.selected),
.calendar-grid.week-narrow :deep(.event-item.focused.selected) {
  box-shadow:
    inset 0 0 0 1px var(--on-event, var(--on-event-ink)),
    inset 0 0 0 2px var(--select-ring);
}
</style>
