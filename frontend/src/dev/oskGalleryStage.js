// Dev-only: the stage shared by the gallery pages that show the real on-screen
// keyboard. The keyboard and the floating surfaces teleport to <body>, so the
// theme goes on the root.
import { OSK_MODE_STORAGE_KEY } from "@/composables/useOnScreenKeyboard";
import { galleryTheme } from "./galleryThemes.js";

export const setupOskGalleryStage = params => {
  const preset = galleryTheme(
    "calvin",
    params.get("mode") ??
      params.get("theme") ??
      (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
  );
  for (const [key, value] of Object.entries(preset.vars)) {
    document.documentElement.style.setProperty(key, value);
  }
  document.documentElement.classList.toggle("dark", preset.dark);
  window.localStorage.setItem(OSK_MODE_STORAGE_KEY, "on");
  // No slide-in, so a shot cannot catch the keyboard half way up.
  document.documentElement.classList.add("osk-gallery-still");
};

// Waits for what the next step needs to be on the page, however slow the
// runner, and fails loudly if it never comes.
export const waitFor = (find, what) =>
  new Promise((resolve, reject) => {
    const deadline = performance.now() + 5000;
    const look = () => {
      const found = find();
      if (found) resolve(found);
      else if (performance.now() > deadline) reject(new Error(`osk gallery: no ${what}`));
      else requestAnimationFrame(look);
    };
    look();
  });
