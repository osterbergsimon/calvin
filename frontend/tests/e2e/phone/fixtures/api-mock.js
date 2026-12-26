/**
 * Backend mock for the phone/kiosk end-to-end suite (CLV-66).
 *
 * The real Calvin backend runs as the owner on their own desktop and its
 * /api/system/* routes act on THIS machine (a past screenshot script clicked
 * Reboot and rebooted the owner's PC). Every request is therefore answered by
 * page.route — nothing ever reaches a real server.
 *
 * Host-acting routes are listed in HOST_ACTIONS and recorded, so a test can
 * prove it was intercepted instead of executed. A fallback also fails loudly
 * for any host-acting path a new route forgot to cover.
 */

export const HOST_ACTIONS = [
  /^\/api\/system\/reboot(?:\/|$)/,
  /^\/api\/system\/restart-backend(?:\/|$)/,
  /^\/api\/system\/restart-frontend(?:\/|$)/,
  /^\/api\/system\/reload-ui(?:\/|$)/,
  /^\/api\/system\/update$/,
  /^\/api\/system\/display\//,
  /^\/api\/display\//,
  /^\/api\/kiosks\/[^/]+\/update(?:\/|$)/,
];

export const isHostAction = pathname => HOST_ACTIONS.some(pattern => pattern.test(pathname));

export const sampleConfig = {
  orientation: "landscape",
  orientationFlipped: false,
  applyDisplayRotation: true,
  calendarSplit: 65,
  dashboardScreens: {
    version: 2,
    activeScreenId: "page-home",
    screens: [
      {
        id: "page-home",
        name: "Home",
        layout: {
          version: 1,
          preset: "split_two",
          regions: [
            { id: "region-1", kind: "calendar", instanceIds: [], size: 65 },
            { id: "region-2", kind: "photos", instanceIds: [], size: 35 },
          ],
        },
        activeRegionId: "region-1",
      },
      {
        id: "page-kitchen",
        name: "Kitchen",
        layout: {
          version: 1,
          preset: "single",
          regions: [{ id: "region-1", kind: "calendar", instanceIds: [], size: 100 }],
        },
        activeRegionId: "region-1",
      },
    ],
  },
  availableScreens: ["page-home", "page-kitchen"],
  defaultScreenId: "page-home",
  showWebServices: true,
  // One-time display migration already done: boot must not POST on its own.
  displaySettingsMigrated: true,
  photoFrameEnabled: false,
  photoFrameTimeout: 300,
  photoRotationInterval: 30,
  imageDisplayMode: "smart",
  randomizeImages: false,
  showUI: true,
  modeIndicatorTimeout: 5,
  focusLightMode: "interaction",
  focusLightDimOthers: true,
  touchControls: "auto",
  touchControlSize: "medium",
  tapAnywhereReveal: false,
  hotCornerPosition: "bottom-left",
  hotCornerOpacity: 55,
  hotCornerSize: 64,
  hotCornerLongPressMs: 500,
  timeFormat: "24h",
  weekStartDay: 1,
  showWeekNumbers: false,
  weekendDays: [0, 6],
  holidaysCountry: null,
  holidaysRegion: null,
  maxVisibleEvents: 4,
  themeMode: "auto",
  selectedTheme: null,
  darkModeStart: 18,
  darkModeEnd: 6,
  typeTheme: null,
  // Screen power mode (calvin-25g9). With the legacy switch off, Always on is
  // what today's installs read; a spec that needs the schedule sets "schedule".
  screenPower: "always_on",
  displayScheduleEnabled: false,
  displayTimeoutEnabled: false,
  displayTimeout: 0,
  onScreenKeyboard: "auto",
  oskLayout: "qwerty",
  oskExtraLayouts: [],
  keyboardFeedbackEnabled: true,
  keyboardFeedbackMode: "normal",
  rebootComboKey1: "KEY_1",
  rebootComboKey2: "KEY_7",
  rebootComboDuration: 10000,
  timezone: null,
  kioskPairing: "optional",
  clockShowDate: false,
  clockShowSeconds: false,
  clockBarMode: "horizontal",
  clockBarShowInKiosk: false,
  clockBarPosition: "top",
  clockBarFontSize: 16,
  clockBarDateFontSize: 14,
  clockBarLayout: "single-line",
  clockBarVerticalLayout: "upright",
  clockBarVerticalFontSize: 18,
  clockBarVerticalDateFontSize: 11,
  clockBarVerticalPadding: 8,
  clockBarPadding: 8,
  clockBarShowPluginItems: true,
  clockBarShowLogo: true,
  uiSize: "default",
  consoleLogEnabled: true,
  consoleLogLevel: "info",
  configPollInterval: 30,
  calendarRefreshInterval: 15,
  gitRepoUrl: null,
  gitBranch: "develop",
  version: "1.6.0",
  frontendVersion: "1.6.0",
};

export const sampleHolidayCountries = [
  { code: "DE", name: "Germany", regions: [{ code: "BY", name: "Bayern" }] },
  { code: "SE", name: "Sweden", regions: [] },
];

export const sampleHolidays = [
  { date: "2026-12-24", name: "Christmas Eve" },
  { date: "2026-12-25", name: "Christmas Day" },
  { date: "2026-12-26", name: "Second Day of Christmas" },
  { date: "2026-12-31", name: "New Year's Eve" },
];

const calendarPlugin = {
  id: "calendar-ics",
  name: "ICS calendar",
  type: "calendar",
  version: "1.0.0",
  enabled: true,
  description: "Subscribe to an iCalendar (.ics) address",
  instance_label: "calendar",
  instance_config_schema: {
    ical_url: {
      type: "string",
      label: "Calendar address",
      description: "The .ics address to read events from.",
      required: true,
    },
    display_order: { type: "integer", label: "Order", default: 0, hidden: true },
  },
  common_config_schema: { display_order: { type: "integer", default: 0 } },
  ui_actions: [{ type: "test" }],
  display_schema: null,
};

const localPhotosPlugin = {
  id: "image-local",
  name: "Local photos",
  type: "image",
  version: "1.0.0",
  enabled: true,
  description: "Photos uploaded to Calvin",
  instance_label: "photo folder",
  instance_config_schema: { display_order: { type: "integer", default: 0, hidden: true } },
  display_schema: null,
};

const webEmbedPlugin = {
  id: "web-embed",
  name: "Web page",
  type: "service",
  version: "1.0.0",
  enabled: true,
  description: "Show any web page in a region",
  instance_label: "web page",
  instance_config_schema: {
    url: { type: "string", label: "Address", required: true },
    display_order: { type: "integer", default: 0, hidden: true },
  },
  display_schema: { kind: "iframe" },
  statusbar_schema: null,
};

const mealiePlugin = {
  id: "mealie",
  name: "Mealie",
  type: "service",
  version: "1.0.0",
  enabled: true,
  description: "Recipes from Mealie",
  instance_config_schema: {
    url: { type: "string", label: "Mealie address", required: true },
    api_token: { type: "string", label: "API token", required: true, secret: true },
    display_order: { type: "integer", default: 0, hidden: true },
  },
  display_schema: { kind: "card-grid" },
  statusbar_schema: null,
};

const themePlugin = {
  id: "theme-midnight",
  name: "Midnight",
  type: "theme",
  version: "1.0.0",
  enabled: true,
  // A theme kept on disk but failing its load check: the card must say it
  // needs an update instead of pointing at Dashboard › Appearance (CLV-80).
  selectable: false,
  description: "A dark theme",
  display_schema: null,
};

export const samplePlugins = [
  calendarPlugin,
  localPhotosPlugin,
  webEmbedPlugin,
  mealiePlugin,
  themePlugin,
];

const sampleInstances = {
  "calendar-ics": [
    {
      id: "src-family",
      plugin_id: "calendar-ics",
      name: "Family",
      enabled: true,
      running: true,
      display_order: 0,
      config: { ical_url: "https://example.com/family.ics" },
    },
  ],
  "image-local": [
    {
      id: "local-images",
      plugin_id: "image-local",
      name: "Local photos",
      enabled: true,
      running: true,
      display_order: 0,
      config: {},
    },
  ],
  "web-embed": [
    {
      id: "svc-weather",
      plugin_id: "web-embed",
      name: "Weather",
      enabled: true,
      running: true,
      display_order: 0,
      config: { url: "https://example.com/weather" },
    },
  ],
  mealie: [
    {
      id: "svc-recipes",
      plugin_id: "mealie",
      name: "Recipes",
      enabled: true,
      running: true,
      display_order: 1,
      config: { url: "https://example.com/mealie", has_value: { api_token: true } },
      has_value: { api_token: true },
    },
  ],
};

// A function, not a constant: `lastSeen` marks presence, and a suite that
// imports this file minutes before a test runs would otherwise hand that test
// an offline kiosk (the online window is two minutes).
const sampleKiosks = () => [
  {
    id: "hallway",
    name: "Hallway",
    lastSeen: new Date().toISOString(),
    lastAppliedVersion: "1.6.0",
    agentVersion: "1.6.0",
    agentPairs: true,
    paired: true,
    pairedAt: new Date().toISOString(),
    presenceHidden: false,
    overrides: {},
    hostname: "hallway-pi",
  },
  {
    id: "workshop",
    name: "Workshop",
    lastSeen: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(),
    lastAppliedVersion: "1.5.2",
    agentVersion: "1.5.2",
    agentPairs: true,
    paired: false,
    pairedAt: null,
    presenceHidden: false,
    overrides: {},
    hostname: "workshop-pi",
  },
];

const sampleCalendarSources = [
  {
    id: "src-family",
    name: "Family",
    type: "calendar-ics",
    enabled: true,
    color: "green",
    show_time: true,
    ical_url: "https://example.com/family.ics",
  },
];

const sampleImages = [
  {
    id: "img-1",
    filename: "garden.jpg",
    source: "local-images",
    folder: "",
    modified: "2026-10-28T10:00:00Z",
  },
  {
    id: "img-2",
    filename: "harbour.jpg",
    source: "local-images",
    folder: "",
    modified: "2026-10-27T10:00:00Z",
  },
  {
    id: "img-3",
    filename: "party.jpg",
    source: "local-images",
    folder: "Guests",
    modified: "2026-10-29T10:00:00Z",
  },
];

const sampleKeys = [
  {
    id: "key-1",
    name: "Home Assistant",
    scope: "read",
    prefix: "calvin_abcd",
    createdAt: new Date(Date.now() - 86400000).toISOString(),
    lastUsedAt: null,
  },
];

function json(route, body, status = 200, headers = {}) {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
    headers,
  });
}

const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

/** Applies a `dashboardScreensChange` body to the config, as the server does. */
function applyPageChange(config, { activeScreenId, regionView, regionSizes }) {
  const next = JSON.parse(JSON.stringify(config.dashboardScreens));
  const regionsOf = screenId => {
    const walk = regions => regions.flatMap(r => [r, ...walk(r.split?.regions ?? [])]);
    return walk(next.screens.find(screen => screen.id === screenId)?.layout.regions ?? []);
  };
  if (activeScreenId) next.activeScreenId = activeScreenId;
  if (regionView) {
    const region = regionsOf(regionView.screenId).find(r => r.id === regionView.regionId);
    if (region) region.view = { ...region.view, ...regionView.view };
  }
  if (regionSizes) {
    for (const region of regionsOf(regionSizes.screenId)) {
      region.size = regionSizes.sizes[region.id] ?? region.size;
    }
  }
  config.dashboardScreens = next;
}

/**
 * Install the mock on a page. Returns bookkeeping the tests assert on.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ auth?: object, config?: object, overrides?: Array<[RegExp, Function]> }} options
 */
export async function installApiMock(page, options = {}) {
  const state = {
    auth: { configured: true, authenticated: true, ...(options.auth || {}) },
    // The one-time setup code the phone should send. Kept in the mock so the
    // POST body is checked, not just the field's presence.
    setupCode: "ABCD-EFGH",
    // A phone is not the server: GET /auth/setup-code gives it nothing.
    setupCodeAvailable: false,
    setupBody: null,
    config: { ...sampleConfig, ...(options.config || {}) },
    instances: JSON.parse(JSON.stringify(sampleInstances)),
    hostActions: [],
    // Per-kiosk override layer written by Settings (stateful so a second
    // selection reads back what the first save wrote).
    overridesByKiosk: {},
    // Bodies of PUT/PATCH /api/kiosks/{id}/overrides, so a test can prove the
    // exact keys a screen page or the dashboard toggle sent.
    overridesRequests: [],
    // Screens held on or off through the screen-power call (calvin-2ifv), and
    // the PUT bodies, so a test can prove when a hold was ended.
    screenPowerByKiosk: { ...(options.screenPower || {}) },
    screenPowerRequests: [],
    // Flip to true to simulate a server that stopped answering every route.
    down: false,
    requests: [],
    // Bodies of POST /api/config, so a test can prove which keys were written.
    configPosts: [],
    unmatched: [],
    // Local photos (calvin-n2my): the browser's own mutable library.
    images: JSON.parse(JSON.stringify(sampleImages)),
    // Share links (calvin-mwqo): what Settings › Content › Photos lists.
    shareLinks: options.shareLinks ? [...options.shareLinks] : [],
    shareFolders: options.shareFolders ? [...options.shareFolders] : ["Guests", "Party"],
    // The kiosk list, with any extra fields a spec needs (displayStack and the
    // saved display-check findings, calvin-29ws). Mutable: a test changes it.
    kiosks: sampleKiosks().map(kiosk => ({
      ...kiosk,
      ...(options.kioskExtras?.[kiosk.id] || {}),
    })),
    // Kiosk pairing (calvin-0xns): the waiting list, the pair answers a spec
    // plays, and the requests it made, so nothing is ever guessed.
    pendingPairings: options.pendingPairings ? [...options.pendingPairings] : [],
    pairRequests: [],
    unpairRequests: [],
    installCodeRequests: [],
    pairingAnswer: options.pairingAnswer ?? null,
    pairingFailure: options.pairingFailure ?? null,
    unpairChanged: options.unpairChanged ?? true,
    // Display check (calvin-29ws): the latest run per kiosk. A test plays the
    // agent with `agentReport`; the backend side is answered here.
    displayCheckRuns: {},
    displayCheckCalls: [],
    // Set a run here to make the next start answer 409 display_check_active.
    displayCheckBusy: null,
  };
  // A step's result: it fills run.steps while the run stays active (spec §10.2).
  state.agentStep = (id, step, result = {}) => {
    const run = state.displayCheckRuns[id];
    if (!run) throw new Error(`no display check run for ${id}`);
    state.displayCheckClock = (state.displayCheckClock || 0) + 1;
    run.status = "running";
    run.updatedAt = new Date().toISOString();
    run.steps = {
      ...(run.steps || {}),
      [step]: {
        status: "done",
        value: null,
        level: null,
        limit: null,
        detail: null,
        info: null,
        seq: run.seq ?? null,
        finishedAt: new Date(1800000000000 + state.displayCheckClock * 1000).toISOString(),
        ...result,
      },
    };
    if (step === "limit" && result.limit != null) run.limit = result.limit;
  };
  state.agentReport = (id, patch) => {
    const run = state.displayCheckRuns[id];
    if (!run) throw new Error(`no display check run for ${id}`);
    Object.assign(run, { status: "running", updatedAt: new Date().toISOString() }, patch);
    if (["done", "error", "stopped", "asleep", "timeout", "interrupted"].includes(run.status)) {
      run.active = false;
    }
  };

  await page.route("**/api/**", async route => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    const path = url.pathname;
    state.requests.push(`${method} ${path}`);

    // A server that went away: every route fails, including /health.
    if (state.down) return json(route, { detail: "down" }, 503);

    // A caller-supplied override always wins (used to simulate failures).
    for (const [pattern, handler] of options.overrides || []) {
      if (pattern.test(path)) {
        const handled = await handler(route, { method, path, url, state });
        if (handled !== false) return;
      }
    }

    if (isHostAction(path)) {
      state.hostActions.push(`${method} ${path}`);
      // Fake success: the UI gets a benign answer, nothing leaves the browser.
      return json(route, { ok: true, mocked: true });
    }

    // The real backend answers {status: "healthy", database: "ok"}; "ok" here
    // made the UI say "Not checked yet" beside a check time.
    if (path === "/api/health") return json(route, { status: "healthy", database: "ok" });
    // A phone is never loopback: the code reaches it in the QR's ?setup= link.
    if (path === "/api/auth/setup-code") {
      return json(route, state.setupCodeAvailable ? { code: state.setupCode } : {});
    }
    if (path === "/api/auth/status") return json(route, state.auth);
    if (/^\/api\/auth\/(setup|login|logout|password)$/.test(path)) {
      if (path.endsWith("/logout")) {
        state.auth = { ...state.auth, authenticated: false };
      } else {
        if (path === "/api/auth/setup") {
          state.setupBody = request.postDataJSON();
          if (state.setupBody?.code !== state.setupCode) {
            return json(
              route,
              { detail: { code: "bad_setup_code", message: "Wrong setup code." } },
              403
            );
          }
        }
        state.auth = { configured: true, authenticated: true };
      }
      return json(route, { ok: true });
    }
    if (path === "/api/auth/keys") {
      if (method === "POST") {
        return json(route, {
          key: {
            id: "key-new",
            name: "New key",
            scope: "read",
            prefix: "calvin_new1",
            createdAt: new Date().toISOString(),
          },
          secret: "calvin_new1_secret_value",
        });
      }
      return json(route, { keys: sampleKeys });
    }
    if (/^\/api\/auth\/keys\/[^/]+$/.test(path)) return json(route, { ok: true });

    if (path === "/api/config" && method === "GET") return json(route, state.config);
    if (path === "/api/config" && method === "POST") {
      const body = request.postDataJSON();
      state.configPosts.push(body);
      const { dashboardScreensChange: change, ...rest } = body;
      state.config = { ...state.config, ...rest };
      if (change) applyPageChange(state.config, change);
      return json(route, state.config);
    }
    if (path === "/api/config/git/branches") return json(route, { branches: ["main", "develop"] });

    if (path === "/api/calendar/sources" && method === "GET") {
      return json(route, { sources: sampleCalendarSources });
    }
    if (path === "/api/calendar/sources" && method === "POST") {
      return json(route, { ...sampleCalendarSources[0], ...request.postDataJSON() });
    }
    if (/^\/api\/calendar\/sources\/[^/]+$/.test(path)) {
      return json(route, { ...sampleCalendarSources[0], ...request.postDataJSON() });
    }
    if (path === "/api/calendar/refresh") return json(route, { ok: true });
    if (path === "/api/calendar/events") return json(route, { events: [] });
    if (path === "/api/holidays/countries") return json(route, sampleHolidayCountries);
    if (path === "/api/holidays") {
      const from = url.searchParams.get("start");
      const to = url.searchParams.get("end");
      const days = state.config.holidaysCountry ? sampleHolidays : [];
      return json(
        route,
        days.filter(day => day.date >= from && day.date <= to)
      );
    }

    if (path === "/api/images/list") return json(route, { images: state.images });
    if (path === "/api/images/current") return json(route, { image: state.images[0] });
    if (path === "/api/images/next" || path === "/api/images/previous") {
      return json(route, { image: state.images[0] });
    }
    if (path === "/api/images/upload") return json(route, { ok: true, images: state.images });
    if (/^\/api\/images\/[^/]+\/thumbnail$/.test(path)) {
      // Thumbnails: a real 1x1 PNG so the grid's <img> renders.
      return route.fulfill({ status: 200, contentType: "image/png", body: PNG_1PX });
    }
    if (/^\/api\/images\/[^/]+$/.test(path) && method === "DELETE") {
      const imageId = path.split("/").pop();
      state.images = state.images.filter(image => image.id !== imageId);
      return json(route, { ok: true });
    }
    if (/^\/api\/images\/[^/]+$/.test(path)) {
      // Full photo bytes: a real 1x1 PNG so the <img> renders.
      return route.fulfill({ status: 200, contentType: "image/png", body: PNG_1PX });
    }

    if (path === "/api/plugins" && method === "GET") {
      const type = url.searchParams.get("plugin_type");
      const plugins = type ? samplePlugins.filter(p => p.type === type) : samplePlugins;
      return json(route, { plugins });
    }
    if (path === "/api/plugins/installed") {
      return json(route, {
        plugins: samplePlugins.filter(p => p.id !== "theme-midnight"),
      });
    }
    if (path === "/api/plugins/installed/updates") return json(route, { updates: [] });
    if (path === "/api/plugins/local/suggest") return json(route, { paths: [] });
    if (path === "/api/plugins/local/enumerate") return json(route, { plugins: [] });
    if (path === "/api/plugins/github/enumerate") return json(route, { plugins: [] });
    if (path === "/api/plugins/github/install") return json(route, { manifest: { id: "demo" } });
    if (path === "/api/plugins/inspect") return json(route, { manifest: { id: "demo" } });
    if (path === "/api/plugins/install") return json(route, { manifest: { id: "demo" } });
    if (path === "/api/plugins/instances/order") return json(route, { ok: true });
    if (/^\/api\/plugins\/[^/]+\/instances$/.test(path)) {
      const pluginId = path.split("/")[3];
      if (method === "POST") {
        const body = request.postDataJSON() || {};
        const instance = {
          id: `src-${body.name ? String(body.name).toLowerCase().replace(/\s+/g, "-") : "new"}`,
          plugin_id: pluginId,
          name: body.name,
          enabled: body.enabled !== false,
          running: true,
          display_order: (state.instances[pluginId] || []).length,
          config: body.config || {},
        };
        state.instances[pluginId] = [...(state.instances[pluginId] || []), instance];
        return json(route, { instance });
      }
      return json(route, { instances: state.instances[pluginId] || [] });
    }
    if (/^\/api\/plugins\/[^/]+\/instances\/order$/.test(path)) return json(route, { ok: true });
    if (/^\/api\/plugins\/[^/]+\/config$/.test(path)) return json(route, {});
    if (/^\/api\/plugins\/[^/]+\/(test|fetch|geocode)$/.test(path)) {
      return json(route, { success: true, message: "Looks good", latitude: 0, longitude: 0 });
    }
    if (/^\/api\/plugins\/instances\/[^/]+\/(start|stop)$/.test(path)) {
      return json(route, { ok: true });
    }
    if (/^\/api\/plugins\/instances\/[^/]+$/.test(path)) {
      if (method === "DELETE") return json(route, { ok: true });
      return json(route, request.postDataJSON() || {});
    }
    if (/^\/api\/plugins\/[^/]+$/.test(path)) {
      const pluginId = path.split("/")[3];
      const plugin = samplePlugins.find(p => p.id === pluginId);
      if (plugin) return json(route, plugin);
      return json(route, { detail: "not found" }, 404);
    }

    // Kiosk pairing (calvin-0xns). The real pending list has no code and no
    // hash; a spec supplies its own answers.
    if (path === "/api/kiosks/pairings" && method === "GET") {
      return json(route, { pending: state.pendingPairings });
    }
    if (path === "/api/kiosks/pairings" && method === "POST") {
      const body = request.postDataJSON() || {};
      state.pairRequests.push(body);
      if (state.pairingFailure) {
        return json(
          route,
          state.pairingFailure.body,
          state.pairingFailure.status,
          state.pairingFailure.headers || {}
        );
      }
      if (state.pairingAnswer) {
        const answer = state.pairingAnswer;
        const kiosk = state.kiosks.find(item => item.id === answer.id);
        if (kiosk) {
          kiosk.paired = true;
          kiosk.pairedAt = answer.pairedAt ?? new Date().toISOString();
        }
        state.pendingPairings = state.pendingPairings.filter(entry => entry.kioskId !== answer.id);
        return json(route, answer);
      }
      return json(route, { detail: { code: "pairing_code_invalid" } }, 404);
    }
    if (path === "/api/kiosks/agent/signing-key" && method === "GET") {
      return json(route, {
        alg: "ed25519",
        publicKey: "ab".repeat(32),
        fingerprint: "0123-4567-89ab-cdef-0123-4567-89ab-cdef",
      });
    }
    if (path === "/api/kiosks/install-codes" && method === "POST") {
      state.installCodeRequests.push(true);
      const now = new Date();
      return json(route, {
        code: "clv_pair_mocksamplecode",
        expiresAt: new Date(now.getTime() + 30 * 60000).toISOString(),
        command:
          "curl -fsSL 'http://calvin.local:8000/api/kiosks/install.sh?pair=clv_pair_mocksamplecode' | sudo bash",
      });
    }
    const kioskPairing = path.match(/^\/api\/kiosks\/([^/]+)\/pairing$/);
    if (kioskPairing && method === "DELETE") {
      const id = decodeURIComponent(kioskPairing[1]);
      state.unpairRequests.push(id);
      const kiosk = state.kiosks.find(item => item.id === id);
      if (kiosk && state.unpairChanged) {
        kiosk.paired = false;
        kiosk.pairedAt = null;
      }
      return json(route, { id, changed: state.unpairChanged });
    }

    if (path === "/api/kiosks") {
      return json(route, {
        kiosks: state.kiosks.map(kiosk => ({
          ...kiosk,
          overrides: state.overridesByKiosk[kiosk.id] ?? kiosk.overrides,
        })),
      });
    }
    const displayCheck = path.match(/^\/api\/kiosks\/([^/]+)\/display-check(?:\/([a-z-]+))?$/);
    if (displayCheck) {
      const id = decodeURIComponent(displayCheck[1]);
      const action = displayCheck[2] || "";
      state.displayCheckCalls.push(`${method} ${action || "status"}`);
      if (!action && method === "GET") {
        return json(route, { run: state.displayCheckRuns[id] ?? state.displayCheckBusy ?? null });
      }
      if (action === "start") {
        if (state.displayCheckBusy) {
          return json(
            route,
            { detail: { code: "display_check_active", run: state.displayCheckBusy } },
            409
          );
        }
        const body = request.postDataJSON() || {};
        const now = new Date().toISOString();
        state.displayCheckRuns[id] = {
          id: `run-${Object.keys(state.displayCheckRuns).length}-${state.displayCheckCalls.length}`,
          step: body.step,
          value: body.value ?? null,
          brightness: body.brightness ?? null,
          action: "start",
          status: "requested",
          active: true,
          level: null,
          limit: null,
          log: [],
          steps: {},
          seq: 0,
          detail: null,
          info: null,
          requestedAt: now,
          startedAt: null,
          finishedAt: null,
          updatedAt: null,
          expiresAt: new Date(Date.now() + 600000).toISOString(),
        };
        return json(route, state.displayCheckRuns[id]);
      }
      if (action === "step") {
        const run = state.displayCheckRuns[id];
        if (!run?.active) return json(route, { detail: "No display check is running" }, 404);
        const body = request.postDataJSON() || {};
        run.step = body.step;
        run.value = body.value ?? null;
        run.seq = (run.seq ?? 0) + 1;
        return json(route, run);
      }
      if (action === "stop") {
        const run = state.displayCheckRuns[id] ?? state.displayCheckBusy;
        if (!run?.active) return json(route, { detail: "No display check is running" }, 404);
        run.action = "stop";
        run.status = "stopped";
        run.active = false;
        return json(route, run);
      }
      if (action === "menu-at-start") {
        const run = state.displayCheckRuns[id];
        if (!run?.active) return json(route, { detail: "No display check is running" }, 404);
        run.menuAtStart = (request.postDataJSON() || {}).menu;
        return json(route, run);
      }
      if (action === "save-limit") {
        // A limit found by step 4, or one step under a calibration fault (calvin-c805).
        const latest = state.displayCheckRuns[id];
        const fault = latest?.fault;
        const faultLimit = fault ? Math.min(fault.lastGood, fault.level) - 2 : null;
        const limit = latest?.steps?.limit?.limit ?? faultLimit;
        if (limit == null) return json(route, { detail: { code: "no_limit" } }, 409);
        state.overridesByKiosk[id] = {
          ...(state.overridesByKiosk[id] || {}),
          brightnessLimit: limit,
        };
        return json(route, {
          id,
          brightnessLimit: limit,
          overrides: state.overridesByKiosk[id],
        });
      }
      if (action === "verdict") {
        const kiosk = state.kiosks.find(item => item.id === id);
        const writes = (request.postDataJSON() || {}).writes;
        if (kiosk) kiosk.displayCheck = { ...(kiosk.displayCheck || {}), writes };
        return json(route, kiosk?.displayCheck ?? {});
      }
    }
    if (path === "/api/kiosks/agent/manifest") return json(route, { version: "1.6.0" });
    const kioskOverrides = path.match(/^\/api\/kiosks\/([^/]+)\/overrides$/);
    if (kioskOverrides) {
      const id = decodeURIComponent(kioskOverrides[1]);
      if (method === "PUT") {
        const body = request.postDataJSON() || {};
        state.overridesRequests.push({ method, path, body });
        state.overridesByKiosk[id] = body.overrides || {};
        return json(route, { id, overrides: state.overridesByKiosk[id] });
      }
      if (method === "PATCH") {
        // A per-screen row merges the keys it changes (F2); every other key stays.
        const body = request.postDataJSON() || {};
        state.overridesRequests.push({ method, path, body });
        state.overridesByKiosk[id] = {
          ...(state.overridesByKiosk[id] || {}),
          ...(body.overrides || {}),
        };
        return json(route, { id, overrides: state.overridesByKiosk[id] });
      }
      return json(route, { id, overrides: state.overridesByKiosk[id] || {} });
    }
    const screenPower = path.match(/^\/api\/kiosks\/([^/]+)\/screen-power$/);
    if (screenPower) {
      const id = decodeURIComponent(screenPower[1]);
      const layer = state.overridesByKiosk[id] || {};
      const mode =
        layer.screenPower ??
        (layer.displayScheduleEnabled !== undefined
          ? layer.displayScheduleEnabled
            ? "schedule"
            : "always_on"
          : (state.config.screenPower ??
            (state.config.displayScheduleEnabled ? "schedule" : "always_on")));
      if (method === "PUT") {
        const { power } = request.postDataJSON() || {};
        state.screenPowerRequests.push(power);
        if (mode === "always_on" && power !== "schedule") {
          return json(
            route,
            {
              detail: {
                code: "screen_power_always_on",
                message:
                  "This screen is set to Always on. Choose Schedule or External to switch it.",
              },
            },
            409
          );
        }
        if (mode === "external" && power === "schedule") {
          return json(
            route,
            {
              detail: {
                code: "screen_power_external",
                message: "This screen is set to External. Send on or off.",
              },
            },
            409
          );
        }
        if (power === "schedule") delete state.screenPowerByKiosk[id];
        else
          state.screenPowerByKiosk[id] = {
            power,
            setAt: new Date().toISOString(),
            by: "settings",
            // A Schedule command ends at the next change; the mock names one so
            // the until line is testable at any clock time.
            until: mode === "schedule" ? new Date(Date.now() + 3600 * 1000).toISOString() : null,
          };
      }
      const hold = state.screenPowerByKiosk[id] || null;
      return json(route, {
        id,
        mode,
        power: hold ? hold.power : "schedule",
        held: Boolean(hold),
        setAt: hold?.setAt ?? null,
        by: hold?.by ?? null,
        until: hold?.until ?? null,
        keyName: hold?.keyName ?? null,
        desiredOn: hold ? hold.power === "on" : mode !== "schedule",
        online: true,
        agentHolds: true,
        paired: state.kiosks.find(kiosk => kiosk.id === id)?.paired ?? true,
      });
    }
    if (/^\/api\/kiosks\/[^/]+\/config$/.test(path)) {
      // The real endpoint returns the household config with the kiosk's
      // overrides merged in. A spec that needs that merge adds a route of its
      // own (see settings-scope.spec.js) so other specs keep the plain config.
      return json(route, { ...state.config, deviceConfigVersion: "3" });
    }

    if (path === "/api/security/sealed-mode") {
      if (method === "PUT") return json(route, request.postDataJSON() || {});
      return json(route, { sealed_mode: false });
    }
    if (path === "/api/security/allowed-origins") {
      if (method === "PUT") return json(route, request.postDataJSON() || {});
      return json(route, { origins: ["https://grafana.local"] });
    }

    if (path === "/api/system/environment") {
      return json(route, {
        backendVersion: "1.6.0",
        frontendVersion: "1.6.0",
        pythonVersion: "3.12.4",
        platform: "Linux",
        hostname: "calvin-pi",
        uptime: 3600,
        deployment: "native",
        host_control: true,
        capabilities: { restart: true, reboot: true },
      });
    }
    if (path === "/api/system/network") {
      return json(route, { public_url: null, lan_urls: ["http://calvin.local:8000"] });
    }
    if (path === "/api/system/update/status") {
      return json(route, {
        // The real API always includes a status; the UI maps idle to "Up to date".
        status: "idle",
        available: false,
        current_version: "1.6.0",
        latest_version: "1.6.0",
        update_available: false,
        branch: "develop",
      });
    }

    if (path === "/api/backup/schedule") {
      if (method === "PUT") return json(route, request.postDataJSON() || {});
      return json(route, { enabled: false, frequency: "weekly", time: "03:00", keep: 3 });
    }
    if (path === "/api/backup/files") return json(route, { files: [] });
    if (path === "/api/backup/export") {
      return route.fulfill({
        status: 200,
        contentType: "application/zip",
        body: Buffer.from("PK"),
      });
    }
    if (path === "/api/backup/preview" || path === "/api/backup/restore") {
      return json(route, { ok: true, files: [] });
    }

    if (path === "/api/share/folders") return json(route, { folders: state.shareFolders });
    if (path === "/api/share/links") {
      if (method === "POST") {
        const body = request.postDataJSON() || {};
        const id = `link${state.shareLinks.length + 1}`;
        const link = {
          id,
          name: body.name,
          folder: body.folder,
          createdAt: "2026-11-01T09:00:00Z",
          lastUsedAt: null,
          expiresAt: null,
          expired: false,
          uploadCount: 0,
          uploadBytes: 0,
          maxPhotos: body.max_photos ?? 500,
          maxBytes: (body.max_mb ?? 2048) * 1024 ** 2,
          guestsSeeAll: body.guests_see_all !== false,
          path: `/share/${id}.SAMPLETOKEN/`,
        };
        state.shareLinks = [link, ...state.shareLinks];
        return json(route, { link }, 201);
      }
      return json(route, { links: state.shareLinks });
    }
    const shareLink = path.match(/^\/api\/share\/links\/([^/]+)$/);
    if (shareLink) {
      if (method === "DELETE") {
        state.shareLinks = state.shareLinks.filter(link => link.id !== shareLink[1]);
        return route.fulfill({ status: 204, body: "" });
      }
      const body = request.postDataJSON() || {};
      // The backend's record shape: PATCH takes guests_see_all and answers
      // guestsSeeAll (as the real route does).
      const patch = {};
      if ("name" in body) patch.name = body.name;
      if ("guests_see_all" in body) patch.guestsSeeAll = Boolean(body.guests_see_all);
      state.shareLinks = state.shareLinks.map(link =>
        link.id === shareLink[1] ? { ...link, ...patch } : link
      );
      return json(route, { link: state.shareLinks.find(link => link.id === shareLink[1]) });
    }

    if (path === "/api/keyboard/mappings") {
      if (method === "POST") return json(route, request.postDataJSON() || {});
      return json(route, { mappings: {} });
    }
    if (/^\/api\/keyboard\/mappings\/[^/]+$/.test(path)) {
      return json(route, request.postDataJSON() || {});
    }

    state.unmatched.push(`${method} ${path}`);
    // Unknown route: an empty JSON object keeps the UI rendering instead of
    // hanging on a request that would have hit the real backend.
    return json(route, {});
  });

  // Defence in depth: host-acting routes get their own handlers, registered
  // after the catch-all so they win. A test can click Reboot/Update at will and
  // the request is answered here, never sent to a real Calvin.
  const hostUrlPatterns = [
    /\/api\/system\/reboot(?:\/|\?|$)/,
    /\/api\/system\/restart-backend(?:\/|\?|$)/,
    /\/api\/system\/restart-frontend(?:\/|\?|$)/,
    /\/api\/system\/reload-ui(?:\/|\?|$)/,
    /\/api\/system\/update(?:\?|$)/,
    /\/api\/system\/display\//,
    /\/api\/display\//,
    /\/api\/kiosks\/[^/]+\/update(?:\/|\?|$)/,
  ];
  for (const pattern of hostUrlPatterns) {
    await page.route(pattern, async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      state.hostActions.push(`${request.method()} ${path}`);
      return json(route, { ok: true, mocked: true });
    });
  }

  return state;
}
