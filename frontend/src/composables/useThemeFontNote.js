// The note under Settings' Font row when the screen's theme sets its own font
// (theme_api 3, calvin-dugi.1). The precedence is: a screen's own Font, then
// the theme's font, then the household Font (the Default screen's). Without a
// note the row would name a font the screen is not showing, and picking one on
// the Default screen would change nothing visible.
import { computed, ref, unref, watch } from "vue";
import { useThemesStore } from "@/stores/themes";
import { themeShape } from "@/styles/themeShape";

const fontLabel = id => id.charAt(0).toUpperCase() + id.slice(1);

// A config round-trip can turn Python's None into the string "None".
const realThemeId = id => (id == null || id === "" || id === "None" || id === "null" ? null : id);

/**
 * The note's text, or "" when there is nothing to say.
 * @param {{ theme: object|null, scope: "default"|"screen", overridden?: boolean }} args
 */
export function themeFontNote({ theme, scope, overridden = false }) {
  const font = themeShape(theme).font;
  if (!font) return "";
  const lead = `${theme.name || theme.id} sets its own font, ${fontLabel(font)}.`;
  if (scope === "default") return `${lead} This Font is for themes without one.`;
  // A screen with its own Font shows that font, which the row already names.
  if (overridden) return "";
  return `${lead} Pick a Font here to use another on this screen.`;
}

/**
 * @param {import("vue").Ref<string|null>} themeId the screen's selected theme
 * @param {{ scope: "default"|"screen", overridden?: import("vue").Ref<boolean>|boolean }} options
 */
export function useThemeFontNote(themeId, { scope, overridden = false } = {}) {
  const themesStore = useThemesStore();
  const theme = ref(null);
  let request = 0;

  watch(
    () => realThemeId(unref(themeId)),
    async id => {
      const current = ++request;
      if (!id) {
        theme.value = null;
        return;
      }
      try {
        const answer = await themesStore.getTheme(id);
        if (current === request) theme.value = answer ?? null;
      } catch {
        // getTheme logs; an unreadable theme simply gets no note.
        if (current === request) theme.value = null;
      }
    },
    { immediate: true }
  );

  return computed(() =>
    themeFontNote({ theme: theme.value, scope, overridden: unref(overridden) })
  );
}
