import { defineStore } from "pinia";
import { ref } from "vue";
import { themeShape } from "../styles/themeShape";
import api from "../services/api";
import { logError } from "../utils/logger";

export const useThemesStore = defineStore("themes", () => {
  const selectedTheme = ref(null); // Currently selected theme ID
  // The shape fields (theme_api 3) of the theme shown on this screen: font,
  // textScale and corners, each null when the theme leaves it to the screen.
  // useTheme sets it when it applies a theme; font and size readers use it.
  const activeShape = ref(themeShape(null));

  /**
   * Get a specific theme by ID
   */
  // Callers asking for the same theme while a request is in flight share it
  // (calvin-hwjz); a settled or failed request is not kept.
  const inflight = new Map();
  const getTheme = themeId => {
    if (inflight.has(themeId)) return inflight.get(themeId);
    const request = (async () => {
      try {
        const response = await api.get(`/plugins/${themeId}`);
        return response.data;
      } catch (err) {
        logError("[ThemesStore]", `Failed to fetch theme ${themeId}:`, err);
        throw err;
      } finally {
        inflight.delete(themeId);
      }
    })();
    inflight.set(themeId, request);
    return request;
  };

  /**
   * Set the selected theme
   */
  const setSelectedTheme = themeId => {
    selectedTheme.value = themeId;
  };

  /** Record the shape of the applied theme (null: Calvin or no theme). */
  const setActiveTheme = theme => {
    activeShape.value = themeShape(theme);
  };

  return {
    selectedTheme,
    activeShape,
    getTheme,
    setSelectedTheme,
    setActiveTheme,
  };
});
