/** What the browser keeps of an API answer for offline use. */

import { describe, it, expect, beforeEach } from "vitest";
import { cleanOfflineCopies, configCopy, kioskListCopy } from "@/utils/offlineCopy";

const LIST_KEY = "calvin_cache_kiosks_list";
const CONFIG_KEY = "calvin_cache_config_/kiosks/kitchen/config?khost=pi&vw=800&vh=480";
const stamp = key => key.replace("calvin_cache_", "calvin_cache_ts_");

const row = () => ({
  id: "kitchen",
  hostname: "pi",
  lastSeen: "2026-12-01T10:00:00Z",
  overrides: {
    displayName: "Kitchen",
    screenPower: "external",
    screenNow: { power: "off" },
    screen_now: {},
    notYetKnown: "kept",
  },
  viewport: { w: 1280, h: 800 },
  displayCheck: { checkedAt: "2026-12-01T09:00:00Z", ddc: true, model: "Example 24" },
  agentHolds: true,
  paired: true,
  screenPower: "external",
  powerHold: { power: "off", keyName: "Homey" },
  displayCheckActive: true,
  screenPowerView: { keyName: "Homey" },
});

const keptRow = {
  id: "kitchen",
  hostname: "pi",
  lastSeen: "2026-12-01T10:00:00Z",
  overrides: { displayName: "Kitchen", screenPower: "external", notYetKnown: "kept" },
  viewport: { w: 1280, h: 800 },
  displayCheck: { checkedAt: "2026-12-01T09:00:00Z", ddc: true, model: "Example 24" },
  agentHolds: true,
  paired: true,
  presenceHidden: true,
};

const config = () => ({
  orientation: "portrait",
  screenHold: { power: "off" },
  screen_hold: { power: "off" },
  screenNow: { power: "off" },
  screen_now: { power: "off" },
  displayCheck: { runId: "r1" },
  display_check: { runId: "r1" },
  powerHold: { power: "off" },
});

describe("offline copies", () => {
  beforeEach(() => localStorage.clear());

  it("keeps a kiosk row's listed fields and marks presence as hidden", () => {
    expect(kioskListCopy([row()])).toEqual([keptRow]);
  });

  it("leaves a new kiosk field out until it is added to the list", () => {
    const [copy] = kioskListCopy([{ ...row(), somethingNew: "value" }]);

    expect(copy).not.toHaveProperty("somethingNew");
  });

  it("keeps what the Software row needs to offer an update or not", () => {
    const fields = { serverKey: "previous", agentFailedVersion: "0123456789abcdef" };
    const [copy] = kioskListCopy([{ ...row(), ...fields }]);

    expect(copy).toMatchObject(fields);
  });

  it("does not change the rows it is given", () => {
    const rows = [row()];

    kioskListCopy(rows);

    expect(rows).toEqual([row()]);
  });

  it("keeps a config without its presence keys", () => {
    expect(configCopy(config())).toEqual({ orientation: "portrait" });
  });

  it("cleans stored copies and keeps their age", () => {
    localStorage.setItem(LIST_KEY, JSON.stringify([row()]));
    localStorage.setItem(stamp(LIST_KEY), "111");
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config()));
    localStorage.setItem(stamp(CONFIG_KEY), "222");
    localStorage.setItem("calvin_cache_calendar_sources", '{"powerHold":1}');

    cleanOfflineCopies();

    expect(JSON.parse(localStorage.getItem(LIST_KEY))).toEqual([keptRow]);
    expect(JSON.parse(localStorage.getItem(CONFIG_KEY))).toEqual({ orientation: "portrait" });
    expect(localStorage.getItem(stamp(LIST_KEY))).toBe("111");
    expect(localStorage.getItem(stamp(CONFIG_KEY))).toBe("222");
    expect(localStorage.getItem("calvin_cache_calendar_sources")).toBe('{"powerHold":1}');
  });

  it("removes a stored copy it cannot read", () => {
    localStorage.setItem(LIST_KEY, "not json");
    localStorage.setItem(CONFIG_KEY, "null");

    cleanOfflineCopies();

    expect(localStorage.getItem(LIST_KEY)).toBeNull();
    expect(localStorage.getItem(CONFIG_KEY)).toBeNull();
  });
});
