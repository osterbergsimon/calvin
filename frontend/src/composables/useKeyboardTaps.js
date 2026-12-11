/**
 * Taps on the on-screen keyboard are not "outside" a floating surface: typing
 * there is typing in the surface's field. The floating Keyboard button counts
 * as the keyboard, as it brings the keyboard back for that field.
 */

// The path is fixed at dispatch, so it holds even if the key is redrawn by its
// own tap.
export const isKeyboardTap = event =>
  event
    .composedPath()
    .some(el => el.classList?.contains("calvin-osk") || el.classList?.contains("osk-open"));

/**
 * The Hide key removes the keyboard before the rest of its tap, which then lands
 * on the page, a control or the trigger. While started, swallow that click
 * before any of them sees it, and keep WebKit's compatibility mousedown from
 * taking focus off the field (the Keyboard button goes with the focus).
 */
export function createHideClickGuard() {
  let pressedKeyboard = false;
  const onPointerDown = event => {
    pressedKeyboard = isKeyboardTap(event);
  };
  const onMouseDownCapture = event => {
    if (pressedKeyboard && !isKeyboardTap(event)) event.preventDefault();
  };
  const onClickCapture = event => {
    if (pressedKeyboard && !isKeyboardTap(event)) {
      event.stopPropagation();
      event.preventDefault();
    }
    pressedKeyboard = false;
  };

  return {
    start() {
      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("mousedown", onMouseDownCapture, true);
      document.addEventListener("click", onClickCapture, true);
    },
    stop() {
      pressedKeyboard = false;
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mousedown", onMouseDownCapture, true);
      document.removeEventListener("click", onClickCapture, true);
    },
  };
}
