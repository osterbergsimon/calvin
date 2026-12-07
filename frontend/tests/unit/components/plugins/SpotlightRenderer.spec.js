import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import SpotlightRenderer from "@/components/plugins/renderers/SpotlightRenderer.vue";
import SchemaRenderer from "@/components/plugins/SchemaRenderer.vue";
import HandoffOverlay from "@/components/plugins/overlays/HandoffOverlay.vue";
import { SUPPORTED_DISPLAY_KINDS } from "@/components/plugins/rendererRegistry.js";
import { pluginImageUrl } from "@/utils/pluginImage.js";

const schema = {
  kind: "spotlight",
  error_path: "$.error",
  error_text: "Couldn't get the meal plan",
  empty_text: "Nothing planned for tonight",
  empty_help: "Meals you plan in Mealie show up here.",
  hero: {
    path: "$.hero",
    kicker_path: "$.label",
    title_path: "$.name",
    meta_path: "$.meta",
    image_id_path: "$.image",
    click_url_path: "$.url",
  },
  list: {
    title: "This week",
    items_path: "$.days",
    item: { day_path: "$.day", main_path: "$.main", more_path: "$.more", click_url_path: "$.url" },
  },
};

const week = {
  hero: {
    label: "Tonight",
    name: "Salmon with dill potatoes",
    meta: "Ready in 35 minutes, serves 4",
    image: "recipe/salmon",
    url: "https://mealie.example/r/salmon",
  },
  days: [
    { day: "Tomorrow", main: "Beef stew", more: "Lunch: Tomato soup" },
    { day: "Wednesday" },
    { day: "Thursday", main: "Carbonara", url: "https://mealie.example/r/carbonara" },
  ],
};

const mountIt = (data, extra = {}) =>
  mount(SpotlightRenderer, {
    props: { schema, data, pluginId: "mealie-1", ...extra },
    attachTo: document.body,
  });

describe("spotlight renderer", () => {
  it("is a registered display kind", () => {
    expect(SUPPORTED_DISPLAY_KINDS).toContain("spotlight");
  });

  it("draws the hero: kicker, display name, meta and the photo through Calvin's route", () => {
    const w = mountIt(week);
    const hero = w.find('[data-test="spotlight-hero"]');
    expect(hero.text()).toContain("Tonight");
    expect(hero.find(".spotlight__title").text()).toBe("Salmon with dill potatoes");
    expect(hero.find(".spotlight__meta").text()).toBe("Ready in 35 minutes, serves 4");
    const img = w.find('[data-test="spotlight-img"]');
    expect(img.attributes("src")).toBe("/api/plugins/mealie-1/images/recipe%2Fsalmon?w=1280");
    expect(img.attributes("alt")).toBe("");
    expect(w.classes()).not.toContain("spotlight--noimage");
    w.unmount();
  });

  it("puts no text on the photo: the image and the name are siblings", () => {
    const w = mountIt(week);
    expect(w.find(".spotlight__img").element.children.length).toBe(0);
    w.unmount();
  });

  it("goes type-only when the hero has no image, or the image fails to load", async () => {
    const w = mountIt({ ...week, hero: { ...week.hero, image: "" } });
    expect(w.find('[data-test="spotlight-img"]').exists()).toBe(false);
    expect(w.classes()).toContain("spotlight--noimage");
    w.unmount();

    const v = mountIt(week);
    await v.find('[data-test="spotlight-img"]').trigger("error");
    expect(v.find('[data-test="spotlight-img"]').exists()).toBe(false);
    expect(v.classes()).toContain("spotlight--noimage");
    v.unmount();
  });

  it("tries the photo again when the next payload arrives, even with the same URL", async () => {
    const w = mountIt(week);
    await w.find('[data-test="spotlight-img"]').trigger("error");
    expect(w.find('[data-test="spotlight-img"]').exists()).toBe(false);
    // A poll brings a new payload with the very same hero and image id.
    await w.setProps({ data: JSON.parse(JSON.stringify(week)) });
    expect(w.find('[data-test="spotlight-img"]').exists()).toBe(true);
    expect(w.classes()).not.toContain("spotlight--noimage");
    w.unmount();
  });

  it("uses image_url_path as is when the plugin gives a URL instead of an id", () => {
    const s = { ...schema, hero: { ...schema.hero, image_id_path: null, image_url_path: "$.src" } };
    const w = mount(SpotlightRenderer, {
      props: { schema: s, data: { hero: { name: "A", src: "data:image/png;base64,AA" } } },
    });
    expect(w.find("img").attributes("src")).toBe("data:image/png;base64,AA");
    w.unmount();
  });

  it("lists every day: main line, optional second line, and 'Nothing planned'", () => {
    const w = mountIt(week);
    const rows = w.findAll(".spotlight__row");
    expect(rows).toHaveLength(3);
    expect(rows[0].find(".spotlight__day").text()).toBe("Tomorrow");
    expect(rows[0].find(".spotlight__name").text()).toBe("Beef stew");
    expect(rows[0].find(".spotlight__more").text()).toBe("Lunch: Tomato soup");
    expect(rows[1].find(".spotlight__none").text()).toBe("Nothing planned");
    expect(rows[2].find(".spotlight__more").exists()).toBe(false);
    expect(w.find(".spotlight__list-title").text()).toBe("This week");
    w.unmount();
  });

  it("makes only rows with a link into buttons, and a click opens the handoff", async () => {
    const w = mountIt(week);
    const rows = w.findAll(".spotlight__row");
    expect(rows[0].element.tagName).toBe("SPAN");
    expect(rows[2].element.tagName).toBe("BUTTON");
    await rows[2].trigger("click");
    expect(w.findComponent(HandoffOverlay).exists()).toBe(true);
    w.unmount();
  });

  it("makes the hero a button only when it links somewhere", () => {
    const w = mountIt(week);
    expect(w.find('[data-test="spotlight-hero"]').element.tagName).toBe("BUTTON");
    w.unmount();
    const v = mountIt({ ...week, hero: { ...week.hero, url: "" } });
    expect(v.find('[data-test="spotlight-hero"]').element.tagName).toBe("DIV");
    v.unmount();
  });

  it("linkAction='off' leaves nothing clickable", () => {
    const w = mountIt(week, { linkAction: "off" });
    expect(w.findAll("button")).toHaveLength(0);
    w.unmount();
  });

  it("shows the empty statement in the hero's place when there is no hero", () => {
    const w = mountIt({ hero: null, days: [{ day: "Tomorrow" }] });
    const empty = w.find('[data-test="spotlight-empty"]');
    expect(empty.text()).toContain("Nothing planned for tonight");
    expect(empty.text()).toContain("Meals you plan in Mealie show up here.");
    expect(w.findAll(".spotlight__row")).toHaveLength(1);
    w.unmount();
  });

  it("shows one statement and no list when the payload is empty", () => {
    const w = mountIt({});
    expect(w.classes()).toContain("spotlight--state");
    expect(w.find('[data-test="spotlight-empty"]').exists()).toBe(true);
    expect(w.find(".spotlight__list").exists()).toBe(false);
    w.unmount();
  });

  it("draws a failure as one sentence and never the plugin's own message", () => {
    const w = mountIt({ ...week, error: "401 Unauthorized: bad token abc123" });
    const state = w.find(".spotlight__state--error");
    expect(state.attributes("role")).toBe("status");
    expect(state.text()).toContain("Couldn't get the meal plan");
    expect(w.text()).not.toContain("401");
    expect(w.text()).not.toContain("abc123");
    expect(w.find('[data-test="spotlight-hero"]').exists()).toBe(false);
    w.unmount();
  });

  it("falls back to host wording when the schema sets no state text", () => {
    const w = mount(SpotlightRenderer, {
      props: { schema: { kind: "spotlight", error_path: "$.error" }, data: { error: "x" } },
    });
    expect(w.text()).toContain("Couldn't get this");
    w.unmount();
  });

  it("is drawn by SchemaRenderer with the instance id", () => {
    const w = mount(SchemaRenderer, {
      props: { schema, data: week, pluginId: "mealie-2" },
    });
    expect(w.findComponent(SpotlightRenderer).exists()).toBe(true);
    expect(w.find("img").attributes("src")).toContain("/plugins/mealie-2/images/");
    w.unmount();
  });
});

describe("pluginImageUrl", () => {
  it("encodes both ids and adds the width", () => {
    expect(pluginImageUrl("a b", "x/y?z", 640)).toBe("/api/plugins/a%20b/images/x%2Fy%3Fz?w=640");
  });
  it("is empty without an instance or an id", () => {
    expect(pluginImageUrl("", "x")).toBe("");
    expect(pluginImageUrl("a", "")).toBe("");
    expect(pluginImageUrl("a", null)).toBe("");
  });
});
