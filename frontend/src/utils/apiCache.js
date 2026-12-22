import { logError } from "@/utils/logger";

// The service worker's API caches, whatever their version or build (public/sw.js).
const API_CACHE_PREFIX = "calvin-api-";

// Kept across page loads: this browser has had an admin session whose end no page
// has seen yet. The session cookie is HttpOnly, so a new page can't tell by itself.
const SIGNED_IN_KEY = "calvin_was_signed_in";

export function wasSignedIn() {
  try {
    return globalThis.localStorage?.getItem(SIGNED_IN_KEY) === "1";
  } catch {
    // Storage disabled: only the page that was signed in knows.
    return false;
  }
}

export function rememberSignedIn(signedIn) {
  try {
    if (signedIn) globalThis.localStorage?.setItem(SIGNED_IN_KEY, "1");
    else globalThis.localStorage?.removeItem(SIGNED_IN_KEY);
  } catch {
    // Storage disabled: see wasSignedIn.
  }
}

/** Delete the API answers the service worker stored. Never rejects. */
export async function clearApiCache() {
  // Cache storage exists only on HTTPS or localhost, like the worker itself.
  if (typeof caches === "undefined") return;
  try {
    const names = await caches.keys();
    await Promise.all(
      names.filter(name => name.startsWith(API_CACHE_PREFIX)).map(name => caches.delete(name))
    );
  } catch (err) {
    logError("[cache]", "could not clear the stored API answers", err);
  }
}
