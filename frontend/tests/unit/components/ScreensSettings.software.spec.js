import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import ScreensSettings from "@/components/settings/categories/ScreensSettings.vue";
import { useKiosksStore } from "@/stores/kiosks";
import { useNotificationsStore } from "@/stores/notifications";

const AVAILABLE = "e4f5a6b7c8d9e0f1";
const OLD = "a1b2c3d4e5f6a7b8";

const config = {
  orientation: "landscape",
  orientationFlipped: false,
  dashboardScreens: {
    version: 2,
    activeScreenId: "home",
    screens: [
      {
        id: "home",
        name: "Home",
        layout: {
          version: 1,
          direction: "row",
          regions: [{ id: "r1", kind: "calendar", size: 100 }],
        },
      },
    ],
  },
  displayScheduleEnabled: false,
  displaySchedule: [],
  displayTimeoutEnabled: false,
  displayTimeout: 0,
  touchControls: "auto",
  onScreenKeyboard: "auto",
};

const kiosk = (over = {}) => ({
  id: "kitchen",
  hostname: "kitchen-pi",
  lastSeen: new Date().toISOString(),
  lastAppliedVersion: null,
  agentVersion: OLD,
  agentUpdateStatus: "ok",
  agentUpdateMessage: null,
  agentUpdateRequested: false,
  overrides: {},
  displayStack: "cog",
  ...over,
});

function mountWith({ kiosks = [], availableVersion = AVAILABLE, fetchManifest } = {}) {
  setActivePinia(createPinia());
  const store = useKiosksStore();
  store.loadKiosks = vi.fn(async () => {
    store.kiosks = kiosks;
  });
  store.refreshKiosks = vi.fn(async () => {});
  store.fetchOverrides = vi.fn(async () => ({}));
  store.setKioskOverrides = vi.fn();
  store.fetchDeviceConfigVersion = vi.fn(async () => null);
  store.fetchAvailableAgentVersion = fetchManifest || vi.fn(async () => availableVersion);
  store.triggerUpdate = vi.fn(async id => {
    const target = store.kiosks.find(k => k.id === id);
    if (target) target.agentUpdateRequested = true;
  });
  return {
    wrapper: mount(ScreensSettings, { props: { config } }),
    store,
  };
}

const summary = wrapper => wrapper.find('[data-test="kiosk-software-state"]');
const updateAll = wrapper => wrapper.find('[data-test="kiosk-software-update-all"]');
const card = (wrapper, index) => wrapper.findAll('[data-test="screen-card"]')[index];

async function openFirst(wrapper) {
  await wrapper.find('[data-test="screen-card"]').trigger("click");
  await flushPromises();
}

describe("ScreensSettings — kiosk software summary", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is hidden when no kiosk has an agent (browser-only setup)", async () => {
    const { wrapper } = mountWith({ kiosks: [kiosk({ agentVersion: null })] });
    await flushPromises();
    expect(wrapper.find('[data-test="kiosk-software-summary"]').exists()).toBe(false);
    expect(summary(wrapper).exists()).toBe(false);
  });

  it("shows Checking for updates… while the manifest is still loading", async () => {
    let resolve;
    const pending = new Promise(r => (resolve = r));
    const { wrapper } = mountWith({
      kiosks: [kiosk()],
      fetchManifest: vi.fn(() => pending),
    });
    await flushPromises();
    expect(summary(wrapper).text()).toBe("Checking for updates…");
    expect(updateAll(wrapper).exists()).toBe(false);

    resolve(AVAILABLE);
    await flushPromises();
    expect(summary(wrapper).text()).toContain("can be updated to");
  });

  it("explains a failed manifest check and retries it", async () => {
    const fetchManifest = vi.fn(async () => null);
    const { wrapper } = mountWith({ kiosks: [kiosk()], fetchManifest });
    await flushPromises();
    expect(summary(wrapper).text()).toBe(
      "Couldn't check for kiosk updates. The kiosks keep working."
    );

    fetchManifest.mockResolvedValue(AVAILABLE);
    await wrapper.find('[data-test="kiosk-software-retry"]').trigger("click");
    await flushPromises();
    expect(fetchManifest).toHaveBeenCalledTimes(2);
    expect(summary(wrapper).text()).toContain("1 kiosk can be updated to");
  });

  it("shows the all-up-to-date state in the available version", async () => {
    const { wrapper } = mountWith({ kiosks: [kiosk({ agentVersion: AVAILABLE })] });
    await flushPromises();
    expect(summary(wrapper).text()).toBe("All kiosks are up to date (e4f5a6b).");
    expect(updateAll(wrapper).exists()).toBe(false);
  });

  it("uses singular and plural copy", async () => {
    const one = mountWith({
      kiosks: [kiosk(), kiosk({ id: "hallway", agentVersion: AVAILABLE })],
    });
    await flushPromises();
    expect(summary(one.wrapper).text()).toBe("1 kiosk can be updated to e4f5a6b.");
    expect(updateAll(one.wrapper).text()).toBe("Update all");

    const two = mountWith({ kiosks: [kiosk(), kiosk({ id: "hallway" })] });
    await flushPromises();
    expect(summary(two.wrapper).text()).toBe("2 of 2 kiosks can be updated to e4f5a6b.");
  });

  it("shows the updating state with a disabled Update all", async () => {
    const { wrapper } = mountWith({
      kiosks: [kiosk({ agentUpdateRequested: true })],
    });
    await flushPromises();
    expect(summary(wrapper).text()).toBe("Updating 1 kiosk… It restarts its screen when done.");
    const btn = updateAll(wrapper);
    expect(btn.text()).toBe("Updating…");
    expect(btn.attributes("disabled")).toBeDefined();
  });

  it("says no kiosk can be updated when every out-of-date kiosk is blocked", async () => {
    const { wrapper } = mountWith({
      kiosks: [
        kiosk({
          agentUpdateStatus: "error",
          agentUpdateMessage: "device python < 3.9; keeping current agent",
        }),
      ],
    });
    await flushPromises();
    expect(summary(wrapper).text()).toBe(
      "No kiosk can be updated right now. 1 needs a newer OS first."
    );
    expect(updateAll(wrapper).exists()).toBe(false);
  });

  it("calls triggerUpdate once per behind kiosk and skips blocked ones", async () => {
    const { wrapper, store } = mountWith({
      kiosks: [
        kiosk(),
        kiosk({ id: "hallway", agentUpdateRequested: false }),
        kiosk({ id: "garage", agentVersion: AVAILABLE }),
        kiosk({
          id: "attic",
          agentUpdateStatus: "error",
          agentUpdateMessage: "device python < 3.9; keeping current agent",
        }),
      ],
    });
    await flushPromises();
    await updateAll(wrapper).trigger("click");
    await flushPromises();

    expect(store.triggerUpdate.mock.calls.map(([id]) => id)).toEqual(["kitchen", "hallway"]);
    expect(store.loadKiosks).toHaveBeenCalledTimes(2); // mount + refresh
  });

  it("reports a rejected update with a toast and still updates the others", async () => {
    const { wrapper, store } = mountWith({
      kiosks: [kiosk(), kiosk({ id: "hallway" })],
    });
    await flushPromises();
    store.triggerUpdate.mockImplementationOnce(async () => {
      throw new Error("network");
    });

    await updateAll(wrapper).trigger("click");
    await flushPromises();

    expect(store.triggerUpdate).toHaveBeenCalledTimes(2);
    const notifications = useNotificationsStore();
    // The screen's name (hostname/display name), not its internal id.
    expect(notifications.items.map(n => n.message)).toContain(
      "Couldn't start the update on kitchen-pi."
    );
  });
});

describe("ScreensSettings — screen card software line", () => {
  beforeEach(() => vi.clearAllMocks());

  it("marks an up-to-date kiosk", async () => {
    const { wrapper } = mountWith({ kiosks: [kiosk({ agentVersion: AVAILABLE })] });
    await flushPromises();
    expect(wrapper.find('[data-test="kiosk-version-line"]').text()).toBe(
      "cog · Kiosk software e4f5a6b · up to date"
    );
  });

  it("shows the available version", async () => {
    const { wrapper } = mountWith({ kiosks: [kiosk()] });
    await flushPromises();
    expect(wrapper.find('[data-test="kiosk-version-line"]').text()).toBe(
      "cog · Kiosk software a1b2c3d · e4f5a6b available"
    );
  });

  it("shows Updating to the available version while requested", async () => {
    const { wrapper } = mountWith({ kiosks: [kiosk({ agentUpdateRequested: true })] });
    await flushPromises();
    expect(wrapper.find('[data-test="kiosk-version-line"]').text()).toBe(
      "cog · Updating to e4f5a6b…"
    );
  });

  it("marks a python-too-old failure as needing a newer OS", async () => {
    const { wrapper } = mountWith({
      kiosks: [
        kiosk({
          agentUpdateStatus: "error",
          agentUpdateMessage: "device python < 3.9; keeping current agent",
        }),
      ],
    });
    await flushPromises();
    const line = wrapper.find('[data-test="kiosk-version-line"]');
    expect(line.text()).toBe("cog · Kiosk software a1b2c3d · update needs a newer OS");
    expect(line.classes()).toContain("inline-note--warn");
  });

  it("treats a rollback as a normal failure", async () => {
    const { wrapper } = mountWith({
      kiosks: [
        kiosk({
          agentUpdateStatus: "error",
          agentUpdateMessage: "rolled back to previous version",
        }),
      ],
    });
    await flushPromises();
    const line = wrapper.find('[data-test="kiosk-version-line"]');
    expect(line.text()).toBe(
      "cog · Kiosk software a1b2c3d · last update failed, kept this version"
    );
    expect(line.classes()).toContain("inline-note--err");
  });

  it("shows no software line for a kiosk without an agent", async () => {
    const { wrapper } = mountWith({ kiosks: [kiosk({ agentVersion: null })] });
    await flushPromises();
    expect(wrapper.find('[data-test="kiosk-version-line"]').exists()).toBe(false);
    expect(card(wrapper, 0).exists()).toBe(true);
  });
});

describe("ScreensSettings — update button in the screen's Software section", () => {
  beforeEach(() => vi.clearAllMocks());

  it("calls triggerUpdate when the update button is clicked", async () => {
    const { wrapper, store } = mountWith({ kiosks: [kiosk()] });
    await flushPromises();
    await openFirst(wrapper);

    const btn = wrapper.find('[data-test="kiosk-update-btn"]');
    expect(btn.exists()).toBe(true);
    expect(btn.text()).toBe("Update");

    await btn.trigger("click");
    await flushPromises();

    expect(store.triggerUpdate).toHaveBeenCalledWith("kitchen");
  });

  it("does not show the update button when agentVersion matches availableVersion", async () => {
    const { wrapper } = mountWith({ kiosks: [kiosk({ agentVersion: AVAILABLE })] });
    await flushPromises();
    await openFirst(wrapper);
    expect(wrapper.find('[data-test="kiosk-update-btn"]').exists()).toBe(false);
  });

  it("shows Updating… and disables the button when requested", async () => {
    const { wrapper } = mountWith({ kiosks: [kiosk({ agentUpdateRequested: true })] });
    await flushPromises();
    await openFirst(wrapper);

    const btn = wrapper.find('[data-test="kiosk-update-btn"]');
    expect(btn.exists()).toBe(true);
    expect(btn.text()).toBe("Updating…");
    expect(btn.attributes("disabled")).toBeDefined();
  });

  it("does not show the update button when availableVersion is null", async () => {
    const { wrapper } = mountWith({
      kiosks: [kiosk()],
      availableVersion: null,
    });
    await flushPromises();
    await openFirst(wrapper);
    expect(wrapper.find('[data-test="kiosk-update-btn"]').exists()).toBe(false);
  });

  it("offers Try again after a failure that can pass", async () => {
    const { wrapper } = mountWith({
      kiosks: [kiosk({ agentUpdateStatus: "error", agentUpdateMessage: "manifest fetch failed" })],
    });
    await flushPromises();
    await openFirst(wrapper);
    expect(wrapper.find('[data-test="kiosk-update-btn"]').text()).toBe("Try again");
  });
});

const REFUSED =
  "Update refused: it is not signed by the Calvin server this screen trusts. Nothing was changed. If the server was reinstalled or moved, run the install command here again, ending with: sudo bash -s -- --replace-key";

describe("ScreensSettings — why an update failed", () => {
  beforeEach(() => vi.clearAllMocks());

  const open = async over => {
    const mounted = mountWith({ kiosks: [kiosk({ agentUpdateStatus: "error", ...over })] });
    await flushPromises();
    const line = mounted.wrapper.find('[data-test="kiosk-version-line"]').text();
    const all = summary(mounted.wrapper).text();
    const updateAllShown = updateAll(mounted.wrapper).exists();
    await openFirst(mounted.wrapper);
    return {
      line,
      all,
      updateAllShown,
      problem: mounted.wrapper.find('[data-test="screen-software-problem"]'),
      button: mounted.wrapper.find('[data-test="kiosk-update-btn"]'),
    };
  };

  it("explains a refused server key and offers no Try again", async () => {
    const seen = await open({ agentUpdateMessage: REFUSED, serverKey: "other" });
    expect(seen.line).toBe("cog · Kiosk software a1b2c3d · update refused, kept this version");
    expect(seen.problem.classes()).toContain("inline-note--err");
    expect(seen.problem.text()).toContain("This screen trusts another Calvin server's key");
    expect(seen.problem.text().replace(/\s+/g, " ")).toBe(
      "This screen trusts another Calvin server's key, so it refused the update. Nothing was changed. " +
        "If you reinstalled or moved this server, or changed its key, copy the command from Add a screen, " +
        'replace "sudo bash" at its end with sudo bash -s -- --replace-key and run it on this screen. ' +
        "If you didn't, don't replace the key: find out why it changed first."
    );
    // The command stands on its own line, in the data font.
    const command = seen.problem.get('[data-test="screen-software-command"]');
    expect(command.text()).toBe("sudo bash -s -- --replace-key");
    expect(command.classes()).toContain("kiosk-update-problem__command");
    expect(seen.button.exists()).toBe(false);
    // Nor through Update all, and the summary does not call it up to date.
    expect(seen.updateAllShown).toBe(false);
    expect(seen.all).toBe(
      "No kiosk can be updated right now. 1 refused this server's update: open it to see why."
    );
  });

  it("offers the update again once the screen trusts this server's key", async () => {
    const seen = await open({ agentUpdateMessage: REFUSED, serverKey: "current" });
    expect(seen.problem.exists()).toBe(false);
    expect(seen.button.text()).toBe("Try again");
  });

  it("sends a damaged or missing saved key to the install command", async () => {
    const seen = await open({
      agentUpdateMessage:
        "Update refused: the server key saved on this screen is damaged or missing. Run the install command on this screen again.",
    });
    expect(seen.problem.text()).toContain("saved server key is damaged or missing");
    expect(seen.problem.text()).not.toContain("--replace-key");
    expect(seen.button.exists()).toBe(false);
  });

  it.each([
    ["rolled back to previous version", "didn't start properly"],
    ["updater self-check failed", "couldn't check the new version"],
  ])("does not offer the version a screen skips: %s", async (message, text) => {
    const seen = await open({ agentUpdateMessage: message, agentFailedVersion: AVAILABLE });
    expect(seen.problem.text()).toContain(text);
    expect(seen.problem.text()).toContain("It won't try this version again");
    expect(seen.button.exists()).toBe(false);
    expect(seen.updateAllShown).toBe(false);
    expect(seen.all).toBe(
      "No kiosk can be updated right now. 1 skips this version because it failed there: open it to see why."
    );
  });

  it("offers the next version to a screen that skipped the last one", async () => {
    const seen = await open({
      agentUpdateMessage: "rolled back to previous version",
      agentFailedVersion: "0000aaaa1111bbbb",
    });
    expect(seen.problem.text()).toContain(
      "There is a newer version now, so you can update it again."
    );
    expect(seen.problem.text()).not.toContain("It won't try");
    expect(seen.button.text()).toBe("Update");
    expect(seen.all).toBe("1 kiosk can be updated to e4f5a6b.");
  });

  it("keeps Update, with a caution, for an older agent that does not name the version", async () => {
    const seen = await open({ agentUpdateMessage: "rolled back to previous version" });
    expect(seen.problem.text()).toContain(
      "Update works only once this server has a newer version than the one that failed."
    );
    expect(seen.button.text()).toBe("Update");
    expect(seen.updateAllShown).toBe(false);
    expect(seen.all).toContain("1 skips this version because it failed there");
  });

  it("asks for a server that signs its updates", async () => {
    const seen = await open({
      agentUpdateMessage:
        "Update refused: this Calvin server does not sign its updates. Update the server, then try again.",
    });
    expect(seen.problem.text()).toContain("Update the server, then try again.");
    expect(seen.button.text()).toBe("Try again");
  });

  it.each([
    [
      "Update refused: its signature does not match the key the server names. Nothing was changed.",
      "The update from this server was damaged or changed on the way, so the screen refused it. Nothing was changed. Try again; if it keeps happening, restart the Calvin server.",
    ],
    [
      "Update refused: the server's answer could not be read.",
      "The screen couldn't read this server's answer, so it refused the update. Nothing was changed. Try again; if it keeps happening, restart the Calvin server.",
    ],
    [
      "Update refused: the signature check could not run on this screen.",
      "The screen couldn't check the update, so it refused it. Nothing was changed. Try again; if it keeps happening, restart the screen.",
    ],
    [
      "Update refused: the signature check gave no answer.",
      "The screen couldn't check the update, so it refused it. Nothing was changed. Try again; if it keeps happening, restart the screen.",
    ],
  ])("gives a refusal plain words and a next step: %s", async (message, text) => {
    const seen = await open({ agentUpdateMessage: message, serverKey: "current" });
    expect(seen.problem.text()).toBe(text);
    expect(seen.line).toBe("cog · Kiosk software a1b2c3d · update refused, kept this version");
    expect(seen.button.text()).toBe("Try again");
  });

  it.each([
    ["download failed: rc.xml", "couldn't download all of the new version"],
    ["checksum mismatch: rc.xml", "didn't arrive as this server listed it"],
    ["py_compile failed", "didn't pass the screen's check"],
    ["syntax check failed: update-kiosk.sh", "didn't pass the screen's check"],
    ["not a bundle file: extra.sh", "something this screen doesn't accept"],
    ["mode 0777 not allowed for rc.xml", "something this screen doesn't accept"],
  ])("has its own words for what the updater reports: %s", async (message, text) => {
    const seen = await open({ agentUpdateMessage: message, agentFailedVersion: AVAILABLE });
    expect(seen.problem.text()).toContain(text);
    expect(seen.problem.text()).toContain("It won't try this version again");
    expect(seen.problem.text()).not.toContain(message);
  });

  it.each([
    "Lorem ipsum 4711",
    "Update refused: Lorem ipsum 4711",
    "download failed: Lorem ipsum 4711",
    "rolled back Lorem ipsum 4711",
    "this screen trusts Lorem ipsum 4711",
  ])("never shows the reported text itself: %s", async message => {
    for (const agentFailedVersion of [undefined, "none", AVAILABLE]) {
      const seen = await open({ agentUpdateMessage: message, agentFailedVersion });
      expect(seen.problem.exists()).toBe(true);
      expect(`${seen.line} ${seen.all} ${seen.problem.text()}`).not.toMatch(/lorem|4711/i);
    }
  });

  it("has a neutral sentence for a reason it does not know, or none", async () => {
    for (const agentUpdateMessage of ["Lorem ipsum 4711", null]) {
      const seen = await open({ agentUpdateMessage, agentFailedVersion: "none" });
      expect(seen.problem.text()).toBe(
        "The last update didn't work. Try again; if it keeps happening, restart the screen."
      );
      expect(seen.button.text()).toBe("Try again");
    }
  });

  it("shows no reason beside an update that is running or worked", async () => {
    for (const over of [{ agentUpdateRequested: true }, { agentUpdateStatus: "success" }]) {
      const seen = await open({ agentUpdateMessage: REFUSED, serverKey: "other", ...over });
      // A finished update leaves the other key to tell about, never a refusal.
      if (seen.problem.exists()) expect(seen.problem.text()).not.toContain("refused");
    }
  });

  it("names a refused screen beside one that can be updated", async () => {
    const { wrapper } = mountWith({
      kiosks: [
        kiosk(),
        kiosk({
          id: "hallway",
          agentUpdateStatus: "error",
          agentUpdateMessage: REFUSED,
          serverKey: "other",
        }),
      ],
    });
    await flushPromises();
    expect(summary(wrapper).text().replace(/\s+/g, " ")).toBe(
      "1 kiosk can be updated to e4f5a6b. 1 refused this server's update: open it to see why."
    );
  });
});

describe("ScreensSettings — a server key being changed", () => {
  it("offers Update to a screen on the same version that still trusts the old key", async () => {
    const { wrapper, store } = mountWith({
      kiosks: [kiosk({ agentVersion: AVAILABLE, serverKey: "previous" })],
    });
    await flushPromises();
    expect(wrapper.find('[data-test="kiosk-version-line"]').text()).toBe(
      "cog · Kiosk software e4f5a6b · update to get this server's new key"
    );
    expect(summary(wrapper).text()).toBe("1 kiosk can be updated to e4f5a6b.");
    await openFirst(wrapper);
    await wrapper.find('[data-test="kiosk-update-btn"]').trigger("click");
    expect(store.triggerUpdate).toHaveBeenCalledWith("kitchen");
  });

  it("is up to date with the current key", async () => {
    const { wrapper } = mountWith({
      kiosks: [kiosk({ agentVersion: AVAILABLE, serverKey: "current" })],
    });
    await flushPromises();
    expect(summary(wrapper).text()).toBe("All kiosks are up to date (e4f5a6b).");
  });

  it.each([
    ["the same version", AVAILABLE],
    ["an older version", OLD],
  ])("says when a screen on %s trusts another key", async (_name, agentVersion) => {
    const { wrapper } = mountWith({ kiosks: [kiosk({ agentVersion, serverKey: "other" })] });
    await flushPromises();
    const line = wrapper.find('[data-test="kiosk-version-line"]');
    expect(line.text()).toContain("trusts another server's key");
    expect(line.text()).not.toContain("up to date");
    expect(line.classes()).toContain("inline-note--warn");
    expect(summary(wrapper).text()).toContain(
      "1 trusts another server's key: open it to see what to do."
    );
    expect(updateAll(wrapper).exists()).toBe(false);
    await openFirst(wrapper);
    const problem = wrapper.get('[data-test="screen-software-problem"]');
    expect(problem.classes()).toContain("inline-note--warn");
    expect(problem.text()).toContain("so it will refuse this server's updates");
    expect(problem.text()).toContain("sudo bash -s -- --replace-key");
    expect(wrapper.find('[data-test="kiosk-update-btn"]').exists()).toBe(false);
  });
});
