<!-- Dev-only: /ui-gallery.html?section=auth. The admin sign-in in its states, with
     fixed data and no backend: no state sends an /api request (the setup code, the
     server address and every answer are made up here). `?state=` picks one:
     `dialog` (the in-place sign-in dialog), `dialog-setup` (no admin password yet),
     `dialog-wrong` / `dialog-network` / `dialog-limit` (the dialog after a refused
     password, no answer, a 429), `lock` (the Settings lock screen), `lock-setup`
     (choosing the first password), `lock-signed-out` (a session that ended on its
     own), `lock-ok` (the password was set but the check got no answer). `?touch=1`
     makes the page a touch screen (the dialog's two columns, the phone card);
     without it the page removes the `calvin-touch-controls` override, so it does not
     stick on this origin. One state per page, so a fixed overlay never covers another. -->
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
import { nextTick, onMounted } from "vue";
import AdminSignInDialog from "@/components/auth/AdminSignInDialog.vue";
import AuthLockScreen from "@/components/settings/auth/AuthLockScreen.vue";
import { useAuthStore } from "@/stores/auth";
import { presetServerUrl } from "@/utils/serverUrl";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);

const STATES = [
  "dialog",
  "dialog-setup",
  "dialog-wrong",
  "dialog-network",
  "dialog-limit",
  "lock",
  "lock-setup",
  "lock-signed-out",
  "lock-ok",
];
const requested = params.get("state");
const state = STATES.includes(requested) ? requested : "dialog";

// Made up, and the only values these states ever show: the page asks the server for
// neither (the real setup code and address are the machine's own).
const FAKE_CODE = "FAKE-1234";
const FAKE_SERVER = "http://calvin.example.test:8000";

// A touch screen on request: the dialog's two columns and the phone card. The
// override lives in storage, so take it away again when it is not asked for.
if (params.get("touch") === "1") window.localStorage.setItem("calvin-touch-controls", "on");
else window.localStorage.removeItem("calvin-touch-controls");

// The store is set directly and the requests it would send are replaced, so the page
// is the same every time and says nothing about the backend it is open next to.
const auth = useAuthStore();
auth.fetchSetupCode = async () => FAKE_CODE;
presetServerUrl(FAKE_SERVER);

const refused = status => async () => {
  throw { response: { status, data: {}, headers: status === 429 ? { "retry-after": "272" } : {} } };
};
// Every state answers for itself, so pressing a button by hand sends nothing either.
auth.fetchStatus = async () => {};
auth.login = refused(401);
auth.setup = async () => {
  auth.applyStatus({ configured: true, authenticated: false });
  throw Object.assign(new Error("unconfirmed"), { signInUnconfirmed: true });
};
if (state === "dialog-limit") {
  auth.login = refused(429);
  // The countdown reads the clock: stop it, so the shot says the same minute every time.
  const now = Date.now();
  Date.now = () => now;
}
if (state === "dialog-network") {
  auth.login = async () => {
    throw new Error("Network Error");
  };
}

if (state.startsWith("dialog")) {
  auth.applyStatus({ configured: state !== "dialog-setup", authenticated: false });
  auth.requestSignIn({ mode: state === "dialog-setup" ? "setup" : "signin" });
} else {
  auth.applyStatus({
    configured: !["lock-setup", "lock-ok"].includes(state),
    authenticated: false,
  });
  if (state === "lock-signed-out") auth.signedOutReason = "idle";
}

// The states that show an answer type into the real form and send it, the way a
// person does; the stubbed store answers.
const waitFor = async selector => {
  for (let i = 0; i < 100; i += 1) {
    const el = document.querySelector(selector);
    if (el) return el;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return null;
};
const type = async (selector, value) => {
  const el = await waitFor(selector);
  if (!el) return;
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  await nextTick();
};
onMounted(async () => {
  if (["dialog-wrong", "dialog-network", "dialog-limit"].includes(state)) {
    await type("#admin-signin-dialog-password", "not-the-password");
    document.querySelector(".admin-signin__form")?.requestSubmit();
  } else if (state === "lock-ok") {
    // The setup code arrives with the made-up store call; wait for it.
    for (let i = 0; i < 100 && !document.querySelector("#auth-setup-code")?.value; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await type("#auth-setup-password", "made-up-password");
    await type("#auth-setup-repeat", "made-up-password");
    document.querySelector('[data-test="auth-card"]')?.requestSubmit();
  }
});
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
