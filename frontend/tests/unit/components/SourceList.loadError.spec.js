import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import SourceList from "@/components/settings/specialized/SourceList.vue";
import { buildSourceRow } from "@/utils/instanceSummary";

const SEALED =
  "Not turned on: it declares browser_origins and sealed mode is on. " +
  "Turn sealed mode off (Settings → Security) to enable it.";

const rowFor = (errorMessage, enabled = true) =>
  buildSourceRow(
    { id: "homey", name: "Homey", error_message: errorMessage },
    { id: "homey-1", name: "Living room", enabled, running: false }
  );

const mountList = row => mount(SourceList, { props: { rows: [row] } });

describe("SourceList: a source whose plugin can't start", () => {
  it("shows no switch and says it couldn't start, with the reason folded away", () => {
    const wrapper = mountList(rowFor("ModuleNotFoundError: no module named homey"));

    expect(wrapper.find('[role="switch"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("Couldn't start, so it's off. The source is kept.");
    expect(wrapper.find("details summary").text()).toBe("What went wrong");
    expect(wrapper.find("details code").text()).toContain("no module named homey");
    expect(wrapper.text()).toContain("Homey");
    expect(wrapper.find(".sl-dot").attributes("title")).toBe("Couldn't start");
  });

  it("keeps the saved setting: nothing is emitted and the row still carries enabled", () => {
    const row = rowFor("boom");
    const wrapper = mountList(row);

    expect(row.enabled).toBe(true);
    expect(wrapper.emitted("toggle")).toBeUndefined();
  });

  it("does not dim the row, so the note stays readable", () => {
    const wrapper = mountList(rowFor("boom", false));

    expect(wrapper.find(".list-row--disabled").exists()).toBe(false);
  });

  it("shows the sealed-mode reason itself, since it was not a failed start", () => {
    const wrapper = mountList(rowFor(SEALED));

    expect(wrapper.find('[role="switch"]').exists()).toBe(false);
    expect(wrapper.text()).toContain(SEALED);
    expect(wrapper.text()).not.toContain("Couldn't start");
    expect(wrapper.find(".sl-dot").classes()).toContain("sl-dot--off");
  });

  it("leaves a source of a working plugin with its switch", () => {
    const wrapper = mountList(rowFor(undefined));

    expect(wrapper.find('[role="switch"]').attributes("aria-checked")).toBe("true");
    expect(wrapper.find("details").exists()).toBe(false);
  });
});
