/**
 * Design review M5 (calvin-dugi.1): a theme's text scale multiplies each
 * screen's own size settings, the clock bar's included. The bar's sizes are
 * inline px, so each is written as px times --theme-text-scale (1 without a
 * theme) and the bar's fit pass sees the scaled text.
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import ClockBarPart from "@/components/ClockBarPart.vue";
import BarLogo from "@/components/BarLogo.vue";
import { scaledFontPx } from "@/styles/themeShape";

const SCALED = px => `calc(${px}px * var(--theme-text-scale, 1))`;

const render = (partId, part) =>
  mount(ClockBarPart, {
    props: {
      partId,
      part,
      timeData: { formattedTime: "12:34", formattedDate: "Mon 7 Dec" },
      roomLabel: "Kitchen",
    },
    global: {
      stubs: { PluginStatusbarItems: true, BarActionCluster: true, ScreenDots: true },
    },
  });

const fontSize = el => el.attributes("style") ?? "";

describe("scaledFontPx", () => {
  it("is the screen's px times the theme scale", () => {
    expect(scaledFontPx(24)).toBe(SCALED(24));
    expect(scaledFontPx(13.5)).toBe(SCALED(13.5));
  });
});

describe("the clock bar follows the theme's text scale (design M5)", () => {
  it("the time is its configured size times the scale", () => {
    const wrapper = render("time", { size: "xl", sizePx: 28 });
    expect(fontSize(wrapper.get(".clock-time"))).toContain(SCALED(28));
  });

  it("the date is its configured size times the scale", () => {
    const wrapper = render("date", { size: "l", sizePx: 17 });
    expect(fontSize(wrapper.get(".clock-date"))).toContain(SCALED(17));
  });

  it("the room's non-M size is scaled too", () => {
    const wrapper = render("room", { size: "l", sizePx: 18 });
    expect(fontSize(wrapper.get(".clock-bar-room"))).toContain(SCALED(18));
  });

  it("the logo's non-M size is scaled too", () => {
    const wrapper = mount(BarLogo, { props: { sizePx: 20 } });
    expect(fontSize(wrapper.get(".bar-logo"))).toContain(SCALED(20));
  });
});
