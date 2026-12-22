// Dev-only helpers for the CLV-621 mock-ups.
const params = new URLSearchParams(window.location.search);

export const mockParams = params;
export const mockMode =
  params.get("mode") ??
  params.get("theme") ??
  (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light");

/** The 800px wall panel, or a 1280px screen. */
export const mockIsWall = window.innerWidth < 1000;

/** Tell design-shots the page has rendered: fonts in, and a moment for layout. */
export async function mockReady() {
  await document.fonts.ready;
  await new Promise(done => setTimeout(done, 400));
  document.body.setAttribute("data-gallery-ready", "");
}
