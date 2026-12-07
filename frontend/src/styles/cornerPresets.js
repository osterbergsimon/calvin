// Corner presets a theme may pick (theme_api 3, calvin-dugi.1). Each is a set of
// the three radius roles; `soft` is theme.css's own values, so it changes
// nothing. The backend's CORNER_PRESETS lists the same ids (a test keeps them in
// step) and the contract refuses any other value.
//
// Every preset stays inside the limits the layout already assumes
// (cornerPresets.spec.js pins them):
//   - control: at most half the smallest control it rounds, the 22px region
//     header rail at the X-Small size (and the 40px clock bar chip), so a
//     control never turns into a pill and the clock bar's fit pass, which
//     measures text boxes, sees the same room;
//   - card: at most a list row's inline padding (--gap-4, 16px), so no row's
//     text runs into its curve;
//   - panel: at most a dialog's padding (--gap-5, 20px), for the same reason at
//     800x480, where dialogs fill the screen.
export const CORNER_PRESETS = {
  sharp: { control: "0.125rem", card: "0.25rem", panel: "0.375rem" },
  soft: { control: "0.5rem", card: "0.75rem", panel: "1rem" },
  round: { control: "0.625rem", card: "1rem", panel: "1.25rem" },
};

export const DEFAULT_CORNERS = "soft";

// The limits above, in px at a 16px root.
export const CORNER_LIMITS_PX = { control: 11, card: 16, panel: 20 };

export const isCornerPreset = id => Object.prototype.hasOwnProperty.call(CORNER_PRESETS, id);

// The radius roles a preset sets on <html>; unknown ids get none (theme.css wins).
export function cornerVars(id) {
  if (!isCornerPreset(id)) return {};
  const { control, card, panel } = CORNER_PRESETS[id];
  return { "--radius-control": control, "--radius-card": card, "--radius-panel": panel };
}
