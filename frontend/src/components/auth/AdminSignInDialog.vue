<template>
  <Dialog
    :model-value="auth.dialog.open"
    :label="dialogTitle"
    :wide="showPhoneCard"
    :initial-focus="isTouch ? '.admin-signin__title' : '#admin-signin-dialog-password'"
    @close="dismiss"
  >
    <div class="admin-signin" :class="{ 'admin-signin--wide': showPhoneCard }">
      <form
        v-if="auth.dialog.mode === 'signin'"
        class="admin-signin__form"
        novalidate
        @submit.prevent="submit"
      >
        <h2 class="admin-signin__title heading-title" tabindex="-1">{{ action.title }}</h2>
        <p class="admin-signin__lead">{{ action.lead }}</p>

        <input
          class="admin-signin__username"
          type="text"
          name="username"
          autocomplete="username"
          value="admin"
          readonly
          tabindex="-1"
          aria-hidden="true"
        />

        <p class="admin-signin__live" aria-live="polite">{{ liveMessage }}</p>
        <div ref="fieldsEl" class="admin-signin__fields">
          <InlineNote v-if="rateLocked" tone="err" role="status" aria-live="off">
            Too many wrong passwords. Try again in {{ rateRemaining }}.
          </InlineNote>
          <PasswordField
            ref="passwordField"
            v-model="password"
            v-model:revealed="revealed"
            label="Admin password"
            autocomplete="current-password"
            :error="error"
            :disabled="submitting || rateLocked"
            input-id="admin-signin-dialog-password"
          />

          <InlineNote v-if="networkError" tone="err" role="alert">
            Couldn't reach Calvin. Check the connection and try again.
          </InlineNote>
        </div>

        <div class="admin-signin__actions">
          <Button @click="dismiss">Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            :disabled="rateLocked"
            :loading="submitting"
            :loading-label="auth.confirmSlow ? SLOW_MESSAGE : 'Signing in…'"
          >
            Sign in
          </Button>
        </div>
      </form>

      <div v-else class="admin-signin__form">
        <h2 class="admin-signin__title heading-title" tabindex="-1">No admin password yet</h2>
        <p class="admin-signin__lead">{{ action.setupLead }}</p>
        <div class="admin-signin__actions">
          <Button @click="dismiss">Cancel</Button>
          <Button variant="primary" @click="openSettings">Open Settings</Button>
        </div>
      </div>

      <template v-if="showPhoneCard">
        <div class="admin-signin__seam" aria-hidden="true"><span>or</span></div>
        <PhoneSetupCard
          class="admin-signin__phone"
          compact
          :setting-id="auth.dialog.mode === 'setup' ? null : action.settingId"
          :title="auth.dialog.mode === 'setup' ? 'Set it up from your phone' : action.phoneTitle"
          :hint="auth.dialog.mode === 'setup' ? undefined : action.phoneHint"
        />
      </template>
    </div>
  </Dialog>
</template>

<script setup>
import { isPhone } from "@/styles/breakpoints.js";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useAuthStore, authErrorCode, retryAfterSeconds } from "@/stores/auth";
import { useRateLimitCountdown } from "@/composables/useRateLimitCountdown";
import { useOskState } from "@/composables/useOnScreenKeyboard";
import { useTouchCapability } from "@/composables/useTouchCapability";
import { useNotificationsStore } from "@/stores/notifications";
import Button from "@/components/ui/Button.vue";
import Dialog from "@/components/ui/Dialog.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import PasswordField from "@/components/ui/PasswordField.vue";
import PhoneSetupCard from "@/components/ui/PhoneSetupCard.vue";

const auth = useAuthStore();
const router = useRouter();
const notifications = useNotificationsStore();
const { isTouch } = useTouchCapability();
const osk = useOskState();

const action = computed(() => auth.dialog.action);
const dialogTitle = computed(() =>
  auth.dialog.mode === "signin" ? action.value.title : "No admin password yet"
);

const password = ref("");
const revealed = ref(false);
const error = ref("");
const networkError = ref(false);
const submitting = ref(false);

const passwordField = ref(null);
const fieldsEl = ref(null);

const {
  locked: rateLocked,
  remaining: rateRemaining,
  start: startCountdown,
} = useRateLimitCountdown();
const liveMessage = ref("");
const SLOW_MESSAGE = "Still waiting for Calvin…";
// The keyboard slides in over 180ms.
const KEYBOARD_SETTLE_MS = 300;

// The status read that confirms a sign-in is on its slow retry (up to ~30 s).
watch(
  () => auth.confirmSlow,
  slow => {
    if (slow) liveMessage.value = SLOW_MESSAGE;
    else if (liveMessage.value === SLOW_MESSAGE) liveMessage.value = "";
  }
);

watch(rateLocked, lockedNow => {
  if (lockedNow) {
    liveMessage.value = "Too many wrong passwords.";
    revealFeedback();
  } else if (liveMessage.value) {
    liveMessage.value = "You can try again now.";
    nextTick(() => passwordField.value?.focus());
  }
});

// On a short screen the keyboard leaves the dialog a strip to scroll in, and a message
// under the field can sit below it. Bring the field and its notes into view (nothing
// moves when they already are). Reduced motion jumps instead of gliding.
function scrollFeedbackIntoView() {
  // The delayed calls below can outlive the dialog.
  if (!fieldsEl.value) return;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  fieldsEl.value.scrollIntoView?.({
    block: "nearest",
    inline: "nearest",
    behavior: reduced ? "auto" : "smooth",
  });
}

// Twice: the keyboard centres the field it opens for once it has slid in, which can
// push the message back out of view.
function revealFeedback() {
  nextTick(() => requestAnimationFrame(scrollFeedbackIntoView));
  setTimeout(() => {
    if (error.value || networkError.value || rateLocked.value) scrollFeedbackIntoView();
  }, KEYBOARD_SETTLE_MS);
}

// The keyboard may come up (or settle) after the answer: keep it in view then too.
watch(osk.height, () => {
  if (error.value || networkError.value || rateLocked.value) revealFeedback();
});

watch(password, () => {
  error.value = "";
});

// ── Layout ───────────────────────────────────────────────────────────────────
const width = ref(typeof window === "undefined" ? 1024 : window.innerWidth);
const height = ref(typeof window === "undefined" ? 768 : window.innerHeight);
const onResize = () => {
  width.value = window.innerWidth;
  height.value = window.innerHeight;
};
onMounted(() => window.addEventListener("resize", onResize));
onUnmounted(() => window.removeEventListener("resize", onResize));

const showPhoneCard = computed(
  () => isTouch.value && !isPhone(width.value, height.value) && !osk.visible.value
);

watch(
  () => auth.dialog.open,
  open => {
    if (!open) return;
    password.value = "";
    revealed.value = false;
    error.value = "";
    networkError.value = false;
  }
);

function dismiss() {
  auth.closeSignIn();
}

async function submit() {
  if (submitting.value || rateLocked.value) return;
  error.value = "";
  networkError.value = false;

  if (!password.value) {
    error.value = "Enter the admin password.";
    nextTick(() => passwordField.value?.focus());
    return;
  }

  submitting.value = true;
  try {
    // The sign-in is only a success if the server can read the session back; a
    // cookie the browser did not keep already has its one error on the rail.
    const kept = await auth.login(password.value);
    if (!kept) {
      auth.closeSignIn();
      return;
    }
    // Never replay the request: close, restore focus and let the person choose again.
    notifications.notify({ severity: "success", message: action.value.toast });
    auth.closeSignIn();
  } catch (err) {
    const code = authErrorCode(err);
    if (err?.response?.status === 429 || code === "rate_limited") {
      startCountdown(retryAfterSeconds(err));
    } else if (code === "setup_required") {
      auth.setDialogMode("setup");
      password.value = "";
      error.value = "";
    } else if (err?.response?.status === 401) {
      error.value = "That's not the admin password.";
      nextTick(() => {
        passwordField.value?.focus();
        passwordField.value?.select();
      });
      revealFeedback();
    } else {
      networkError.value = true;
      revealFeedback();
    }
  } finally {
    submitting.value = false;
    restoreFocus();
  }
}

// The field is disabled while the sign-in is sent, and a disabled field gives up
// focus. When the answer leaves focus on the page itself and the dialog is still
// open, put it back, so the next Tab does not skip the password. Not on touch: a
// keyboard would pop up unasked.
function restoreFocus() {
  if (isTouch.value) return;
  nextTick(() => {
    if (!auth.dialog.open || auth.dialog.mode !== "signin") return;
    const active = document.activeElement;
    if (!active || active === document.body) passwordField.value?.focus();
  });
}

function openSettings() {
  auth.applyStatus({ configured: false, authenticated: false });
  auth.closeSignIn();
  router.push("/settings");
}
</script>

<style scoped>
/* The actions sit in Dialog's default slot, not its `actions` footer, so the body's
   own bottom padding (none) is all that is under them. Give them the footer's. */
.admin-signin {
  padding-bottom: var(--gap-5);
}

.admin-signin--wide {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: start;
  gap: var(--gap-group);
}

.admin-signin__form {
  min-width: 0;
}

.admin-signin__title {
  margin: 0 0 var(--gap-1);
  line-height: 1.3;
}

.admin-signin__title:focus {
  /* a11y-allow-no-outline: dialog heading receives programmatic focus only */
  outline: none;
}

.admin-signin__lead {
  margin: 0 0 var(--gap-4);
  font-size: var(--text-body);
  line-height: 1.45;
  color: var(--ink-2);
}

.admin-signin__username {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}

.admin-signin__live {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

/* The field and the notes around it share one gap, and the buttons sit that far
   under them. */
.admin-signin__fields {
  display: flex;
  flex-direction: column;
  gap: var(--gap-stack);
  /* Air under the message when it is scrolled into view. */
  scroll-margin-bottom: var(--gap-2);
}

.admin-signin__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--gap-inline);
  margin-top: var(--gap-stack);
}

.admin-signin--wide .admin-signin__actions .btn {
  flex: 1;
}

.admin-signin__seam {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--gap-2);
  margin: var(--gap-1) 0;
  font-size: var(--text-meta);
  color: var(--ink-3);
}

.admin-signin__seam::before,
.admin-signin__seam::after {
  content: "";
  flex: 1;
  width: 1px;
  background: var(--line);
}

.admin-signin__phone {
  align-self: center;
}
</style>
