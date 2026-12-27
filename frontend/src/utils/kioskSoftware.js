/**
 * Kiosk software (agent bundle) helpers shared by the Kiosks summary row and
 * the System › Updates pointer (CLV-19).
 */

/** The agent's last update failed (the updater's status starts with "error"). */
export function hasUpdateError(kiosk) {
  return (
    typeof kiosk?.agentUpdateStatus === "string" && kiosk.agentUpdateStatus.startsWith("error")
  );
}

/**
 * The failure was the kiosk's OS/Python being too old, so retrying cannot
 * succeed. Rollbacks and other errors are not blocked — they can be retried.
 */
export function isUpdateBlocked(kiosk) {
  return (
    hasUpdateError(kiosk) &&
    typeof kiosk?.agentUpdateMessage === "string" &&
    kiosk.agentUpdateMessage.toLowerCase().includes("python")
  );
}

const updateMessage = kiosk =>
  typeof kiosk?.agentUpdateMessage === "string" ? kiosk.agentUpdateMessage : "";

/** The screen trusts the key this server signs with, now or until a key change ends. */
const trustsThisServer = kiosk => ["current", "previous"].includes(kiosk?.serverKey);

/** The screen saved the key of another server, so it refuses what this one signs. */
export function trustsOtherServer(kiosk) {
  return kiosk?.agentVersion != null && kiosk.serverKey === "other";
}

/**
 * The screen refused this server's key. Trying again cannot help: someone has to
 * run the install command on it. An old refusal does not count once the screen
 * trusts this server again.
 */
export function isUpdateRefused(kiosk) {
  return (
    hasUpdateError(kiosk) &&
    !trustsThisServer(kiosk) &&
    /this screen trusts|saved on this screen is damaged/.test(updateMessage(kiosk))
  );
}

/** The updater turned the update down; another try may still work. */
export function wasUpdateRefused(kiosk) {
  return hasUpdateError(kiosk) && updateMessage(kiosk).startsWith("Update refused:");
}

/** The server is changing its key and this screen still has to move to the new one. */
export function needsNewServerKey(kiosk) {
  return kiosk?.agentVersion != null && kiosk.serverKey === "previous";
}

// Settings has its own words for everything update-kiosk.sh reports, and a neutral
// sentence for the rest: the reported text itself is never shown.

// Failures of one version, which the screen's agent then skips (last_failed_version).
const VERSION_FAILURES = [
  [
    /^rolled back/,
    "The new version didn't start properly, so the screen went back to the one it had.",
  ],
  [/self-check failed$/, "The screen couldn't check the new version, so it kept the one it has."],
  [/^download failed:/, "The screen couldn't download all of the new version."],
  [
    /^checksum mismatch:/,
    "A file of the new version didn't arrive as this server listed it, so the screen kept the version it has.",
  ],
  [
    /^(py_compile failed|syntax check failed:)/,
    "A file of the new version didn't pass the screen's check, so it kept the version it has.",
  ],
  [
    /^(not a bundle file:|file name not allowed:|target path not allowed:|restart unit not allowed:|mode \S+ not allowed)/,
    "The new version has something this screen doesn't accept, so it kept the version it has.",
  ],
];

const CHECK_DID_NOT_RUN =
  "The screen couldn't check the update, so it refused it. Nothing was changed. Try again; if it keeps happening, restart the screen.";
const PASSING_FAILURES = [
  [
    /does not sign its updates/,
    "This server doesn't sign its updates. Update the server, then try again.",
  ],
  [
    /could not save the server's key/,
    "The screen couldn't save this server's key. Its card may be full or worn out. Nothing was changed.",
  ],
  [
    /signature does not match the key the server names/,
    "The update from this server was damaged or changed on the way, so the screen refused it. Nothing was changed. Try again; if it keeps happening, restart the Calvin server.",
  ],
  [
    /the server's answer could not be read/,
    "The screen couldn't read this server's answer, so it refused the update. Nothing was changed. Try again; if it keeps happening, restart the Calvin server.",
  ],
  [/the signature check (could not run|gave no answer)/, CHECK_DID_NOT_RUN],
  [
    /^manifest fetch failed$/,
    "The screen couldn't get the update from this server. Nothing was changed.",
  ],
];

const wordsFor = (list, message) => list.find(([pattern]) => pattern.test(message))?.[1] ?? null;

/**
 * Does the screen skip `availableVersion` because it failed there before? The agent
 * names the version that failed ("none" without one). An older agent does not: its
 * screen then counts as skipping, since the version that failed is usually the one
 * on offer.
 */
export function skipsVersion(kiosk, availableVersion) {
  if (!isVersionBehind(kiosk, availableVersion) || !failedForOneVersion(kiosk)) return false;
  return skipIsAGuess(kiosk) || kiosk.agentFailedVersion === availableVersion;
}

/** The last failure was one version's own, so the next try is another version. */
export function failedForOneVersion(kiosk) {
  if (!hasUpdateError(kiosk) || isUpdateBlocked(kiosk)) return false;
  if (kiosk.agentFailedVersion != null) return kiosk.agentFailedVersion !== "none";
  return wordsFor(VERSION_FAILURES, updateMessage(kiosk)) !== null;
}

/** The older agent of a screen that skips a version cannot say which one it was. */
const skipIsAGuess = kiosk => kiosk.agentFailedVersion == null;

const REPLACE_KEY = {
  command: "sudo bash -s -- --replace-key",
  after:
    "and run it on this screen. If you didn't, don't replace the key: find out why it changed first.",
};
const REPLACE_KEY_STEP =
  'If you reinstalled or moved this server, or changed its key, copy the command from Add a screen, replace "sudo bash" at its end with';

function versionFailure(kiosk, availableVersion) {
  const reason =
    wordsFor(VERSION_FAILURES, updateMessage(kiosk)) ??
    "The screen couldn't install the new version.";
  const install = "run the command from Add a screen on it now.";
  if (!skipsVersion(kiosk, availableVersion)) {
    const next = isVersionBehind(kiosk, availableVersion)
      ? " There is a newer version now, so you can update it again."
      : "";
    return `${reason}${next}`;
  }
  if (skipIsAGuess(kiosk)) {
    return `${reason} It won't try that version again. Update works only once this server has a newer version than the one that failed. Or ${install}`;
  }
  return `${reason} It won't try this version again. You can update it from here once this server has a newer version, or ${install}`;
}

/**
 * What stands between this screen and its next update, for the person at Settings:
 * `{ tone, text, command, after }`, the command being what the install command has
 * to end with. Null when there is nothing to explain.
 */
export function updateProblem(kiosk, availableVersion = null) {
  if (kiosk?.agentUpdateRequested || isUpdateBlocked(kiosk)) return null;
  const message = updateMessage(kiosk);
  const refused = isUpdateRefused(kiosk);
  if (refused && message.includes("saved on this screen is damaged")) {
    return {
      tone: "err",
      text: "The screen's saved server key is damaged or missing, so it refused the update. Nothing was changed. Run the command from Add a screen on it again.",
    };
  }
  if (refused) {
    return {
      tone: "err",
      text: `This screen trusts another Calvin server's key, so it refused the update. Nothing was changed. ${REPLACE_KEY_STEP}`,
      ...REPLACE_KEY,
    };
  }
  if (trustsOtherServer(kiosk)) {
    return {
      tone: "warn",
      text: `This screen trusts another Calvin server's key, so it will refuse this server's updates. ${REPLACE_KEY_STEP}`,
      ...REPLACE_KEY,
    };
  }
  if (!hasUpdateError(kiosk)) return null;
  // Refused for a key, but it trusts this server now: nothing left to explain.
  if (/this screen trusts|saved on this screen is damaged/.test(message)) return null;
  const passing = wordsFor(PASSING_FAILURES, message);
  if (passing) return { tone: "err", text: passing };
  if (failedForOneVersion(kiosk)) {
    return { tone: "err", text: versionFailure(kiosk, availableVersion) };
  }
  return {
    tone: "err",
    text: "The last update didn't work. Try again; if it keeps happening, restart the screen.",
  };
}

/** The kiosk runs an agent version different from the available bundle. */
export function isVersionBehind(kiosk, availableVersion) {
  return (
    availableVersion != null &&
    kiosk?.agentVersion != null &&
    kiosk.agentVersion !== availableVersion
  );
}

/** An update of this kiosk to `availableVersion` can work right now. */
export function canUpdate(kiosk, availableVersion) {
  const wanted =
    isVersionBehind(kiosk, availableVersion) ||
    (availableVersion != null && needsNewServerKey(kiosk));
  return (
    wanted &&
    !isUpdateBlocked(kiosk) &&
    !isUpdateRefused(kiosk) &&
    !trustsOtherServer(kiosk) &&
    !skipsVersion(kiosk, availableVersion)
  );
}

/**
 * Offer Update on the screen's own page. Also to a screen whose older agent cannot
 * say which version failed: a newer one may be out, and the note beside it says so.
 */
export function offersUpdate(kiosk, availableVersion) {
  return (
    canUpdate(kiosk, availableVersion) ||
    (skipsVersion(kiosk, availableVersion) &&
      skipIsAGuess(kiosk) &&
      !isUpdateRefused(kiosk) &&
      !trustsOtherServer(kiosk))
  );
}

/** Kiosks that can actually be updated to `availableVersion` right now. */
export function kiosksBehind(kiosks, availableVersion) {
  return kiosks.filter(k => canUpdate(k, availableVersion));
}

/** Kiosks that refused this server's key and still run another version. */
export function kiosksRefused(kiosks, availableVersion) {
  return kiosks.filter(k => isVersionBehind(k, availableVersion) && isUpdateRefused(k));
}

/** Kiosks that trust another server's key and have not refused an update for it. */
export function kiosksTrustingOther(kiosks) {
  return kiosks.filter(k => trustsOtherServer(k) && !isUpdateBlocked(k) && !isUpdateRefused(k));
}

/** Kiosks left out because `availableVersion` failed there. */
export function kiosksSkipping(kiosks, availableVersion) {
  return kiosks.filter(
    k => skipsVersion(k, availableVersion) && !isUpdateRefused(k) && !trustsOtherServer(k)
  );
}

/** Kiosks whose old OS blocks the available bundle. */
export function kiosksBlocked(kiosks, availableVersion) {
  return kiosks.filter(k => isVersionBehind(k, availableVersion) && isUpdateBlocked(k));
}

/** Versions are commit hashes; show the first seven characters. */
export function shortVersion(version) {
  return version == null ? "" : String(version).slice(0, 7);
}

/**
 * The display stacks the kiosk agent can report (calvin-2ibz). Repeated in
 * backend/app/services/kiosk_registry.py and
 * deploy/kiosk-agent/calvin_display_agent.py; keep all three in step.
 */
export const DISPLAY_STACKS = ["x11", "wayland", "cog"];

/** What the screen runs, or "unknown" when an older agent sends no stack. */
export function displayStackLabel(kiosk) {
  const stack = kiosk?.displayStack;
  return DISPLAY_STACKS.includes(stack) ? stack : "unknown";
}

/** "cog · agent 1ed916a" — the stack beside the agent version. Empty without an agent. */
export function displayStackReadout(kiosk) {
  if (kiosk?.agentVersion == null) return "";
  return `${displayStackLabel(kiosk)} · agent ${shortVersion(kiosk.agentVersion)}`;
}
