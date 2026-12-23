import { logError } from "@/utils/logger";

// The service worker's API caches, whatever their version or build (public/sw.js).
const API_CACHE_PREFIX = "calvin-api-";

// Kept across page loads: this browser has had an admin session and the clear due at
// its end is not done yet. The session cookie is HttpOnly, so a new page can't tell by
// itself. The value differs per write, so a clear for one session leaves the mark of a
// newer one alone.
const SIGNED_IN_KEY = "calvin_was_signed_in";

/** The mark of the last session, or null when no clear is due. */
export function signedInMark() {
  try {
    return globalThis.localStorage?.getItem(SIGNED_IN_KEY) ?? null;
  } catch {
    // Storage disabled: only the page that was signed in knows.
    return null;
  }
}

/** Write a new mark and return it. */
export function rememberSignedIn() {
  // Not crypto.randomUUID: it is missing on plain HTTP, where Calvin often runs.
  const mark = `${Date.now()}-${Math.random()}`;
  try {
    globalThis.localStorage?.setItem(SIGNED_IN_KEY, mark);
  } catch {
    // Storage disabled: see signedInMark.
  }
  return mark;
}

/** Remove the mark, unless a newer sign-in has replaced it. */
export function forgetSignedIn(mark) {
  if (mark === null || signedInMark() !== mark) return;
  try {
    globalThis.localStorage?.removeItem(SIGNED_IN_KEY);
  } catch {
    // Storage disabled: see signedInMark.
  }
}

/** Delete the API answers the service worker stored. Resolves to whether they are gone. */
export async function clearApiCache() {
  // Cache storage exists only on HTTPS or localhost, like the worker itself.
  if (typeof caches === "undefined") return true;
  try {
    const names = await caches.keys();
    await Promise.all(
      names.filter(name => name.startsWith(API_CACHE_PREFIX)).map(name => caches.delete(name))
    );
    return true;
  } catch (err) {
    logError("[cache]", "could not clear the stored API answers", err);
    return false;
  }
}
