// Presence facts about a screen, read against the page's clock tick (`now`, ms).
// The page owns how long a silent screen still counts as online (`windowMs`).
export function isOnline(k, now, windowMs) {
  if (!k.lastSeen) return false;
  return now - Date.parse(k.lastSeen) < windowMs;
}

export function relativeTime(iso, now) {
  if (!iso) return "never";
  const secs = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.round(secs / 3600)}h ago`;
  return `${Math.round(secs / 86400)}d ago`;
}

export function isToday(isoText, now) {
  if (!isoText) return false;
  return new Date(isoText).toDateString() === new Date(now).toDateString();
}

// The screens seen this week; the pairing copy and its confirm count these.
export function recentKiosks(kiosks, now) {
  return kiosks.filter(k => k.lastSeen && now - Date.parse(k.lastSeen) <= 7 * 24 * 3600 * 1000);
}
