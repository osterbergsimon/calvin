// Dev-only: a web component as a plugin may write one, for NativeControlsGallery.
// Its fields set only a background or only an ink, and it frames a page itself.
class NativeControlsTile extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    this.attachShadow({ mode: "open" }).innerHTML = `
      <style>
        :host { display: grid; gap: 8px; color: var(--ink); font-family: var(--font-ui); }
        input { font: inherit; padding: 6px; border: 1px solid #888888; min-width: 0; }
        .paper { background: #ffffff; }
        .ink { color: #111111; }
        iframe { width: 100%; height: 48px; border: 0; background: var(--bg-1); }
      </style>
      <input class="paper" aria-label="Sets only its background" value="Sets only its background" />
      <input class="ink" aria-label="Sets only its ink" value="Sets only its ink" />
      <iframe title="A page inside the component" sandbox="allow-scripts"
        src="/gallery-embed.html?kind=transparent"></iframe>`;
  }
}
customElements.get("native-controls-tile") ||
  customElements.define("native-controls-tile", NativeControlsTile);
