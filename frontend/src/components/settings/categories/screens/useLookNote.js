import { ref } from "vue";

const LOOK_NOTE_MS = 10000;

// The short note under the Look row that was just changed. It lives with the
// page, not the section, so leaving a screen clears it with the other messages.
export function useLookNote(selectedName) {
  const lookNote = ref({ key: "", text: "" });
  let timer = null;

  function clearLookNote() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    lookNote.value = { key: "", text: "" };
  }

  function showLookNote(key) {
    clearLookNote();
    lookNote.value = {
      key,
      text: `${selectedName.value} will switch on its next check (about 30 s)`,
    };
    timer = setTimeout(clearLookNote, LOOK_NOTE_MS);
  }

  return { lookNote, showLookNote, clearLookNote };
}
