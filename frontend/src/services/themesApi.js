/** Themes made here, saved as a file and added from a file (calvin-dugi). */
import api, { LONG_REQUEST_TIMEOUT, API_BASE_URL } from "./api";

export async function saveCustomTheme(id, body) {
  const response = id
    ? await api.put(`/themes/custom/${encodeURIComponent(id)}`, body)
    : await api.post("/themes/custom", body);
  return response.data.theme;
}

export async function installThemeFile(file, onClash) {
  const form = new FormData();
  form.append("file", file);
  if (onClash) form.append("on_clash", onClash);
  const response = await api.post("/themes/install", form, { timeout: LONG_REQUEST_TIMEOUT });
  return response.data.theme;
}

export const themeExportUrl = id => `${API_BASE_URL}/themes/${encodeURIComponent(id)}/export`;
