<!-- Dev-only: /ui-gallery.html?section=auth. The admin sign-in in its states, with
     fixed data and no backend. `?state=` picks one: `dialog` (the in-place sign-in
     dialog), `dialog-setup` (no admin password yet), `lock` (the Settings lock
     screen), `lock-setup` (choosing the first password), `lock-signed-out` (a
     session that ended on its own). One state per page, so a fixed overlay never
     covers another. -->
<template>
  <div
    class="auth-gallery"
    :class="{ dark: preset.dark }"
    :style="preset.vars"
    data-theme="calvin"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="auth-gallery"
    :data-state="state"
  >
    <h1 class="auth-gallery__title">Calvin sign-in: {{ state }}</h1>
    <AuthLockScreen v-if="state.startsWith('lock')" />
    <AdminSignInDialog v-else />
  </div>
</template>

<script setup>
import AdminSignInDialog from "@/components/auth/AdminSignInDialog.vue";
import AuthLockScreen from "@/components/settings/auth/AuthLockScreen.vue";
import { useAuthStore } from "@/stores/auth";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);

const STATES = ["dialog", "dialog-setup", "lock", "lock-setup", "lock-signed-out"];
const requested = params.get("state");
const state = STATES.includes(requested) ? requested : "dialog";

// The store is set directly: no request is made, so the page is the same every time.
const auth = useAuthStore();
if (state === "dialog" || state === "dialog-setup") {
  auth.applyStatus({ configured: state === "dialog", authenticated: false });
  auth.requestSignIn({ mode: state === "dialog" ? "signin" : "setup" });
} else {
  auth.applyStatus({ configured: state !== "lock-setup", authenticated: false });
  if (state === "lock-signed-out") auth.signedOutReason = "idle";
}
</script>

<style scoped>
.auth-gallery {
  min-height: 100vh;
  padding: var(--gap-4);
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.auth-gallery__title {
  margin: 0 0 var(--gap-4);
  font-family: var(--font-display);
  font-size: var(--text-title);
  font-weight: var(--weight-title);
}
</style>
