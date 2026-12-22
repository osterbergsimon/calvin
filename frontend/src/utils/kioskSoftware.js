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

/** The server is changing its key and this screen still has to move to the new one. */
export function needsNewServerKey(kiosk) {
  return kiosk?.agentVersion != null && kiosk.serverKey === "previous";
}

// What update-kiosk.sh reports without naming a version. Any other failure names
// one, and the screen's agent skips a version that failed (last_failed_version).
const RETRIED_FAILURES =
  /^(Update (refused|stopped):|manifest fetch failed|updated to |already at |installed )/;

/** The screen skips the version that failed; only the next one can be installed. */
export function skipsFailedVersion(kiosk) {
  const message = updateMessage(kiosk);
  return (
    hasUpdateError(kiosk) &&
    !isUpdateBlocked(kiosk) &&
    message !== "" &&
    !RETRIED_FAILURES.test(message)
  );
}

/**
 * Why the last update failed, for the person at Settings: `{ text, command }`, the
 * command being what the install command has to end with. Null without a failure
 * to explain. The messages are update-kiosk.sh's.
 */
export function updateProblem(kiosk) {
  if (!hasUpdateError(kiosk) || kiosk.agentUpdateRequested || isUpdateBlocked(kiosk)) return null;
  const message = updateMessage(kiosk);
  if (message.includes("this screen trusts")) {
    if (trustsThisServer(kiosk)) return null;
    return {
      text: "This screen trusts another Calvin server's key, so it refused the update. Nothing was changed. If you reinstalled or moved this server, run the command from Add a screen on it again, ending with",
      command: "sudo bash -s -- --replace-key",
    };
  }
  if (message.includes("saved on this screen is damaged")) {
    if (trustsThisServer(kiosk)) return null;
    return {
      text: "The screen's saved server key is damaged or missing, so it refused the update. Nothing was changed. Run the command from Add a screen on it again.",
    };
  }
  if (message.includes("does not sign its updates")) {
    return { text: "This server doesn't sign its updates. Update the server, then try again." };
  }
  if (message.includes("could not save the server's key")) {
    return {
      text: "The screen couldn't save this server's key. Its card may be full or worn out. Nothing was changed.",
    };
  }
  if (message === "manifest fetch failed") {
    return { text: "The screen couldn't get the update from this server. Nothing was changed." };
  }
  if (!skipsFailedVersion(kiosk)) return message ? { text: message } : null;
  let reason = `The screen couldn't install the new version (${message}).`;
  if (message.startsWith("rolled back")) {
    reason = "The new version didn't start properly, so the screen went back to the one it had.";
  } else if (message.includes("self-check failed")) {
    reason = "The screen couldn't check the new version, so it kept the one it has.";
  }
  return {
    text: `${reason} It won't try this version again. Update it to the next version from here, or run the command from Add a screen on it now.`,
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
  return wanted && !isUpdateBlocked(kiosk) && !isUpdateRefused(kiosk);
}

/** Kiosks that can actually be updated to `availableVersion` right now. */
export function kiosksBehind(kiosks, availableVersion) {
  return kiosks.filter(k => canUpdate(k, availableVersion));
}

/** Kiosks that refused this server's key and still run another version. */
export function kiosksRefused(kiosks, availableVersion) {
  return kiosks.filter(k => isVersionBehind(k, availableVersion) && isUpdateRefused(k));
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
