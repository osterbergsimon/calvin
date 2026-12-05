// The lines a screen page says after it saves. Where a change is applied decides
// the wait we promise: the kiosk display agent polls its merged config every
// 60 s (DEFAULT_REFRESH_SECONDS in deploy/kiosk-agent); the dashboard page polls
// every 30 s (configPollInterval) and applies its own rows itself. Keep one
// phrase per path.
export const OFFLINE_COPY = "Saved. Changes apply when this screen reconnects.";
export const APPLIED_BY_AGENT = "Saved. This screen updates within a minute.";
export const APPLIED_BY_PAGE = "Saved. This screen updates within 30 seconds.";
