import { defineStore } from "pinia";
import { computed, ref } from "vue";
import api from "@/services/api";
import { logError } from "@/utils/logger";
import { getKioskId, isKioskDisplay } from "@/utils/kioskId";
import { useNotificationsStore } from "./notifications";

/**
 * Admin session state and the in-place sign-in dialog (CLV-9).
 *
 * The session itself is an HttpOnly cookie, so there is no token to store:
 * `GET /api/auth/status` is the source of truth and this store only mirrors it.
 */

const REBOOT_ACTION = Object.freeze({
  verb: "reboot",
  gerund: "Rebooting Calvin",
  settingId: "device-reboot",
  title: "Sign in to reboot",
  lead: "Rebooting Calvin needs the admin password.",
  setupLead:
    "Rebooting Calvin needs an admin password, and none has been set. Choose one in Settings first.",
  phoneTitle: "Reboot from your phone",
  phoneHint:
    "Signing in on your phone doesn't unlock this screen. Open this address, sign in, and reboot from there.",
  toast: "Signed in. Reboot again to continue.",
});

const UPDATE_ACTION = Object.freeze({
  verb: "update",
  gerund: "Updating Calvin",
  settingId: "maintenance-updates",
  title: "Sign in to update",
  lead: "Updating Calvin needs the admin password.",
  setupLead:
    "Updating Calvin needs an admin password, and none has been set. Choose one in Settings first.",
  phoneTitle: "Update from your phone",
  phoneHint:
    "Signing in on your phone doesn't unlock this screen. Open this address, sign in, and update from there.",
  toast: "Signed in. Update again to continue.",
});

const CONTINUE_ACTION = Object.freeze({
  verb: "continue",
  gerund: "This change",
  settingId: null,
  title: "Sign in to continue",
  lead: "This change needs the admin password.",
  setupLead:
    "This change needs an admin password, and none has been set. Choose one in Settings first.",
  phoneTitle: "Continue from your phone",
  phoneHint:
    "Signing in on your phone doesn't unlock this screen. Open this address and sign in there.",
  toast: "Signed in. Try again to continue.",
});

/**
 * The single place that turns a request URL into the dialog's copy.
 * Handles both the shared client's relative URL ("/system/reboot") and the
 * default axios instance's "/api/system/reboot".
 */
export function actionForUrl(rawUrl) {
  const path = String(rawUrl || "")
    .split("?")[0]
    .replace(/^https?:\/\/[^/]+/i, "")
    .replace(/^\/api(?=\/|$)/, "");

  if (/^\/system\/reboot(?:\/|$)/.test(path)) return REBOOT_ACTION;
  if (/^\/system\/update(?:\/|$)/.test(path)) return UPDATE_ACTION;
  return CONTINUE_ACTION;
}

export function authErrorCode(error) {
  return error?.response?.data?.detail?.code ?? null;
}

/** Seconds to wait from a 429: Retry-After header, then detail, then 60. */
export function retryAfterSeconds(error) {
  const headers = error?.response?.headers;
  const header = headers?.["retry-after"] ?? headers?.get?.("retry-after");
  const fromHeader = Number(header);
  if (Number.isFinite(fromHeader) && fromHeader > 0) return Math.ceil(fromHeader);

  const fromBody = Number(error?.response?.data?.detail?.retry_after);
  if (Number.isFinite(fromBody) && fromBody > 0) return Math.ceil(fromBody);

  return 60;
}

// A kiosk page names itself on sign-in so the server gives it the short kiosk
// session. The server also recognises a kiosk by its address, so this is only
// one of two signals (see routes/auth.py).
function withKiosk(body) {
  const kiosk = getKioskId();
  if (kiosk) return { ...body, kiosk };
  // The all-in-one kiosk's own display has no kiosk id (?display=kiosk instead).
  return isKioskDisplay() ? { ...body, display: "kiosk" } : body;
}

/** "5 minutes" / "90 seconds": the idle limit as a person says it. */
export function idleLabel(seconds) {
  const s = Number(seconds) > 0 ? Number(seconds) : 300;
  if (s >= 120) return `${Math.round(s / 60)} minutes`;
  return `${s} seconds`;
}

// A 401 this soon after a sign-in that answered OK means the browser did not
// keep the new session cookie (CLV-521), not that the session waited too long:
// the page and the API may be on different addresses, or the browser may block
// the cookie. One minute covers the retry the dialog asks for without
// mislabelling a later expiry.
const SIGN_IN_GRACE_MS = 60_000;

const SESSION_NOT_KEPT_MESSAGE =
  "Calvin couldn't keep you signed in. This page and Calvin may be on different addresses, or your browser is blocking cookies. Open Calvin at its own address, allow cookies for it, and try again.";

const initialDialog = () => ({ open: false, mode: "signin", action: CONTINUE_ACTION });

export const useAuthStore = defineStore("auth", () => {
  // checking | unreachable | setup | locked | authenticated
  const status = ref("checking");
  const configured = ref(false);
  const authenticated = ref(false);
  const dialog = ref(initialDialog());
  // Why the session ended without the person asking (calvin-q4o8): "idle" (no
  // touch for 5 minutes) or "ended" (the server ended it, e.g. the screen slept).
  // The lock screen says so; the next sign-in clears it.
  const signedOutReason = ref(null);
  // What the server says this session is: "kiosk" (short, idle-limited), "device"
  // or null. The kiosk guard follows this, not the ?kiosk= id, because an
  // all-in-one kiosk or one behind a proxy has no id (calvin-q4o8).
  const sessionKind = ref(null);
  const idleSeconds = ref(null);
  // A touch that has been sent and not answered. Signing out waits for it, so its
  // late Set-Cookie cannot bring a signed-out session back.
  let touchInFlight = null;
  // When a sign-in last answered OK, whether the cookie then failed to stick,
  // and the success toast it put on the rail. All three let the 401 that
  // follows a "successful" sign-in be told apart from a later expiry (CLV-521).
  const signInAt = ref(0);
  const sessionLost = ref(false);
  const signInToastId = ref(null);

  const checking = computed(() => status.value === "checking");

  function applyStatus(data) {
    configured.value = Boolean(data?.configured);
    authenticated.value = Boolean(data?.authenticated);
    sessionKind.value = authenticated.value ? (data?.session ?? null) : null;
    idleSeconds.value = authenticated.value ? (data?.idleSeconds ?? null) : null;
    if (authenticated.value) signedOutReason.value = null;
    if (authenticated.value) status.value = "authenticated";
    else if (configured.value) status.value = "locked";
    else status.value = "setup";
  }

  async function fetchStatus() {
    try {
      const { data } = await api.get("/auth/status");
      applyStatus(data);
      return data;
    } catch (err) {
      logError("[auth]", "status check failed", err);
      status.value = "unreachable";
      return null;
    }
  }

  /**
   * A sign-in succeeded. The answer says what kind of session it created (a kiosk
   * session is idle-limited), which the kiosk guard needs right now: Settings only
   * asks the server at mount, before the password was typed. An answer without it
   * (an older server) is followed by a status check.
   */
  async function adoptSignIn(data) {
    configured.value = true;
    authenticated.value = true;
    signedOutReason.value = null;
    status.value = "authenticated";
    signInAt.value = Date.now();
    sessionLost.value = false;
    signInToastId.value = null;
    if (data?.session) {
      sessionKind.value = data.session;
      idleSeconds.value = data.idleSeconds ?? null;
    } else {
      // Only the kind is taken from the status; a sign-in that just worked is
      // never undone by what a status check says.
      try {
        const { data: status2 } = await api.get("/auth/status");
        if (status2?.authenticated && status2.session) {
          sessionKind.value = status2.session;
          idleSeconds.value = status2.idleSeconds ?? null;
        }
      } catch (err) {
        logError("[auth]", "could not read the session kind", err);
      }
    }
  }

  function forgetSignIn() {
    signInAt.value = 0;
    sessionLost.value = false;
    signInToastId.value = null;
  }

  /** Remember the success toast so a session that does not stick can replace it. */
  function noteSignInToast(id) {
    signInToastId.value = id ?? null;
  }

  function signInStillExpected() {
    return signInAt.value > 0 && Date.now() - signInAt.value <= SIGN_IN_GRACE_MS;
  }

  /**
   * The sign-in answered OK but the browser did not keep the cookie: say so
   * once, in the error tone, instead of a success toast and another prompt.
   */
  function noteSessionNotKept() {
    sessionLost.value = true;
    authenticated.value = false;
    status.value = configured.value ? "locked" : "setup";
    const notifications = useNotificationsStore();
    if (signInToastId.value !== null) {
      notifications.dismiss(signInToastId.value);
      signInToastId.value = null;
    }
    notifications.notify({
      severity: "error",
      eyebrow: "Sign-in",
      message: SESSION_NOT_KEPT_MESSAGE,
    });
  }

  async function setup(password, code) {
    let data;
    try {
      data = (await api.post("/auth/setup", withKiosk({ password, code })))?.data;
    } catch (err) {
      if (authErrorCode(err) === "already_configured") {
        configured.value = true;
        authenticated.value = false;
        status.value = "locked";
      }
      throw err;
    }
    await adoptSignIn(data);
  }

  /**
   * The one-time setup code, only when the server allows it (loopback). A kiosk
   * on the same machine shows it on its setup screen; anywhere else this
   * returns null and the screen says where to look instead.
   */
  async function fetchSetupCode() {
    try {
      const { data } = await api.get("/auth/setup-code");
      const code = typeof data?.code === "string" ? data.code.trim() : "";
      return code || null;
    } catch {
      return null;
    }
  }

  async function login(password) {
    let data;
    try {
      data = (await api.post("/auth/login", withKiosk({ password })))?.data;
    } catch (err) {
      if (authErrorCode(err) === "setup_required") {
        configured.value = false;
        authenticated.value = false;
        status.value = "setup";
      }
      throw err;
    }
    await adoptSignIn(data);
  }

  async function logout() {
    // Let a touch that is on its way finish first: its answer would otherwise set
    // the cookie again after this sign-out cleared it.
    if (touchInFlight) await touchInFlight.catch(() => {});
    try {
      await api.post("/auth/logout");
    } catch (err) {
      // The cookie is HttpOnly: the server is the source of truth, so clear the
      // local view anyway and let the next status check settle it.
      logError("[auth]", "logout failed; clearing local session", err);
    } finally {
      authenticated.value = false;
      status.value = configured.value ? "locked" : "setup";
      forgetSignIn();
    }
  }

  /** No touch for the idle limit: sign out and remember why. */
  async function signOutIdle() {
    // The reason first: the lock screen reads it the moment the session is gone.
    signedOutReason.value = "idle";
    await logout();
  }

  /** The server says the session is gone (screen slept, cookie lapsed). */
  function noteSessionEnded() {
    authenticated.value = false;
    status.value = configured.value ? "locked" : "setup";
    signedOutReason.value = "ended";
    forgetSignIn();
  }

  /** Keep this session alive. Resolves to whether it is still signed in. */
  async function touch() {
    const request = api
      .post("/auth/touch")
      .then(({ data }) => {
        if (data?.session) {
          sessionKind.value = data.session;
          idleSeconds.value = data.idleSeconds ?? null;
        }
        return Boolean(data?.authenticated);
      })
      .catch(err => {
        logError("[auth]", "touch failed", err);
        return true;
      });
    touchInFlight = request;
    try {
      return await request;
    } finally {
      if (touchInFlight === request) touchInFlight = null;
    }
  }

  async function changePassword(current, next) {
    await api.post("/auth/password", { current, new: next });
    authenticated.value = true;
    status.value = "authenticated";
  }

  /** Open the in-place dialog. Only one at a time; later 401s change nothing. */
  function requestSignIn({ action = CONTINUE_ACTION, mode = "signin" } = {}) {
    if (dialog.value.open) return;
    dialog.value = { open: true, mode, action };
  }

  function closeSignIn() {
    dialog.value = initialDialog();
  }

  function setDialogMode(mode) {
    dialog.value = { ...dialog.value, mode };
  }

  /** An admin route answered 401: flag the error and open the dialog in place. */
  function handleUnauthorized(error) {
    const response = error?.response;
    if (response?.status !== 401) return false;

    const code = authErrorCode(error);
    if (code !== "admin_required" && code !== "setup_required") return false;

    const url = String(error?.config?.url || "");
    // /api/auth/* 401s are form errors (setup, login, password) — §2 handles them.
    // API key management (CLV-32) has no form that reads a 401, so it opens the dialog.
    if (/(^|\/)auth\/(?!keys(\/|$|\?))/.test(url)) return false;

    // A sign-in that just answered OK and is then refused on an admin route did
    // not keep its cookie (CLV-521). Show the one error and swallow the rest of
    // the burst; a later retry after the grace still gets the normal prompt.
    if (code === "admin_required" && !dialog.value.open && signInStillExpected()) {
      error.adminRequired = true;
      if (!sessionLost.value) noteSessionNotKept();
      return true;
    }

    error.adminRequired = true;
    requestSignIn({
      action: actionForUrl(url),
      mode: code === "setup_required" ? "setup" : "signin",
    });
    return true;
  }

  return {
    status,
    configured,
    authenticated,
    checking,
    dialog,
    signedOutReason,
    sessionKind,
    idleSeconds,
    sessionLost,
    applyStatus,
    fetchStatus,
    setup,
    fetchSetupCode,
    login,
    logout,
    signOutIdle,
    noteSessionEnded,
    touch,
    changePassword,
    requestSignIn,
    closeSignIn,
    setDialogMode,
    noteSignInToast,
    handleUnauthorized,
  };
});
