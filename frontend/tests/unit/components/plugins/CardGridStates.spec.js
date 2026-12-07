/** card-grid's failure, stale, empty, today and date behaviour (calvin-phkx). */

import { describe, it, expect, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import CardGrid from "@/components/plugins/renderers/CardGrid.vue";
import { useConfigStore } from "@/stores/config";

const schema = {
  kind: "card-grid",
  data_path: "$.days",
  error_path: "$.error",
  error_text: "Couldn't get the meal plan",
  empty_text: "Nothing planned for the next 7 days",
  empty_help: "Meals you plan in Mealie show up here.",
  poll_interval_ms: 900000,
  card: {
    title_path: "$.title",
    date_path: "$.date",
    items_path: "$.meals",
    highlight_path: "$.today",
    item: { label_path: "$.type", value_path: "$.name", click_url_path: "$.url" },
  },
};

const day = (title, extra = {}) => ({
  title,
  date: "8 Dec",
  meals: [{ type: "dinner", name: "Pad thai" }],
  ...extra,
});

const render = (data, s = schema) => mount(CardGrid, { props: { schema: s, data } });

describe("card-grid states", () => {
  beforeEach(() => setActivePinia(createPinia()));

  describe("failure", () => {
    const data = { error: "Authentication failed: check the API token.", days: [] };

    it("draws one state with the schema's words, never the plugin's message", () => {
      const wrapper = render(data);
      const state = wrapper.find("[data-test=card-grid-error]");
      expect(state.attributes("role")).toBe("status");
      expect(state.text()).toContain("Couldn't get the meal plan");
      expect(state.text()).toContain("Calvin tries again every 15 minutes.");
      expect(state.text()).toContain("Settings › Plugins shows what went wrong.");
      expect(wrapper.text()).not.toContain("Authentication");
      expect(wrapper.findAll(".card-grid__card")).toHaveLength(0);
    });

    it("replaces cards that come with an error but no as_of time", () => {
      const wrapper = render({ error: "x", days: [day("Today")] });
      expect(wrapper.find("[data-test=card-grid-error]").exists()).toBe(true);
      expect(wrapper.findAll(".card-grid__card")).toHaveLength(0);
    });

    it("has a default headline and retry sentence", () => {
      const rest = { ...schema, error_text: undefined, poll_interval_ms: undefined };
      const text = render(data, rest).text();
      expect(text).toContain("Couldn't get this");
      expect(text).toContain("Calvin tries again on its own.");
    });

    it("ignores an error key when the schema declares no error_path", () => {
      const wrapper = render(
        { error: "x", days: [day("Today")] },
        { ...schema, error_path: undefined }
      );
      expect(wrapper.findAll(".card-grid__card")).toHaveLength(1);
    });
  });

  describe("stale", () => {
    it("keeps the cards under a line saying how old they are", () => {
      useConfigStore().timeFormat = "24h";
      const wrapper = render({
        error: "x",
        as_of: new Date(new Date().setHours(11, 45, 0, 0)).toISOString(),
        days: [day("Today")],
      });
      const note = wrapper.find("[data-test=card-grid-stale]");
      expect(note.attributes("role")).toBe("status");
      expect(note.text()).toBe("Couldn't update this. This is from 11:45.");
      expect(wrapper.findAll(".card-grid__card")).toHaveLength(1);
    });

    it("words the line with stale_text, never the plugin's message", () => {
      const wrapper = render(
        { error: "Token expired", as_of: "2026-01-05T11:45:00", days: [day("Today")] },
        { ...schema, stale_text: "Couldn't update the meal plan." }
      );
      const text = wrapper.find("[data-test=card-grid-stale]").text();
      expect(text).toMatch(/^Couldn't update the meal plan\. This is from /);
      expect(wrapper.text()).not.toContain("Token expired");
    });

    it("names the day when the copy is from an earlier day", () => {
      useConfigStore().timeFormat = "24h";
      const wrapper = render({ error: "x", as_of: "2026-01-05T11:45:00", days: [day("Today")] });
      expect(wrapper.find("[data-test=card-grid-stale]").text()).toMatch(/Jan.*11:45\.$/);
    });

    it("falls back to the failure state for an unreadable as_of", () => {
      const wrapper = render({ error: "x", as_of: "soon", days: [day("Today")] });
      expect(wrapper.find("[data-test=card-grid-error]").exists()).toBe(true);
    });
  });

  describe("empty", () => {
    it("draws one statement when there are no cards", () => {
      const state = render({ days: [] }).find("[data-test=card-grid-empty]");
      expect(state.text()).toContain("Nothing planned for the next 7 days");
      expect(state.text()).toContain("Meals you plan in Mealie show up here.");
    });

    it("draws one statement when no card has a row and empty_help is declared", () => {
      const wrapper = render({ days: [day("Today", { meals: [] })] });
      expect(wrapper.find("[data-test=card-grid-empty]").exists()).toBe(true);
      expect(wrapper.findAll(".card-grid__card")).toHaveLength(0);
    });

    it("keeps an empty day's place with a quiet line", () => {
      const wrapper = render({ days: [day("Today"), day("Wednesday", { meals: [] })] });
      const cards = wrapper.findAll(".card-grid__card");
      expect(cards[1].classes()).toContain("card-grid__card--empty");
      expect(cards[1].find(".card-grid__none").text()).toBe("Nothing planned");
    });

    it("keeps an older schema's empty_text on the empty card", () => {
      const older = { ...schema, empty_help: undefined, empty_text: "Nothing planned." };
      const wrapper = render({ days: [day("Tue", { meals: [] })] }, older);
      expect(wrapper.find(".card-grid__none").text()).toBe("Nothing planned.");
    });
  });

  describe("title and today", () => {
    it("shows the date beside the day name", () => {
      const title = render({ days: [day("Tuesday")] }).find(".card-grid__title");
      expect(title.find(".card-grid__name").text()).toBe("Tuesday");
      expect(title.find(".card-grid__date").text()).toBe("8 Dec");
    });

    it("marks at most one card", () => {
      const wrapper = render({
        days: [day("a"), day("b", { today: true }), day("c", { today: true })],
      });
      const marked = wrapper
        .findAll(".card-grid__card")
        .map(c => c.classes("card-grid__card--today"));
      expect(marked).toEqual([false, true, false]);
    });
  });
});
