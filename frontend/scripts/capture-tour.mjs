#!/usr/bin/env node
/**
 * Regenerate the README screenshot tour (CLV-68).
 *
 * Boots a throwaway Calvin on free ports with a temporary data directory:
 * `python -m app.demo seed` for the sample calendar, photos and pages, then a
 * backend and the Vite dev server. Chromium is driven through this app and the
 * captured PNGs are optimised to WebP; the setup flow is recorded and encoded
 * to a GIF. Nothing touches the owner's dev stack (8000/5173) or their data.
 *
 *   cd frontend && npm run capture:tour
 *
 * Needs `uv`, the Playwright Chromium (`npx playwright install chromium`) and
 * ffmpeg (a system `ffmpeg`, or Nix: the script falls back to `nix run
 * nixpkgs#ffmpeg --`).
 *
 * Environment:
 *   TOUR_OUT       output directory (default: ../docs/images/tour)
 *   TOUR_KEEP_DATA keep the temp data dir and raw PNG/WebM files
 *   FFMPEG         ffmpeg executable to use instead of auto-detection
 *
 * SAFETY: a backend started here runs as the owner on their desktop, and its
 * system routes act on THIS machine. The backend is started with
 * CALVIN_HOST_CONTROL=0, and every host-acting route is intercepted in the
 * browser as well, so no screenshot step can reboot, restart, update or
 * rotate anything.
 */

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const HERE = dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = dirname(HERE);
const REPO_ROOT = dirname(FRONTEND_DIR);
const BACKEND_DIR = join(REPO_ROOT, "backend");
const OUT_DIR = process.env.TOUR_OUT || join(REPO_ROOT, "docs", "images", "tour");
const KEEP_DATA = process.env.TOUR_KEEP_DATA === "1";
const TOUR_PASSWORD = "calvin-tour-password";
// The setup GIF ends on today's day view, so the added feed needs an event on
// the run day whatever weekday that is. The script waits for this title.
export const TOUR_RUN_DAY_EVENT = "Family breakfast";

const HOST_ACTIONS = [
  /^\/api\/system\//,
  /^\/api\/display\//,
  /^\/api\/kiosks\/[^/]+\/update(?:\/|$)/,
];

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function log(message) {
  console.log(`[tour] ${message}`);
}

async function freePort() {
  const server = createNetServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitForUrl(url, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await pause(300);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function startProcess(name, command, args, options, logFile) {
  const out = logFile ? openSync(logFile, "a") : "ignore";
  const child = spawn(command, args, {
    ...options,
    detached: true,
    stdio: ["ignore", out, out],
  });
  child.on("error", error => log(`${name} failed to start: ${error.message}`));
  if (typeof out === "number") closeSync(out);
  return child;
}

function stopProcess(child) {
  if (!child || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      // already gone
    }
  }
}

function findFfmpeg() {
  if (process.env.FFMPEG) return { command: process.env.FFMPEG, args: [] };
  const system = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  if (system.status === 0) return { command: "ffmpeg", args: [] };
  const nix = spawnSync("nix", ["--version"], { stdio: "ignore" });
  if (nix.status === 0) return { command: "nix", args: ["run", "nixpkgs#ffmpeg", "--"] };
  throw new Error("ffmpeg not found. Install it or set FFMPEG=/path/to/ffmpeg.");
}

function runFfmpeg(ffmpeg, args) {
  const result = spawnSync(
    ffmpeg.command,
    [...ffmpeg.args, "-hide_banner", "-loglevel", "error", ...args],
    {
      stdio: "inherit",
    }
  );
  if (result.status !== 0) throw new Error(`ffmpeg failed (${result.status})`);
}

const pad2 = value => String(value).padStart(2, "0");

/** Local calendar date, YYYYMMDD, used for UIDs. */
const localStamp = date =>
  `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;

/** UTC date-time, YYYYMMDDTHHMMSSZ. */
const utcStamp = date =>
  `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}T${pad2(
    date.getUTCHours()
  )}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;

/** Add calendar days in local time, so DST does not shift the day. */
const addLocalDays = (date, days) => {
  const value = new Date(date);
  value.setDate(value.getDate() + days);
  return value;
};

/**
 * The UTC instant for a wall-clock time on the local day. The feed is read by a
 * browser in the same timezone as this script (Playwright inherits it), and the
 * backend stores the instant, so an event at 08:00 local lands on the local run
 * day instead of drifting across the UTC date boundary.
 */
const localAt = (day, hour, minute = 0) => {
  const value = new Date(day);
  value.setHours(hour, minute, 0, 0);
  return utcStamp(value);
};

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

// The events the demo seed puts on the dashboard's calendar that the month grid
// draws as ribbons (backend/app/demo/ics.py), as days after the run day.
// All-day events carry their length in days. The overnight flight is a timed
// event written as UTC instants, so whether it is a ribbon depends on the zone.
const DEMO_RIBBON_EVENTS = [
  { offset: 3, allDayDays: 3 }, // Conference (Berlin)
  { offset: 10, allDayDays: 1 }, // Public holiday
  { offset: 14, allDayDays: 1 }, // Product launch day
  { offset: 20, allDayDays: 8 }, // Vacation
  { offset: 7, utcStartHour: 22, hours: 8 }, // Overnight flight to NYC
];

/**
 * A month is only a usable hero if this many ribbons can be on screen. Two is
 * all the seed can guarantee: with the flight a timed row in UTC+2, the
 * Stockholm run date 2026-05-18 has no month that draws three.
 */
export const TOUR_MIN_MONTH_BARS = 2;

const startOfLocalDay = date => {
  const value = new Date(date);
  value.setHours(0, 0, 0, 0);
  return value;
};

/**
 * The local days an event is drawn on, first to last, or null when the month
 * grid does not draw it as a ribbon. This is CalendarView's own rule on the
 * events the API serves: an all-day event covers its calendar dates in every
 * zone (utils/eventDays.js, calvin-w3v5); a timed event is a ribbon only when
 * its local start and end days differ.
 */
function ribbonDays(today, event) {
  if (event.allDayDays) {
    const first = new Date(today.getFullYear(), today.getMonth(), today.getDate() + event.offset);
    return { first, last: addLocalDays(first, event.allDayDays - 1) };
  }
  const utcDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() + event.offset);
  const start = new Date(utcDay + event.utcStartHour * HOUR_MS);
  const first = startOfLocalDay(start);
  const last = startOfLocalDay(new Date(start.getTime() + event.hours * HOUR_MS));
  return first.getTime() === last.getTime() ? null : { first, last };
}

/**
 * The days the month grid draws for a month: whole Monday-first weeks from the
 * one holding the 1st to the one holding the last day, as CalendarView lays it
 * out by default. Ribbons on the adjacent-month cells count as drawn.
 */
function monthGridDays(monthStart) {
  const first = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1);
  const gridFirst = addLocalDays(first, -((first.getDay() + 6) % 7));
  const lastOfMonth = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0);
  const weeks = Math.ceil((Math.round((lastOfMonth - gridFirst) / DAY_MS) + 1) / 7);
  return { first: gridFirst, last: addLocalDays(gridFirst, weeks * 7 - 1) };
}

/**
 * Pick the month whose grid draws the most seeded ribbons. Early in a month
 * they are in the current month; late in it they have moved into the next one,
 * so clicking Next every time loses the showcase. The counts are what the grid
 * draws in this timezone, not what the seed dates alone suggest.
 */
export function chooseTourMonth(today = new Date()) {
  const base = startOfLocalDay(today);
  const spans = DEMO_RIBBON_EVENTS.map(event => ribbonDays(base, event)).filter(Boolean);
  const countIn = monthOffset => {
    const grid = monthGridDays(new Date(base.getFullYear(), base.getMonth() + monthOffset, 1));
    return spans.filter(span => span.first <= grid.last && span.last >= grid.first).length;
  };
  const current = countIn(0);
  const next = countIn(1);
  return { offset: next > current ? 1 : 0, current, next, count: Math.max(current, next) };
}

/** Minimal iCal feed for the calendar the GIF adds, so its events are distinct. */
export function buildTourIcs(today = new Date()) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Calvin//Tour sample//EN",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:Family calendar",
  ];
  const event = (uid, summary, start, end, location) => {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid}@calvin.test`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${summary}`
    );
    if (location) lines.push(`LOCATION:${location}`);
    lines.push("END:VEVENT");
  };

  const startDay = addLocalDays(today, -7);
  startDay.setHours(0, 0, 0, 0);
  for (let offset = 0; offset < 43; offset += 1) {
    const day = addLocalDays(startDay, offset);
    const weekday = day.getDay(); // Sun=0
    const dayStamp = localStamp(day);
    if (weekday === 3) {
      event(
        `book-club-${dayStamp}`,
        "Book club",
        localAt(day, 19),
        localAt(day, 20, 30),
        "Library"
      );
    }
    if (weekday === 1 || weekday === 4) {
      event(`piano-${dayStamp}`, "Piano practice", localAt(day, 18), localAt(day, 18, 45));
    }
    if (weekday === 6) {
      event(
        `market-${dayStamp}`,
        "Farmers market",
        localAt(day, 10),
        localAt(day, 12),
        "Town square"
      );
    }
  }
  // One event on the run day itself, every weekday: the recurring rules above
  // leave Friday, Sunday and Tuesday empty, and the GIF ends on today.
  event(
    `family-breakfast-${localStamp(today)}`,
    TOUR_RUN_DAY_EVENT,
    localAt(today, 8),
    localAt(today, 8, 45),
    "Home"
  );
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}

export async function serveTourIcs(today = new Date()) {
  const body = buildTourIcs(today);
  const server = createServer((request, response) => {
    if (request.url?.startsWith("/book-club.ics")) {
      response.writeHead(200, { "content-type": "text/calendar; charset=utf-8" });
      response.end(body);
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port };
}

/** Block every route that would act on the machine running Calvin. */
async function guardHostActions(page) {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (HOST_ACTIONS.some(pattern => pattern.test(url.pathname))) {
      log(`blocked host action ${url.pathname}`);
      return route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          detail: {
            code: "host_action_blocked_by_tour_script",
            message: "Blocked by the screenshot script.",
          },
        }),
      });
    }
    return route.continue();
  });
}

async function login(context, baseUrl) {
  const response = await context.request.post(`${baseUrl}/api/auth/login`, {
    data: { password: TOUR_PASSWORD },
  });
  if (!response.ok()) throw new Error(`Login failed: ${response.status()}`);
}

/** Needs a signed-in context: the direction is part of a page's layout. */
async function setDashboardDirection(context, baseUrl, direction) {
  const config = await fetch(`${baseUrl}/api/config`).then(response => response.json());
  const screens = structuredClone(config.dashboardScreens);
  for (const screen of screens.screens || []) {
    if (direction) screen.layout.direction = direction;
    else delete screen.layout.direction;
  }
  const response = await context.request.post(`${baseUrl}/api/config`, {
    data: { dashboardScreens: screens },
  });
  if (!response.ok()) throw new Error(`Could not set dashboard direction: ${response.status()}`);
}

/** The GIF ends in day view (persisted per region); wide shots start in month. */
async function resetCalendarView(baseUrl) {
  const config = await fetch(`${baseUrl}/api/config`).then(response => response.json());
  const screens = structuredClone(config.dashboardScreens);
  for (const screen of screens.screens || []) {
    for (const region of screen.layout.regions || []) {
      if (region.kind === "calendar") {
        region.view = { ...(region.view || {}), mode: "month", rolling: false };
      }
    }
  }
  const response = await fetch(`${baseUrl}/api/config`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ dashboardScreens: screens }),
  });
  if (!response.ok) throw new Error(`Could not reset the calendar view: ${response.status()}`);
}

async function captureScreenshot(page, path) {
  await page.screenshot({ path });
}

/** Distinct multi-day ribbon events the month grid is currently showing. */
async function countMonthBars(page) {
  const titles = await page.locator(".calendar-grid .mv-strip .ribbon-title").allInnerTexts();
  return new Set(titles.map(title => title.trim()).filter(Boolean)).size;
}

/** Show the month whose grid draws the most seeded ribbons, and fail if it draws too few. */
async function showChosenTourMonth(page, label) {
  const choice = chooseTourMonth();
  log(
    `${label}: ribbons expected current=${choice.current} next=${choice.next}; ` +
      `capturing ${choice.offset === 1 ? "next" : "current"} month`
  );
  if (choice.offset === 1) {
    await page.getByRole("button", { name: "Next" }).first().click();
    await page.waitForTimeout(3_000);
  }
  const bars = await countMonthBars(page);
  if (bars < TOUR_MIN_MONTH_BARS) {
    throw new Error(
      `${label}: the captured month shows ${bars} multi-day bars, need at least ${TOUR_MIN_MONTH_BARS}`
    );
  }
  log(`${label}: ${bars} multi-day bars visible`);
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const workDir = mkdtempSync(join(tmpdir(), "calvin-tour-"));
  const dataDir = join(workDir, "data");
  const rawDir = join(workDir, "raw");
  const videoDir = join(workDir, "video");
  mkdirSync(rawDir, { recursive: true });
  mkdirSync(videoDir, { recursive: true });

  const apiPort = await freePort();
  const webPort = await freePort();
  const baseUrl = `http://127.0.0.1:${webPort}`;
  const apiUrl = `http://127.0.0.1:${apiPort}`;
  const ics = await serveTourIcs();

  const children = [];
  let browser = null;

  const cleanup = () => {
    for (const child of children) stopProcess(child);
    ics.server.close();
    if (!KEEP_DATA) rmSync(workDir, { recursive: true, force: true });
  };

  process.on("exit", cleanup);
  process.on("SIGINT", () => process.exit(130));
  process.on("SIGTERM", () => process.exit(143));

  try {
    log(`temp data ${dataDir}`);
    log("seeding sample calendar, photos and pages");
    const seed = spawnSync(
      "uv",
      [
        "run",
        "python",
        "-m",
        "app.demo",
        "seed",
        "--data-dir",
        dataDir,
        "--calendar-url",
        `${apiUrl}/api/demo/calendar.ics`,
      ],
      {
        cwd: BACKEND_DIR,
        env: { ...process.env, CALVIN_DATA_DIR: dataDir, API_PORT: String(apiPort) },
        stdio: "inherit",
      }
    );
    if (seed.status !== 0) throw new Error("Demo seed failed");

    log(`starting backend on ${apiUrl} (host control off)`);
    children.push(
      startProcess(
        "backend",
        "uv",
        ["run", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(apiPort)],
        {
          cwd: BACKEND_DIR,
          env: {
            ...process.env,
            CALVIN_DATA_DIR: dataDir,
            API_PORT: String(apiPort),
            CALVIN_HOST_CONTROL: "0",
            // The Vite proxy is a different origin (a non-default port), so
            // the backend must accept this page's Origin for admin writes.
            CORS_ORIGINS: `http://127.0.0.1:${webPort}`,
            LOG_LEVEL: "WARNING",
          },
        },
        join(workDir, "backend.log")
      )
    );

    log(`starting vite on ${baseUrl}`);
    children.push(
      startProcess(
        "vite",
        "npm",
        ["run", "dev", "--", "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"],
        {
          cwd: FRONTEND_DIR,
          env: { ...process.env, VITE_API_PROXY_TARGET: apiUrl },
        },
        join(workDir, "vite.log")
      )
    );

    await waitForUrl(`${apiUrl}/api/health`);
    await waitForUrl(baseUrl);
    log("stack is up");

    browser = await chromium.launch();
    const setupCode = readFileSync(join(dataDir, "setup-code.txt"), "utf8").trim();

    // ── First run on a phone ──────────────────────────────────────────────
    {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        colorScheme: "light",
        isMobile: true,
        hasTouch: true,
      });
      const page = await context.newPage();
      await guardHostActions(page);
      await page.goto(`${baseUrl}/settings`, { waitUntil: "networkidle" });
      await page.locator('[data-test="auth-card"]').waitFor();
      await page.locator("#auth-setup-code").waitFor();
      const code = await page.locator("#auth-setup-code").inputValue();
      if (code !== setupCode) {
        throw new Error(
          `Setup code was not prefilled on the loopback screen (got ${code || "nothing"})`
        );
      }
      await pause(800);
      await captureScreenshot(page, join(rawDir, "phone-setup.png"));
      await context.close();
      log("captured first-run setup screen");
    }

    // ── Setup flow video: dashboard → password → add calendar → dashboard ──
    {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        colorScheme: "light",
        isMobile: true,
        hasTouch: true,
        recordVideo: { dir: videoDir, size: { width: 390, height: 844 } },
      });
      const page = await context.newPage();
      await guardHostActions(page);
      const video = page.video();

      await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
      await pause(3_000);
      // Reach Settings the way a person does: the phone has its own Settings
      // button, while a wider layout keeps it as the first item of the shared
      // ⋯ menu (CLV-90).
      const phoneSettings = page.locator('[data-test="phone-settings-button"]').first();
      if (await phoneSettings.isVisible()) {
        await phoneSettings.click();
      } else {
        await page.getByRole("button", { name: "More controls" }).click();
        await pause(700);
        await page.getByRole("menuitem", { name: "Settings" }).click();
      }
      await pause(1_800);

      await page.locator('[data-test="auth-card"]').waitFor();
      await page.locator("#auth-setup-code").waitFor();
      await page.locator("#auth-setup-password").click();
      await page.locator("#auth-setup-password").pressSequentially(TOUR_PASSWORD, { delay: 45 });
      await page.locator("#auth-setup-repeat").click();
      await page.locator("#auth-setup-repeat").pressSequentially(TOUR_PASSWORD, { delay: 45 });
      await pause(600);
      await page.getByRole("button", { name: "Set password" }).click();
      await pause(2_500);

      // The demo screens default to a row split. A phone is tall: stack them so
      // the closing dashboard shot is readable. This is the same per-screen
      // Layout setting a user can pick; it needs the session just created.
      await setDashboardDirection(context, baseUrl, "column");

      // On a phone Settings is a stack of pages: the category list, then the
      // Content sections, then Calendars itself.
      await page.locator('[data-test="settings-phone-category-content"]').click();
      await pause(1_200);
      await page.locator('[data-test="section-index-content-calendars"]').click();
      await pause(1_200);
      await page.locator(".content-settings").scrollIntoViewIfNeeded();
      await pause(1_300);
      await page.getByRole("button", { name: "Add a calendar" }).click();
      await pause(900);
      await page.locator('[data-provider-id="ical"]').click();
      const form = page.locator(".dialog").filter({ has: page.locator("#instance-form") });
      await form.waitFor();
      await pause(900);

      await form.locator(".text-field__input").first().fill("Family calendar");
      await form
        .locator(".plugin-field input")
        .first()
        .pressSequentially(`http://127.0.0.1:${ics.port}/book-club.ics`, { delay: 12 });
      await pause(900);
      const save = form.getByRole("button", { name: "Save" });
      await save.click();
      await form.waitFor({ state: "hidden", timeout: 15_000 });
      await pause(2_000);

      await page.getByRole("button", { name: "Done" }).click();
      await pause(2_000);
      await page.waitForLoadState("networkidle");
      await pause(4_000);

      // End on today's day view, where the newly added calendar's event is
      // readable on a phone-width screen (month cells only show a few chips).
      // The narrow header shows the view as a SelectPill, not a segment.
      await page.locator(".calendar-header__view-switch").first().click();
      await page.getByRole("option", { name: "Day", exact: true }).click();
      // The GIF is only useful if the calendar it just added is visible: wait
      // for that feed's run-day event, bring it into the frame and fail the
      // capture without it.
      const runDayEvent = page
        .locator(".day-events .event-item")
        .filter({ hasText: TOUR_RUN_DAY_EVENT })
        .first();
      await runDayEvent.waitFor({ state: "visible", timeout: 15_000 });
      await runDayEvent.scrollIntoViewIfNeeded();
      await pause(3_000);

      await context.close();
      const videoPath = await video.path();
      log(`recorded setup flow: ${videoPath}`);
      const gifFrames = [
        { fps: 10, width: 390, colors: 128 },
        { fps: 8, width: 360, colors: 96 },
        { fps: 6, width: 320, colors: 64 },
      ];
      const ffmpeg = findFfmpeg();
      const gifPath = join(OUT_DIR, "setup-flow.gif");
      let encoded = false;
      for (const frame of gifFrames) {
        runFfmpeg(ffmpeg, [
          "-y",
          "-i",
          videoPath,
          "-vf",
          `fps=${frame.fps},scale=${frame.width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=${frame.colors}:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`,
          "-loop",
          "0",
          gifPath,
        ]);
        const size = statSync(gifPath).size;
        log(`GIF ${frame.fps}fps/${frame.width}px: ${(size / 1024 / 1024).toFixed(2)} MB`);
        if (size < 4 * 1024 * 1024) {
          encoded = true;
          break;
        }
      }
      if (!encoded) throw new Error("GIF is still larger than 4 MB at the smallest preset");
    }

    // Back to the usual row split and month view for wide screens.
    {
      const context = await browser.newContext();
      await login(context, baseUrl);
      await setDashboardDirection(context, baseUrl, null);
      await context.close();
    }
    await resetCalendarView(baseUrl);

    const ffmpeg = findFfmpeg();
    const toWebp = name => {
      const png = join(rawDir, `${name}.png`);
      const webp = join(OUT_DIR, `${name}.webp`);
      runFfmpeg(ffmpeg, [
        "-y",
        "-i",
        png,
        "-frames:v",
        "1",
        "-c:v",
        "libwebp",
        "-quality",
        "82",
        "-compression_level",
        "6",
        webp,
      ]);
      log(`${name}.webp ${(statSync(webp).size / 1024).toFixed(0)} KB`);
    };

    // ── Wide dashboards, light and dark ───────────────────────────────────
    for (const scheme of ["light", "dark"]) {
      const context = await browser.newContext({
        viewport: { width: 1920, height: 1080 },
        colorScheme: scheme,
      });
      await login(context, baseUrl);
      const page = await context.newPage();
      await guardHostActions(page);
      await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
      await page.waitForTimeout(2_500);
      // The seeded multi-day events move into next month late in the month;
      // capture whichever month actually shows them, not Next every time.
      await showChosenTourMonth(page, `${scheme} dashboard`);
      await captureScreenshot(page, join(rawDir, `dashboard-${scheme}.png`));
      await context.close();
      log(`captured ${scheme} dashboard`);
    }
    toWebp("dashboard-light");
    toWebp("dashboard-dark");

    // ── Portrait wall screen ──────────────────────────────────────────────
    {
      const context = await browser.newContext({
        viewport: { width: 1080, height: 1920 },
        colorScheme: "light",
      });
      await login(context, baseUrl);
      const change = await context.request.post(`${baseUrl}/api/config`, {
        data: { applyDisplayRotation: false, orientation: "portrait" },
      });
      if (!change.ok()) throw new Error(`Could not set portrait orientation: ${change.status()}`);
      const page = await context.newPage();
      await guardHostActions(page);
      await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
      await page.waitForTimeout(2_500);
      await showChosenTourMonth(page, "portrait dashboard");
      await captureScreenshot(page, join(rawDir, "dashboard-portrait.png"));
      await context.close();
      log("captured portrait dashboard");
    }
    toWebp("dashboard-portrait");

    // Restore the wide orientation for the settings captures.
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await login(context, baseUrl);
      const restore = await context.request.post(`${baseUrl}/api/config`, {
        data: { applyDisplayRotation: false, orientation: "landscape" },
      });
      if (!restore.ok())
        throw new Error(`Could not restore landscape orientation: ${restore.status()}`);
      await context.close();
    }

    // ── Settings: Content and Screens ─────────────────────────────────────
    {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        colorScheme: "light",
      });
      await login(context, baseUrl);
      // Register the sample kiosk as a paired screen, so the Screens page
      // shows a healthy connected display rather than the unpaired warning.
      // An install code is the only way to pair an id no screen has claimed.
      const kioskId = "Kitchen";
      const minted = await context.request.post(`${baseUrl}/api/kiosks/install-codes`);
      if (!minted.ok()) throw new Error(`Could not mint a kiosk install code: ${minted.status()}`);
      const installCode = (await minted.json()).code;
      const kioskSecret = `clv_kiosk_${randomBytes(32).toString("base64url")}`;
      const paired = await context.request.post(`${baseUrl}/api/kiosks/${kioskId}/pair`, {
        headers: { Authorization: `Bearer ${kioskSecret}` },
        data: { installCode, hostname: kioskId },
      });
      if (!paired.ok() || (await paired.json()).state !== "paired") {
        throw new Error(`Could not pair the sample kiosk: ${paired.status()}`);
      }
      // Open it once so it reports in and the row reads Online. The #pair=
      // fragment is the screen's own secret: the app swaps it for the kiosk
      // cookie, and a gated (paired) screen only records a poll it can prove
      // is its own. Reload after the swap so the next poll carries the cookie.
      const kiosk = await context.newPage();
      await guardHostActions(kiosk);
      await kiosk.goto(`${baseUrl}/?kiosk=${kioskId}#pair=${kioskSecret}`, {
        waitUntil: "networkidle",
      });
      await kiosk.waitForTimeout(1_000);
      await kiosk.reload({ waitUntil: "networkidle" });
      await kiosk.waitForTimeout(2_500);
      await kiosk.close();

      const page = await context.newPage();
      await guardHostActions(page);
      await page.goto(`${baseUrl}/settings`, { waitUntil: "networkidle" });
      await page.waitForTimeout(2_000);
      await page.locator(".category-rail__item", { hasText: "Content" }).first().click();
      await page.waitForTimeout(1_500);
      await captureScreenshot(page, join(rawDir, "settings-content.png"));
      await page.locator(".category-rail__item", { hasText: "Screens" }).first().click();
      // The Screens page renders lazily from the kiosks and config stores.
      // Wait for both cards, and fail rather than save an empty pane.
      const defaultCard = page.locator('[data-test="screen-default-card"]');
      const kitchenCard = page.locator('[data-test="screen-card"]', { hasText: kioskId });
      await defaultCard.waitFor();
      await kitchenCard.waitFor();
      const screensSummary = page.locator('[data-test="screens-count-line"]');
      await screensSummary.waitFor();
      const summaryText = await screensSummary.innerText();
      const kitchenText = await kitchenCard.innerText();
      if (
        summaryText.includes("isn't paired") ||
        !kitchenText.includes("Online") ||
        !kitchenText.includes("Paired")
      ) {
        throw new Error(
          `The sample kiosk did not render as a paired, online screen: ${kitchenText}`
        );
      }
      await captureScreenshot(page, join(rawDir, "settings-screens.png"));
      await context.close();
      log("captured settings pages");
    }
    toWebp("settings-content");
    toWebp("settings-screens");

    // ── Content settings on a phone ───────────────────────────────────────
    {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        colorScheme: "light",
        isMobile: true,
        hasTouch: true,
      });
      await login(context, baseUrl);
      const page = await context.newPage();
      await guardHostActions(page);
      await page.goto(`${baseUrl}/settings`, { waitUntil: "networkidle" });
      await page.waitForTimeout(1_500);
      await page.locator('[data-test="settings-phone-category-content"]').click();
      await page.waitForTimeout(1_200);
      await page.locator('[data-test="section-index-content-calendars"]').click();
      await page.waitForTimeout(1_200);
      await page.locator(".content-settings").scrollIntoViewIfNeeded();
      await page.waitForTimeout(800);
      await captureScreenshot(page, join(rawDir, "phone-content.png"));
      await context.close();
      log("captured phone content settings");
    }
    toWebp("phone-setup");
    toWebp("phone-content");

    const outputFiles = readdirSync(OUT_DIR).filter(name => /\.(webp|gif)$/.test(name));
    const totalBytes = outputFiles.reduce(
      (sum, name) => sum + statSync(join(OUT_DIR, name)).size,
      0
    );
    log(`done → ${OUT_DIR}`);
    for (const name of outputFiles) {
      log(`  ${name} ${(statSync(join(OUT_DIR, name)).size / 1024).toFixed(0)} KB`);
    }
    log(`  total ${(totalBytes / 1024 / 1024).toFixed(2)} MB`);
  } finally {
    await browser?.close().catch(() => {});
    for (const child of children) stopProcess(child);
    ics.server.close();
    if (KEEP_DATA) log(`kept ${workDir}`);
    else rmSync(workDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => {
    console.error(`[tour] ${error.stack || error.message}`);
    process.exit(1);
  });
}
