/** A catalog row that needs a newer Calvin (P4, calvin-nzhd.1). */

import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import PluginInstaller from "@/components/settings/specialized/PluginInstaller.vue";

const entry = (over = {}) => ({
  id: "mealie",
  name: "Mealie",
  type: "service",
  version: "2.2.0",
  path: "mealie",
  compatible: false,
  requires_calvin: ">=0.1.0-rc.4",
  ...over,
});

const mounted = (props = {}) => mount(PluginInstaller, { props });
const row = w => w.find('[data-catalog-plugin-id="mealie"]');
const button = (scope, label) => scope.findAll("button").find(b => b.text() === label);

describe("catalog row and the required Calvin version", () => {
  it("disables Install and says why, tied to the button", () => {
    const w = mounted({ catalogPlugins: [entry()] });

    const install = button(row(w), "Install");
    expect(install.attributes("disabled")).toBeDefined();
    const why = row(w).find(`#${install.attributes("aria-describedby")}`);
    expect(why.text()).toBe("Needs Calvin 0.1.0-rc.4 or later.");
  });

  it("leaves a plugin Calvin can run alone", () => {
    const w = mounted({ catalogPlugins: [entry({ compatible: true })] });

    expect(button(row(w), "Install").attributes("disabled")).toBeUndefined();
    expect(row(w).text()).not.toContain("Needs Calvin");
  });

  it("offers no update to an installed plugin it cannot run", () => {
    const w = mounted({
      catalogPlugins: [entry({ _installed: true, _installedVersion: "2.1.0" })],
    });

    expect(button(row(w), "Update")).toBeUndefined();
    expect(row(w).text()).toContain("Version 2.2.0 needs a newer Calvin (0.1.0-rc.4 or later).");
  });

  it("forces the reinstall an Update is", async () => {
    const w = mounted({
      catalogPlugins: [entry({ compatible: true, _installed: true, _installedVersion: "2.1.0" })],
    });

    await button(row(w), "Update").trigger("click");

    expect(w.emitted("install")[0][0].force).toBe(true);
  });

  it("keeps it out of a repository list's Install and Select all", async () => {
    const w = mounted({ availablePlugins: [entry()] });

    expect(w.find('input[aria-label="Select Mealie"]').attributes("disabled")).toBeDefined();
    await w.find(".plugin-check-all input").setValue(true);
    expect(button(w, "Install selected (0)")).toBeDefined();
  });
});
