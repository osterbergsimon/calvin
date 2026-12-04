// A 429's wait, as the server names it and as a person reads it.
export function retryAfterSeconds(err) {
  const headers = err?.response?.headers;
  const raw = headers?.["retry-after"] ?? headers?.get?.("retry-after");
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

export function formatWait(seconds) {
  if (seconds == null) return "a minute";
  if (seconds <= 60) return `${Math.ceil(seconds)} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}
