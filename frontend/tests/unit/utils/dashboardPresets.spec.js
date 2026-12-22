/**
 * The pages made from the shipped presets, as the backend's shape check sees them.
 *
 * backend/tests/fixtures/dashboard_presets.json is what
 * backend/tests/unit/test_dashboard_screens_schema.py runs through the check.
 * After a preset change, update it: UPDATE_DASHBOARD_PRESETS=1 npx vitest run <this file>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DASHBOARD_PRESET_IDS, createDashboardScreenFromPreset } from "@/utils/layout";

const FIXTURE = resolve(__dirname, "../../../../backend/tests/fixtures/dashboard_presets.json");

describe("shipped page presets", () => {
  it("match the pages the backend checks", () => {
    const pages = Object.fromEntries(
      DASHBOARD_PRESET_IDS.map(preset => [
        preset,
        createDashboardScreenFromPreset(preset, { id: `page-${preset}` }),
      ])
    );
    if (process.env.UPDATE_DASHBOARD_PRESETS) {
      writeFileSync(FIXTURE, `${JSON.stringify(pages, null, 2)}\n`);
    }
    expect(JSON.parse(readFileSync(FIXTURE, "utf-8"))).toEqual(pages);
  });
});
