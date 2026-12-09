import { defineStore } from "pinia";
import { ref } from "vue";
import api from "../services/api";
import { fetchWithCache, getCachedEntry, setCachedData } from "../utils/cache";
import { useConnectionStore } from "./connection";
import { logDebug, logError, logInfo } from "../utils/logger";
import { friendlyError } from "../utils/friendlyError";

/**
 * Generated API types from backend OpenAPI snapshot.
 * Run `npm run gen:api` to refresh after backend route/schema changes.
 * @typedef {import("../api/types").components["schemas"]["CalendarSourcesResponse"]} CalendarSourcesResponse
 * @typedef {import("../api/types").components["schemas"]["CalendarEventsResponse"]} CalendarEventsResponse
 */

// Events are cached for 30 minutes. A hit inside EVENTS_FRESHNESS_MS is served
// without a request; an older hit is served at once and revalidated in the
// background (stale-while-revalidate).
export const EVENTS_CACHE_TTL_MS = 30 * 60 * 1000;
export const EVENTS_FRESHNESS_MS = 60 * 1000;

export const useCalendarStore = defineStore("calendar", () => {
  const events = ref([]);
  const eventsBySourceKey = ref({});
  const sources = ref([]); // Calendar sources with colors and show_time settings
  const loading = ref(false);
  const backgroundRefreshing = ref(false);
  const error = ref(null);
  // One friendly sentence for the screen; `error` keeps the raw text for logs.
  const errorText = ref("");
  // True while the shown sources/events came from the offline cache instead of
  // the backend (offline, or the request failed).
  const stale = ref(false);
  const currentDate = ref(new Date());
  const selectedEvent = ref(null); // Currently selected/expanded event
  const selectedDate = ref(null); // The actual date that was selected (for multi-day events)
  const dayEvents = ref([]); // All events for the expanded day
  const dayListOpen = ref(false); // A day's "+N more" list is open (calvin-5f30)
  const showAllDayEvents = ref(false); // Flag to show all events' details when expanding "today"

  const clearError = () => {
    error.value = null;
    errorText.value = "";
  };

  const captureError = (err, action, message) => {
    error.value = err.message;
    errorText.value = friendlyError(err, action);
    logError("[Calendar]", message, err);
  };

  // `refresh` skips the offline-cache shortcut, for a caller that knows the cached
  // list is missing a source.
  const fetchSources = async ({ refresh = false } = {}) => {
    loading.value = true;
    clearError();

    const connectionStore = useConnectionStore();
    const cacheKey = "calendar_sources";
    const cacheTTL = 60 * 60 * 1000; // 1 hour

    try {
      const result = await fetchWithCache(
        cacheKey,
        cacheTTL,
        async () => {
          const response = await api.get("/calendar/sources");
          /** @type {CalendarSourcesResponse} */
          return response.data;
        },
        { preferCache: !refresh && !connectionStore.isFullyOnline() }
      );
      if (result.fromCache) {
        logInfo(
          "[Calendar]",
          `Using ${result.stale ? "stale " : ""}cached sources (${result.data?.sources?.length || 0} sources)`
        );
      }
      sources.value = result.data?.sources || [];
      stale.value = result.stale;
      return result.data;
    } catch (err) {
      captureError(err, "load your calendars", "Failed to fetch calendar sources:");
      throw err;
    } finally {
      loading.value = false;
    }
  };

  const updateSource = async (sourceId, updates) => {
    try {
      const response = await api.put(`/calendar/sources/${sourceId}`, updates);
      // Update local sources
      const index = sources.value.findIndex(s => s.id === sourceId);
      if (index !== -1) {
        sources.value[index] = response.data;
      }
      // Refresh the cache so an offline reload after this edit doesn't revert it
      setCachedData("calendar_sources", { sources: sources.value });
      return response.data;
    } catch (err) {
      captureError(err, "save this calendar source", "Failed to update calendar source:");
      throw err;
    }
  };

  const getSourceColor = sourceId => {
    const source = sources.value.find(s => s.id === sourceId);
    return source?.color || "var(--event-1)"; // Default calendar colour
  };

  const shouldShowTime = sourceId => {
    const source = sources.value.find(s => s.id === sourceId);
    return source?.show_time !== false; // Default to true
  };

  const normalizeSourceIds = sourceIds =>
    Array.isArray(sourceIds)
      ? [
          ...new Set(
            sourceIds.filter(id => typeof id === "string" && id.trim()).map(id => id.trim())
          ),
        ].sort()
      : [];

  const getSourceKey = sourceIds => {
    const ids = normalizeSourceIds(sourceIds);
    return ids.length ? ids.join(",") : "__all__";
  };

  const getEventsForSource = sourceIds => eventsBySourceKey.value[getSourceKey(sourceIds)] || [];

  // In-flight event requests, keyed by cache key, so concurrent callers for
  // the same window share one network request.
  const eventsInFlight = new Map();
  // Latest window requested per source selection. A slower response (or a
  // delayed background revalidate) for an older window must not overwrite it.
  let requestSeq = 0;
  const latestRequestBySource = new Map();

  // Cheap identity for an events payload; used to skip the store write (and
  // the render it would trigger) when a background revalidate changes nothing.
  const eventsSignature = value => JSON.stringify(value || []);

  const applyEvents = (sourceKey, responseData) => {
    const nextEvents = responseData?.events || [];
    if (eventsSignature(eventsBySourceKey.value[sourceKey]) === eventsSignature(nextEvents)) {
      return false;
    }
    eventsBySourceKey.value[sourceKey] = nextEvents;
    if (sourceKey === "__all__") {
      events.value = nextEvents;
    }
    return true;
  };

  const wantsNetworkRefresh = refreshParam => {
    if (!refreshParam) return false;
    if (typeof refreshParam === "string" && refreshParam.includes("refresh=")) {
      return Boolean(refreshParam.match(/refresh=([^&]*)/));
    }
    return refreshParam === true || refreshParam === "true";
  };

  const requestEvents = (
    cacheKey,
    startDate,
    endDate,
    refresh,
    normalizedSourceIds,
    { dedupe = true } = {}
  ) => {
    const perform = async () => {
      const params = {
        start_date: startDate?.toISOString(),
        end_date: endDate?.toISOString(),
      };
      if (normalizedSourceIds.length > 0) {
        params.source_ids = normalizedSourceIds.join(",");
      }
      if (refresh) {
        params.refresh = true;
      }

      const response = await api.get("/calendar/events", { params });
      /** @type {CalendarEventsResponse} */
      const data = response.data;
      setCachedData(cacheKey, data);
      return data;
    };

    // An explicit refresh must reach the network even if a background
    // revalidate for the same key is already in flight.
    if (!dedupe) return perform();

    const inFlight = eventsInFlight.get(cacheKey);
    if (inFlight) return inFlight;

    const promise = perform().finally(() => {
      if (eventsInFlight.get(cacheKey) === promise) {
        eventsInFlight.delete(cacheKey);
      }
    });
    eventsInFlight.set(cacheKey, promise);
    return promise;
  };

  const revalidateEvents = async (
    cacheKey,
    startDate,
    endDate,
    normalizedSourceIds,
    sourceKey,
    requestId
  ) => {
    try {
      const data = await requestEvents(cacheKey, startDate, endDate, false, normalizedSourceIds);
      // A newer window may have loaded while this revalidate was in flight; its
      // data owns the store now.
      if (latestRequestBySource.get(sourceKey) !== requestId) return;
      const changed = applyEvents(sourceKey, data);
      stale.value = false;
      logDebug(
        "[Calendar]",
        changed
          ? `Background refresh updated events (${data?.events?.length || 0} events)`
          : "Background refresh: events unchanged"
      );
    } catch (err) {
      // The cached events stay on screen; a background failure must not
      // surface an error over usable data.
      logDebug("[Calendar]", "Background event refresh failed; keeping cached events", err);
    }
  };

  const fetchEvents = async (
    startDate,
    endDate,
    refreshParam = "",
    background = false,
    sourceIds = []
  ) => {
    clearError();

    const connectionStore = useConnectionStore();
    const normalizedSourceIds = normalizeSourceIds(sourceIds);
    const sourceKey = getSourceKey(normalizedSourceIds);
    const cacheKey = `calendar_events_${sourceKey}_${startDate?.toISOString()}_${endDate?.toISOString()}`;
    const wantsRefresh = wantsNetworkRefresh(refreshParam);
    const requestId = ++requestSeq;
    latestRequestBySource.set(sourceKey, requestId);

    try {
      if (!connectionStore.isFullyOnline()) {
        // Offline behaviour is unchanged: serve the cache (stale included)
        // and only touch the network when there is nothing cached.
        if (background) {
          backgroundRefreshing.value = true;
        } else {
          loading.value = true;
        }
        const result = await fetchWithCache(
          cacheKey,
          EVENTS_CACHE_TTL_MS,
          () => requestEvents(cacheKey, startDate, endDate, wantsRefresh, normalizedSourceIds),
          { preferCache: true }
        );
        applyEvents(sourceKey, result.data);
        stale.value = result.stale;
        logInfo(
          "[Calendar]",
          `Using ${result.stale ? "stale " : ""}cached events (${result.data?.events?.length || 0} events)`
        );
        return result.data;
      }

      // Cache-first while online: a hit for the same window is shown at once.
      // Within the freshness window it costs no request; an older hit is
      // revalidated in the background without lighting the loading frame.
      if (!wantsRefresh && !background) {
        const entry = getCachedEntry(cacheKey, EVENTS_CACHE_TTL_MS);
        if (entry && !entry.stale) {
          applyEvents(sourceKey, entry.data);
          stale.value = false;
          logInfo(
            "[Calendar]",
            `Using cached events (${entry.data?.events?.length || 0} events, ${Math.round(entry.age / 1000)} s old)`
          );
          if (entry.age > EVENTS_FRESHNESS_MS) {
            void revalidateEvents(
              cacheKey,
              startDate,
              endDate,
              normalizedSourceIds,
              sourceKey,
              requestId
            );
          }
          return entry.data;
        }
      }

      if (background) {
        backgroundRefreshing.value = true;
      } else {
        loading.value = true;
      }

      let data;
      try {
        data = await requestEvents(
          cacheKey,
          startDate,
          endDate,
          wantsRefresh,
          normalizedSourceIds,
          { dedupe: !wantsRefresh }
        );
      } catch (err) {
        const entry = getCachedEntry(cacheKey, EVENTS_CACHE_TTL_MS);
        if (entry) {
          if (latestRequestBySource.get(sourceKey) === requestId) {
            applyEvents(sourceKey, entry.data);
            stale.value = true;
          }
          logInfo(
            "[Calendar]",
            `Using stale cached events after a failed request (${entry.data?.events?.length || 0} events)`
          );
          return entry.data;
        }
        throw err;
      }

      if (latestRequestBySource.get(sourceKey) !== requestId) return data;
      applyEvents(sourceKey, data);
      stale.value = false;
      logDebug("[Calendar]", `Fetched ${data?.events?.length || 0} events from API`);
      return data;
    } catch (err) {
      captureError(err, "load your events", "Failed to fetch events:");
      throw err;
    } finally {
      loading.value = false;
      backgroundRefreshing.value = false;
    }
  };

  const setCurrentDate = date => {
    currentDate.value = date;
  };

  // Helper to normalize a date to calendar date (year, month, day only)
  // For timed events: uses local time methods (to match calendar grid which is in local time)
  const getCalendarDate = (date, useUTC = false) => {
    const d = new Date(date);
    if (useUTC) {
      // Use UTC methods for all-day events (backend sends UTC dates)
      return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    } else {
      // Use local time methods for timed events (to match calendar grid)
      return new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }
  };

  // Helper to get calendar date components (year, month, day only) for direct comparison
  const getDateComponents = (date, useUTC = false) => {
    const d = new Date(date);
    if (useUTC) {
      return {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth(),
        day: d.getUTCDate(),
      };
    } else {
      return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
    }
  };

  // Helper to compare date components
  const compareDateComponents = (date1, date2) => {
    if (date1.year !== date2.year) return date1.year - date2.year;
    if (date1.month !== date2.month) return date1.month - date2.month;
    return date1.day - date2.day;
  };

  const selectEvent = (event, selectedDayDate = null, sourceIds = []) => {
    const sourceEvents = getEventsForSource(sourceIds);
    const eventPool =
      sourceEvents.length > 0 || getSourceKey(sourceIds) !== "__all__"
        ? sourceEvents
        : events.value;
    // Find the event in the main events array to ensure we're using the same object reference
    // This helps with reactivity and ensures consistent comparisons
    const eventFromMainArray = eventPool.find(e => {
      // Compare IDs as strings to ensure consistent comparison
      return String(e.id) === String(event.id);
    });
    // Assign the event - Vue should detect this change
    selectedEvent.value = eventFromMainArray || event;
    // Store the selected date (the actual day that was clicked, not the event's start date)
    // This is important for multi-day events
    // Normalize the date to ensure consistent comparison
    if (selectedDayDate) {
      // Normalize to calendar date (midnight) to match CalendarView's day.date
      // This happens when clicking an event directly from the calendar view
      selectedDate.value = getCalendarDate(selectedDayDate, false);
    } else if (event && selectedDate.value) {
      // If we already have a selectedDate and no selectedDayDate is provided,
      // we're switching between events in the detail panel.
      // Since all events in dayEvents are already filtered to be on the same day
      // (the selectedDate), we should ALWAYS preserve the selectedDate when
      // clicking any event in the detail panel. This ensures all events that
      // were originally shown stay visible when switching between them.
      // Just normalize it to ensure it's a calendar date
      selectedDate.value = getCalendarDate(selectedDate.value, false);
    } else if (event) {
      // Fallback to event's start date if no day date provided and no existing selectedDate
      selectedDate.value = getCalendarDate(event.start, false);
    } else {
      selectedDate.value = null;
    }

    // Also collect all events for the same day using the exact same logic as CalendarView.getEventsForDate
    if (event && selectedDate.value) {
      // Use the selected date (the actual day clicked) - already normalized to calendar date
      // This matches CalendarView's day.date which is passed to getEventsForDate
      const dateToUse = selectedDate.value;

      // Get the calendar date of the selected day (same logic as CalendarView line 315)
      // Calendar grid date is in local time
      const dateOnly = getCalendarDate(dateToUse, false); // false = use local time
      const dateEnd = new Date(dateOnly);
      dateEnd.setHours(23, 59, 59, 999);

      // Get grid date components (local time) - same as CalendarView line 320
      const gridDateComponents = getDateComponents(dateToUse, false);

      // Filter events using the exact same logic as CalendarView.getEventsForDate
      dayEvents.value = eventPool
        .filter(e => {
          const eStart = new Date(e.start);
          const eEnd = new Date(e.end);

          if (e.all_day) {
            // All-day events: compare calendar date components (same as CalendarView)
            const eStartComponents = getDateComponents(eStart, false);

            // Calculate end date from start + duration for all-day events
            const durationMs = eEnd.getTime() - eStart.getTime();
            const durationDays = Math.floor(durationMs / (1000 * 60 * 60 * 24));
            const eEndDate = new Date(eStart);
            eEndDate.setDate(eStart.getDate() + durationDays);
            const eEndComponentsCalc = getDateComponents(eEndDate, false);

            // Check if event date is between start and end (inclusive)
            const startCompare = compareDateComponents(eStartComponents, gridDateComponents);
            const endCompare = compareDateComponents(gridDateComponents, eEndComponentsCalc);
            return startCompare <= 0 && endCompare <= 0;
          } else {
            // Timed events: check if the date falls within the event's time range
            // Event spans the day if: eventStart <= dateEnd AND eventEnd >= dateOnly
            // (Same logic as CalendarView - must match exactly)
            // Use direct Date comparison (same as CalendarView line 362)
            return eStart <= dateEnd && eEnd >= dateOnly;
          }
        })
        .sort((a, b) => {
          // Sort events in the same order as CalendarView:
          // 1. Multi-day events first
          // 2. Then all-day events before timed events
          // 3. Then by start time (earlier first)

          // Check if events are multi-day
          const aIsMultiDay = (() => {
            const aStart = new Date(a.start);
            const aEnd = new Date(a.end);
            if (a.all_day) {
              const durationMs = aEnd.getTime() - aStart.getTime();
              const durationDays = Math.floor(durationMs / (1000 * 60 * 60 * 24));
              return durationDays > 0;
            } else {
              const aStartComp = getDateComponents(aStart, false);
              const aEndComp = getDateComponents(aEnd, false);
              return compareDateComponents(aStartComp, aEndComp) !== 0;
            }
          })();

          const bIsMultiDay = (() => {
            const bStart = new Date(b.start);
            const bEnd = new Date(b.end);
            if (b.all_day) {
              const durationMs = bEnd.getTime() - bStart.getTime();
              const durationDays = Math.floor(durationMs / (1000 * 60 * 60 * 24));
              return durationDays > 0;
            } else {
              const bStartComp = getDateComponents(bStart, false);
              const bEndComp = getDateComponents(bEnd, false);
              return compareDateComponents(bStartComp, bEndComp) !== 0;
            }
          })();

          // Multi-day events first
          if (aIsMultiDay && !bIsMultiDay) return -1;
          if (!aIsMultiDay && bIsMultiDay) return 1;

          // Then all-day events before timed events
          if (a.all_day && !b.all_day) return -1;
          if (!a.all_day && b.all_day) return 1;

          // Then by start time (earlier first)
          const aStart = new Date(a.start).getTime();
          const bStart = new Date(b.start).getTime();
          return aStart - bStart;
        });
    }
  };

  const setDayEvents = events => {
    dayEvents.value = events;
  };

  const setShowAllDayEvents = show => {
    showAllDayEvents.value = show;
  };

  const clearSelectedEvent = () => {
    selectedEvent.value = null;
    selectedDate.value = null;
    dayEvents.value = [];
    showAllDayEvents.value = false;
  };

  const refreshEvents = async () => {
    /** Manually refresh calendar cache and reload events. */
    try {
      // Call the backend refresh endpoint to clear cache and reload
      await api.post("/calendar/refresh");

      // Reload events for the current view
      // Calculate the date range based on current date (same logic as CalendarView.loadEvents)
      const currentYear = currentDate.value.getFullYear();
      const currentMonth = currentDate.value.getMonth();

      // Calculate start and end dates for the current month plus buffer for multi-day events
      // This matches the logic in CalendarView.vue for month view
      const startDate = new Date(currentYear, currentMonth, 1);
      startDate.setDate(startDate.getDate() - 7); // 7 days before month start
      startDate.setHours(0, 0, 0, 0);

      const endDate = new Date(currentYear, currentMonth + 1, 0);
      endDate.setDate(endDate.getDate() + 7); // 7 days after month end
      endDate.setHours(23, 59, 59, 999);

      // Reload events with refresh flag
      await fetchEvents(startDate, endDate, true);

      logInfo("[Calendar]", "Events refreshed successfully");
    } catch (err) {
      captureError(err, "refresh your events", "Failed to refresh events:");
      throw err;
    }
  };

  return {
    events,
    eventsBySourceKey,
    sources,
    loading,
    backgroundRefreshing,
    error,
    errorText,
    stale,
    currentDate,
    selectedEvent,
    selectedDate,
    dayEvents,
    showAllDayEvents,
    dayListOpen,
    fetchEvents,
    getEventsForSource,
    fetchSources,
    updateSource,
    getSourceColor,
    shouldShowTime,
    setCurrentDate,
    selectEvent,
    setDayEvents,
    setShowAllDayEvents,
    clearSelectedEvent,
    refreshEvents,
  };
});
