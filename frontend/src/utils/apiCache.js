import { logError } from "@/utils/logger";

// The service worker's API caches, whatever their version or build (public/sw.js).
const API_CACHE_PREFIX = "calvin-api-";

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
