// URL of an image a service plugin serves through Calvin's cached image route
// (GET /api/plugins/{instance_id}/images/{image_id}?w=<width>; see
// docs/plugins/PLUGIN_INTERFACE.md, "Plugin images"). The plugin puts the id in
// its payload; the kiosk never talks to the plugin's own server, which may need
// a sign-in or sit behind a proxy.
import { API_BASE_URL } from "../services/api.js";

// The hero is at most about 640 CSS px wide; 1280 covers a 2x screen. The
// backend rounds any width up to its own buckets and caps it.
export const PLUGIN_IMAGE_WIDTH = 1280;

export function pluginImageUrl(instanceId, imageId, width = PLUGIN_IMAGE_WIDTH) {
  if (!instanceId || imageId == null || imageId === "") return "";
  const base = String(API_BASE_URL || "/api").replace(/\/$/, "");
  const id = encodeURIComponent(String(imageId));
  return `${base}/plugins/${encodeURIComponent(instanceId)}/images/${id}?w=${width}`;
}
