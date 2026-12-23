/**
 * What the browser keeps in localStorage of answers whose fields depend on who
 * asks. The copy outlives the session it was read in, so it holds only what a
 * signed-out screen gets from the same route.
 */

import { CACHE_PREFIX, clearCachedData } from "./cache";

// The kiosk list: an allow list. A new field stays out until it is added here.
const KIOSK_COPY_FIELDS = Object.freeze([
  "id",
  "hostname",
  "lastSeen",
  "lastAppliedVersion",
  "agentVersion",
  "agentUpdateStatus",
  "agentUpdateMessage",
  "agentUpdateRequested",
  "overrides",
  "viewport",
  "displayStack",
  "wifiPowerSave",
  "displayCheck",
  "agentHolds",
  "paired",
  "pairedAt",
  "agentPairs",
  "serverKey",
  "agentFailedVersion",
]);

// A screen's config answer: the server's presence keys (kiosk_view.py). A test
// keeps the two lists equal.
const CONFIG_PRESENCE_KEYS = Object.freeze([
  "screenHold",
  "screen_hold",
  "screenNow",
  "screen_now",
  "displayCheck",
  "display_check",
  "powerHold",
]);

const LIST_CACHE_KEY = "kiosks_list";
const CONFIG_CACHE_KEY_PREFIX = "config_";

const without = (object, keys) => {
  const copy = { ...object };
  for (const key of keys) delete copy[key];
  return copy;
};

function kioskRowCopy(row) {
  const copy = {};
  for (const field of KIOSK_COPY_FIELDS) {
    if (field in row) copy[field] = row[field];
  }
  if (copy.overrides) copy.overrides = without(copy.overrides, ["screenNow", "screen_now"]);
  // The page must not read a missing command as "no command".
  copy.presenceHidden = true;
  return copy;
}

export const kioskListCopy = rows => (rows || []).map(kioskRowCopy);

export const configCopy = config => without(config, CONFIG_PRESENCE_KEYS);

function copyFor(cacheKey) {
  if (cacheKey === LIST_CACHE_KEY) return kioskListCopy;
  if (cacheKey.startsWith(CONFIG_CACHE_KEY_PREFIX)) return configCopy;
  return null;
}

/** Bring every stored copy to the shape above, keeping its age. Run at app start. */
export function cleanOfflineCopies() {
  let storageKeys;
  try {
    storageKeys = Object.keys(window.localStorage);
  } catch {
    return; // Storage blocked: there is nothing to clean.
  }
  for (const storageKey of storageKeys) {
    if (!storageKey.startsWith(CACHE_PREFIX)) continue;
    const cacheKey = storageKey.slice(CACHE_PREFIX.length);
    const copy = copyFor(cacheKey);
    if (!copy) continue;
    try {
      const stored = JSON.parse(window.localStorage.getItem(storageKey));
      if (!stored || typeof stored !== "object") throw new Error("not a copy");
      window.localStorage.setItem(storageKey, JSON.stringify(copy(stored)));
    } catch {
      clearCachedData(cacheKey);
    }
  }
}
