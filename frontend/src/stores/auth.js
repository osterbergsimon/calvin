import { defineStore } from "pinia";
import { computed, ref } from "vue";
import api from "@/services/api";
import { clearApiCache, forgetSignedIn, rememberSignedIn, signedInMark } from "@/utils/apiCache";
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

// The sign-in answered OK but the server's next status read has no session:
// the browser did not keep the cookie (CLV-521). The same admin_required 401
// also means an expired or revoked session, so only that status read can tell
// the two apart; a 401 alone must keep opening the normal sign-in prompt.
const SESSION_NOT_KEPT_MESSAGE =
  "Calvin couldn't keep you signed in. This page and Calvin may be on different addresses, or your browser is blocking cookies. Open Calvin at its own address, allow cookies for it, and try again.";

// The status read that confirms a sign-in gets one more try, with longer than
// the shared client's default to answer.
const STATUS_RETRY_TIMEOUT = 20000;

async function readNewSession(onSlow) {
  try {
    return (await api.get("/auth/status"))?.data;
  } catch (err) {
    logError("[auth]", "status read after sign-in failed; retrying once", err);
    onSlow?.(true);
    try {
      return (await api.get("/auth/status", { timeout: STATUS_RETRY_TIMEOUT }))?.data;
    } finally {
      onSlow?.(false);
    }
  }
}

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
  // The marks from before a touch that was answered "no session".
  let touchRefused = null;

  // The status read that confirms a sign-in is on its retry: the forms say Calvin
  // is slow to answer instead of sitting on "Signing in…" for half a minute.
  const confirmSlow = ref(false);
  // The rail message for a cookie the browser did not keep: one at a time.
  let cookieLossId = null;

  // The API answers the browser stored go when a session ends. What is still due is
  // kept as a mark per session, in this page and in localStorage for the other tabs
  // and later pages. A sign-in, a signed-in status read, an answered touch and a
  // password change write a new mark. It goes only when all three hold: the server
  // said that the session is over, the clear succeeded, and no newer mark was written
  // since the server was asked. Until then the next signed-out status read clears again.
  let markHere = null;
  const marks = () => ({ here: markHere, stored: signedInMark() });
  const isDue = ({ here, stored }) => here !== null || stored !== null;

  function noteSignedIn() {
    markHere = rememberSignedIn();
  }

  /**
   * Clear for a session that ended. `asked` holds the marks from before the request
   * whose answer said so; null when the server did not say it, which keeps the marks.
   */
  async function clearForEndedSession(asked) {
    if (!(await clearApiCache()) || !asked) return;
    if (markHere === asked.here) markHere = null;
    forgetSignedIn(asked.stored);
  }

  /** The server said whether this browser has a session. */
  async function applySession(signedIn, asked) {
    const due = authenticated.value || isDue(marks());
    authenticated.value = signedIn;
    if (signedIn) noteSignedIn();
    else if (due) await clearForEndedSession(asked);
  }

  // A 401 can answer a request sent before the last sign-in, so it proves no end and
  // keeps the marks. Only the first one per mark clears: a page that polls an admin
  // route must not delete the public offline copies each time.
  let clearedOn401 = null;
  async function clearOnceOn401() {
    const now = marks();
    if (!authenticated.value && !isDue(now)) return;
    const key = `${now.here}|${now.stored}`;
    if (clearedOn401 === key) return;
    clearedOn401 = key;
    if (!(await clearApiCache()) && clearedOn401 === key) clearedOn401 = null;
  }

  const checking = computed(() => status.value === "checking");

  function dismissCookieLoss() {
    if (cookieLossId === null) return;
    useNotificationsStore().dismiss(cookieLossId);
    cookieLossId = null;
  }

  /** `asked`: the marks from before the status read; null for a status not read. */
  function applyStatus(data, asked = null) {
    configured.value = Boolean(data?.configured);
    applySession(Boolean(data?.authenticated), asked);
    sessionKind.value = authenticated.value ? (data?.session ?? null) : null;
    idleSeconds.value = authenticated.value ? (data?.idleSeconds ?? null) : null;
    if (authenticated.value) signedOutReason.value = null;
    if (authenticated.value) status.value = "authenticated";
    else if (configured.value) status.value = "locked";
    else status.value = "setup";
  }

  async function fetchStatus() {
    const asked = marks();
    try {
      const { data } = await api.get("/auth/status");
      applyStatus(data, asked);
      return data;
    } catch (err) {
      logError("[auth]", "status check failed", err);
      status.value = "unreachable";
      return null;
    }
  }

  /**
   * A sign-in answered OK. Did this browser keep the cookie it set? Only the
   * server can say: an admin_required 401 also means an expired or revoked
   * session, so it must keep opening the normal prompt (CLV-521). A status read
   * that is never answered proves nothing either way, so it throws and the forms
   * say Calvin couldn't be reached.
   *
   * Nothing says "signed in" until that read has answered: Settings mounts its
   * admin sections on ``authenticated``, and their 401s would open a second
   * sign-in prompt over the cookie-loss error (CLV-526).
   */
  async function confirmSignIn(signIn) {
    // Before the read: a page closed, or a read never answered, must not lose it.
    noteSignedIn();
    const asked = marks();
    let read;
    try {
      read = await readNewSession(slow => (confirmSlow.value = slow));
    } catch (err) {
      logError("[auth]", "could not confirm the new session", err);
      // The password was accepted, so one exists now: first-run setup is over.
      configured.value = true;
      if (status.value === "setup") status.value = "locked";
      // Not the request's own error: the forms would read a response on it as a
      // refused sign-in.
      const unconfirmed = new Error("Sign-in unconfirmed: no status read answered", { cause: err });
      // The forms tell this apart from a refused password: the sign-in went through.
      unconfirmed.signInUnconfirmed = true;
      throw unconfirmed;
    }
    configured.value = true;
    signedOutReason.value = null;

    if (read?.authenticated === false) {
      applySession(false, asked);
      sessionKind.value = null;
      idleSeconds.value = null;
      status.value = "locked";
      // A repeat replaces the message instead of stacking another under it.
      dismissCookieLoss();
      cookieLossId = useNotificationsStore().notify({
        severity: "error",
        eyebrow: "Sign-in",
        message: SESSION_NOT_KEPT_MESSAGE,
      });
      return false;
    }

    // The session kind (a kiosk session is idle-limited) is what the kiosk guard
    // needs right now: Settings only asks the server at mount, before the
    // password was typed. The sign-in answer fills in for a read that names none.
    const session = read?.session ? read : signIn;
    if (session?.session) {
      sessionKind.value = session.session;
      idleSeconds.value = session.idleSeconds ?? null;
    }
    applySession(true);
    status.value = "authenticated";
    // The cookie is kept after all: the earlier warning is no longer true.
    dismissCookieLoss();
    return true;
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
    return confirmSignIn(data);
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
    const asked = marks();
    let data;
    try {
      data = (await api.post("/auth/login", withKiosk({ password })))?.data;
    } catch (err) {
      if (authErrorCode(err) === "setup_required") {
        configured.value = false;
        applySession(false, asked);
        status.value = "setup";
      }
      throw err;
    }
    return confirmSignIn(data);
  }

  async function logout() {
    // Let a touch that is on its way finish first: its answer would otherwise set
    // the cookie again after this sign-out cleared it.
    if (touchInFlight) await touchInFlight.catch(() => {});
    let asked = marks();
    try {
      await api.post("/auth/logout");
    } catch (err) {
      // The cookie is HttpOnly: the server is the source of truth, so clear the
      // local view anyway and let the next status check settle it. The session may
      // live on, so its marks stay.
      logError("[auth]", "logout failed; clearing local session", err);
      asked = null;
    }
    const cleared = applySession(false, asked);
    status.value = configured.value ? "locked" : "setup";
    await cleared;
  }

  /** No touch for the idle limit: sign out and remember why. */
  async function signOutIdle() {
    // The reason first: the lock screen reads it the moment the session is gone.
    signedOutReason.value = "idle";
    await logout();
  }

  /** The server says the session is gone (screen slept, cookie lapsed). */
  function noteSessionEnded() {
    // After a status read that said so, the clear has been started already.
    if (authenticated.value) applySession(false, touchRefused);
    touchRefused = null;
    status.value = configured.value ? "locked" : "setup";
    signedOutReason.value = "ended";
  }

  /** Keep this session alive. Resolves to whether it is still signed in. */
  async function touch() {
    const asked = marks();
    const request = api
      .post("/auth/touch")
      .then(({ data }) => {
        // The answer renewed the cookie, also when another tab signed out meanwhile.
        if (data?.authenticated) noteSignedIn();
        else touchRefused = asked;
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
    applySession(true);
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

    // `authenticated` stays as it is: a status read settles that. A browser that
    // never signed in keeps its copies.
    clearOnceOn401();

    const url = String(error?.config?.url || "");
    // /api/auth/* 401s are form errors (setup, login, password) — §2 handles them.
    // API key management (CLV-32) has no form that reads a 401, so it opens the dialog.
    if (/(^|\/)auth\/(?!keys(\/|$|\?))/.test(url)) return false;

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
    confirmSlow,
    dialog,
    signedOutReason,
    sessionKind,
    idleSeconds,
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
    handleUnauthorized,
  };
});
