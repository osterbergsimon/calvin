import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import ThemeFileDialog from "@/components/settings/theme/ThemeFileDialog.vue";

const open = problem =>
  mount(ThemeFileDialog, { props: { problem }, global: { stubs: { teleport: true } } });
const clash = { code: "theme_exists", name: "Evening", suggested_name: "Evening 2" };

describe("ThemeFileDialog", () => {
  it("says a theme is here only when one is", () => {
    const here = open({ ...clash, message: "Here.", can_replace: true, reserved: false });
    expect(here.text()).toContain("Already here");
    expect(here.text()).toContain("Replace my Evening");
    here.unmount();
  });

  it("offers the other name when Calvin keeps the id for itself", () => {
    const reserved = open({ ...clash, message: "Kept.", can_replace: false, reserved: true });
    expect(reserved.text()).toContain("Needs another name");
    expect(reserved.text()).not.toContain("Already here");
    expect(reserved.text()).toContain("Add Evening 2");
    reserved.unmount();
  });
});
