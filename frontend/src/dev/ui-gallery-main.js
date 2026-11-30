// Dev-only entry for the UI gallery (see /ui-gallery.html).
import { createApp } from "vue";
import { createPinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import "../styles/main.css";
import "../styles/theme.css";
import "../styles/fonts.js";
import "../styles/base.css";
import UiGallery from "./UiGallery.vue";

// ListRowLink is a RouterLink: give the gallery a router that goes nowhere.
const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: "/:any(.*)*", component: { render: () => null } }],
});

// The calendar chip reads its colours and ink through the calendar/config
// stores, exactly as it does in the app.
createApp(UiGallery).use(createPinia()).use(router).mount("#gallery");
