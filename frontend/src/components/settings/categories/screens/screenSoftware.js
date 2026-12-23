import {
  displayStackLabel,
  hasUpdateError,
  isUpdateBlocked,
  isUpdateRefused,
  isVersionBehind,
  needsNewServerKey,
  offersUpdate,
  shortVersion,
  trustsOtherServer,
  wasUpdateRefused,
} from "@/utils/kioskSoftware";

export function showUpdateButton(k, availableVersion) {
  return offersUpdate(k, availableVersion);
}

export function softwareTone(k) {
  if (isUpdateBlocked(k)) return "warn";
  if (hasUpdateError(k)) return "err";
  if (trustsOtherServer(k)) return "warn";
  return "neutral";
}

export function softwareLine(k, availableVersion, { stack = true } = {}) {
  if (k?.agentVersion == null) return "";
  // What the kiosk actually runs, beside the agent version (calvin-2ibz). A
  // screen's own page shows the stack in its header tag instead, except on a
  // phone's focused section page, where the header is hidden and this row is
  // the stack's only readout; each view names it once (CLV-522).
  const lead = stack ? `${displayStackLabel(k)} · ` : "";
  const tone = softwareTone(k);
  if (k.agentUpdateRequested) return `${lead}Updating to ${shortVersion(availableVersion)}…`;
  if (isUpdateBlocked(k)) {
    return `${lead}Kiosk software ${shortVersion(k.agentVersion)} · update needs a newer OS`;
  }
  if (isUpdateRefused(k) || wasUpdateRefused(k)) {
    return `${lead}Kiosk software ${shortVersion(k.agentVersion)} · update refused, kept this version`;
  }
  if (tone === "err") {
    return `${lead}Kiosk software ${shortVersion(k.agentVersion)} · last update failed, kept this version`;
  }
  if (trustsOtherServer(k)) {
    return `${lead}Kiosk software ${shortVersion(k.agentVersion)} · trusts another server's key`;
  }
  if (availableVersion == null) {
    return `${lead}Kiosk software ${shortVersion(k.agentVersion)}`;
  }
  if (!isVersionBehind(k, availableVersion)) {
    if (needsNewServerKey(k)) {
      return `${lead}Kiosk software ${shortVersion(k.agentVersion)} · update to get this server's new key`;
    }
    return `${lead}Kiosk software ${shortVersion(k.agentVersion)} · up to date`;
  }
  return `${lead}Kiosk software ${shortVersion(k.agentVersion)} · ${shortVersion(availableVersion)} available`;
}
