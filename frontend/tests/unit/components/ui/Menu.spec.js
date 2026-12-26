import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import Menu from "@/components/ui/Menu.vue";

const SOURCE = readFileSync(resolve(__dirname, "../../../../src/components/ui/Menu.vue"), "utf-8");
const STYLE = SOURCE.slice(SOURCE.indexOf("<style"), SOURCE.indexOf("</style>"));

const ITEMS = [
  { key: "edit", label: "Edit" },
  { key: "remove", label: "Remove", danger: true },
  { key: "duplicate", label: "Duplicate" },
];

const mountMenu = (items = ITEMS) =>
  mount(Menu, {
    props: { items, label: "More actions" },
    attachTo: document.body,
  });

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Menu", () => {
  it("is an action list with the destructive item last", () => {
    const w = mountMenu();
    const menu = w.find('[role="menu"]');
    expect(menu.attributes("aria-label")).toBe("More actions");
    const labels = w.findAll('[role="menuitem"]').map(node => node.text());
    expect(labels).toEqual(["Edit", "Duplicate", "Remove"]);
    expect(w.findAll('[role="menuitem"]')[2].classes()).toContain("menu__item--danger");
  });

  it("focuses items without scrolling the page (the panel may not be placed yet)", async () => {
    const w = mountMenu();
    const calls = [];
    for (const node of w.findAll('[role="menuitem"]')) {
      const real = node.element.focus.bind(node.element);
      node.element.focus = opts => {
        calls.push(opts);
        real(opts);
      };
    }
    await w.findAll('[role="menuitem"]')[0].trigger("keydown", { key: "ArrowDown" });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(o => o?.preventScroll === true)).toBe(true);
  });

  it("focuses the first item and moves with Arrow keys, Home and End", async () => {
    const w = mountMenu();
    await nextTick();
    let items = w.findAll('[role="menuitem"]');
    expect(document.activeElement).toBe(items[0].element);

    await items[0].trigger("keydown", { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1].element);

    await items[1].trigger("keydown", { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[2].element);

    await items[2].trigger("keydown", { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[0].element);

    await items[0].trigger("keydown", { key: "End" });
    expect(document.activeElement).toBe(items[2].element);

    await items[2].trigger("keydown", { key: "Home" });
    expect(document.activeElement).toBe(items[0].element);
  });

  it("skips disabled items", async () => {
    const w = mountMenu([
      { key: "edit", label: "Edit" },
      { key: "duplicate", label: "Duplicate", disabled: true },
      { key: "remove", label: "Remove", danger: true },
    ]);
    await nextTick();
    const items = w.findAll('[role="menuitem"]');
    await items[0].trigger("keydown", { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[2].element);
  });

  it("emits the chosen key and lets the parent close the popover", async () => {
    const w = mountMenu();
    await w.findAll('[role="menuitem"]')[0].trigger("click");
    expect(w.emitted("select")).toEqual([["edit"]]);
  });

  it("closes on Escape and on Tab", async () => {
    const w = mountMenu();
    await w.find('[role="menu"]').trigger("keydown", { key: "Escape" });
    expect(w.emitted("close")).toContainEqual(["escape"]);

    await w.find('[role="menu"]').trigger("keydown", { key: "Tab" });
    expect(w.emitted("close")).toContainEqual(["tab"]);
  });

  it("keeps items at the touch target and within the control tokens", () => {
    expect(STYLE).toMatch(/min-height:\s*var\(--touch-target\)/);
    expect(STYLE).toMatch(/border-radius:\s*var\(--radius-control\)/);
    expect(STYLE).not.toMatch(/var\(--(fs|space)-/);
    expect(STYLE).not.toMatch(/font-weight:\s*[0-9]/);
    expect(STYLE).not.toMatch(/z-index:/);
  });
});

describe("Menu icons and the item in hand", () => {
  const ITEMS_WITH_ICON = [
    { key: "a", label: "Photos", icon: "M0 0h24v24H0z" },
    { key: "b", label: "Calendar" },
    { key: "c", label: "Gone", disabled: true },
  ];

  it("draws an item's icon, hidden from readers, only when it has one", () => {
    const items = mountMenu(ITEMS_WITH_ICON).findAll('[role="menuitem"]');
    const icon = items[0].find("svg");
    expect(icon.attributes("aria-hidden")).toBe("true");
    expect(icon.find("path").attributes("d")).toBe("M0 0h24v24H0z");
    expect(items[1].find("svg").exists()).toBe(false);
  });

  it("keeps a wrapped label beside its icon, not under it", () => {
    const items = mountMenu(ITEMS_WITH_ICON).findAll(".menu__label");
    expect(items[0].classes()).toContain("menu__label--icon");
    expect(items[1].classes()).not.toContain("menu__label--icon");
    expect(STYLE).toMatch(/\.menu__label--icon\s*{[^}]*display:\s*flex/);
  });

  it("says which item the keyboard is on", async () => {
    const w = mountMenu(ITEMS_WITH_ICON);
    await nextTick();
    expect(w.emitted("active")).toEqual([["a"]]);
    await w.find('[role="menuitem"]').trigger("keydown", { key: "ArrowDown" });
    expect(w.emitted("active").at(-1)).toEqual(["b"]);
  });

  it("says which item the pointer is on, and the focused one once it leaves", async () => {
    const w = mountMenu(ITEMS_WITH_ICON);
    await nextTick(); // the menu has taken its first item
    const items = w.findAll('[role="menuitem"]');
    await items[1].trigger("pointerenter");
    expect(w.emitted("active").at(-1)).toEqual(["b"]);
    await items[1].trigger("pointerleave");
    expect(w.emitted("active").at(-1)).toEqual(["a"]); // the row still in focus
  });

  it("says nothing for a disabled item", async () => {
    const w = mountMenu([{ key: "c", label: "Gone", disabled: true }]);
    await nextTick();
    await w.find('[role="menuitem"]').trigger("pointerenter");
    await w.find('[role="menuitem"]').trigger("pointerleave");
    expect(w.emitted("active")).toBeUndefined();
  });
});

describe("Menu marking the item in hand", () => {
  const PLAIN = [
    { key: "a", label: "Photos" },
    { key: "b", label: "Calendar" },
  ];
  const mountMarked = async (props = { markActive: true }) => {
    const w = mount(Menu, { props: { items: PLAIN, ...props }, attachTo: document.body });
    await nextTick();
    return w;
  };
  const marked = w => w.findAll(".menu__item--active").map(n => n.text());
  const inHand = w => w.emitted("active").at(-1);

  it("marks the row it names, for focus, keyboard and pointer alike", async () => {
    const w = await mountMarked();
    const items = w.findAll('[role="menuitem"]');
    expect([marked(w), inHand(w)]).toEqual([["Photos"], ["a"]]);

    await items[0].trigger("keydown", { key: "ArrowDown" });
    expect([marked(w), inHand(w)]).toEqual([["Calendar"], ["b"]]);

    await items[0].trigger("pointerenter");
    expect([marked(w), inHand(w)]).toEqual([["Photos"], ["a"]]);
  });

  it("marks nothing until a row is pointed at or focused, and keeps it after", async () => {
    const w = await mountMarked({ markActive: true, autofocus: false });
    const items = w.findAll('[role="menuitem"]');
    expect(marked(w)).toEqual([]);
    await items[1].trigger("pointerenter");
    await items[1].trigger("pointerleave");
    expect([marked(w), inHand(w)]).toEqual([["Calendar"], ["b"]]);
  });

  it("marks no row unless asked, so other menus look as before", async () => {
    const w = await mountMarked({});
    await w.findAll('[role="menuitem"]')[1].trigger("pointerenter");
    expect(marked(w)).toEqual([]);
  });

  it("moves focus with the pointer, so one row carries focus and mark", async () => {
    const w = await mountMarked();
    const items = w.findAll('[role="menuitem"]');
    await items[1].trigger("pointerenter");
    expect(document.activeElement).toBe(items[1].element);
    await items[1].trigger("pointerleave");
    expect([marked(w), inHand(w)]).toEqual([["Calendar"], ["b"]]);
  });

  it("leaves focus where it is in a menu that marks nothing", async () => {
    const w = await mountMarked({});
    const items = w.findAll('[role="menuitem"]');
    await items[1].trigger("pointerenter");
    expect(document.activeElement).toBe(items[0].element);
  });

  it("gives the mark SelectPill's keyboard ring, over hover, and one in forced colours", () => {
    // As specific as the hover rule and after it, so it wins under the pointer.
    const rule = /\.menu__item\.menu__item--active:not\(:disabled\)\s*{[^}]*}/.exec(STYLE)?.[0];
    expect(rule).toMatch(/background:\s*var\(--row-tint\)/);
    expect(rule).toMatch(/box-shadow:\s*inset 0 0 0 2px var\(--focus-ring\)/);
    expect(STYLE.indexOf(rule)).toBeGreaterThan(STYLE.indexOf(".menu__item:hover:not(:disabled)"));
    expect(STYLE).toMatch(/forced-colors: active[\s\S]*\.menu__item--active/);
  });

  it("breaks a long word beside an icon instead of scrolling sideways", () => {
    expect(STYLE).toMatch(/\.menu__label--icon\s*{[^}]*overflow-wrap:\s*anywhere/);
  });
});
