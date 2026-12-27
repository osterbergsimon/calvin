// Dev-only entry for the UI gallery (see /ui-gallery.html).
import { createApp } from "vue";
import { createPinia } from "pinia";
import { VueQueryPlugin } from "@tanstack/vue-query";
import { createMemoryHistory, createRouter } from "vue-router";
import "../styles/main.css";
import "../styles/theme.css";
import "../styles/fonts.js";
import "../styles/base.css";
import UiGallery from "./UiGallery.vue";
import ScreensEditorsGallery from "./ScreensEditorsGallery.vue";
import ThemeEditorGallery from "./ThemeEditorGallery.vue";
import HolidaysGallery from "./HolidaysGallery.vue";
import AuthGallery from "./AuthGallery.vue";
import ServicesTabGallery from "./ServicesTabGallery.vue";
import PluginCompatGallery from "./PluginCompatGallery.vue";
import SourcesGallery from "./SourcesGallery.vue";
import OskSelectGallery from "./OskSelectGallery.vue";
import ThemePickerGallery from "./ThemePickerGallery.vue";
import OskPopoverGallery from "./OskPopoverGallery.vue";
import SelectPillRowsGallery from "./SelectPillRowsGallery.vue";
import MonthBusyGallery from "./MonthBusyGallery.vue";
import DayEventsGallery from "./DayEventsGallery.vue";
import MonthAllDayGallery from "./MonthAllDayGallery.vue";
import PlaceSourceGallery from "./PlaceSourceGallery.vue";
import ClockBarGallery from "./ClockBarGallery.vue";
import PhotoSlideshowGallery from "./PhotoSlideshowGallery.vue";
import FieldBordersGallery from "./FieldBordersGallery.vue";
import ShareLinksGallery from "./ShareLinksGallery.vue";
import RegionSwapGallery from "./RegionSwapGallery.vue";
import WeekChipsGallery from "./WeekChipsGallery.vue";
import NativeControlsGallery from "./NativeControlsGallery.vue";

// ListRowLink is a RouterLink: give the gallery a router that goes nowhere.
const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: "/:any(.*)*", component: { render: () => null } }],
});

// The calendar chip reads its colours and ink through the calendar/config
// stores, exactly as it does in the app.
// ?section=screens, holidays, auth, services-tab, month-busy, month-all-day, week-chips, day-sheet, sources, osk-select, osk-popover, select-pill, place-source, theme-editor, theme-picker, share-links, photo-slideshow, field-borders, region-swap, native-controls and clock-bar show those pieces
// on their own page, so the snapshot suite's baselines of the shared blocks stay as they are.
const sections = {
  screens: ScreensEditorsGallery,
  holidays: HolidaysGallery,
  auth: AuthGallery,
  "services-tab": ServicesTabGallery,
  "plugin-compat": PluginCompatGallery,
  "month-busy": MonthBusyGallery,
  "day-sheet": DayEventsGallery,
  "month-all-day": MonthAllDayGallery,
  "week-chips": WeekChipsGallery,
  sources: SourcesGallery,
  "osk-select": OskSelectGallery,
  "osk-popover": OskPopoverGallery,
  "select-pill": SelectPillRowsGallery,
  "theme-editor": ThemeEditorGallery,
  "place-source": PlaceSourceGallery,
  "clock-bar": ClockBarGallery,
  "theme-picker": ThemePickerGallery,
  "photo-slideshow": PhotoSlideshowGallery,
  "field-borders": FieldBordersGallery,
  "share-links": ShareLinksGallery,
  "region-swap": RegionSwapGallery,
  "native-controls": NativeControlsGallery,
};
const root = sections[new URLSearchParams(window.location.search).get("section")] ?? UiGallery;

createApp(root).use(createPinia()).use(router).use(VueQueryPlugin).mount("#gallery");
