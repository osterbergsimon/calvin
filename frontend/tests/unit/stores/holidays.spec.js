import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import api from "@/services/api";
import { useHolidaysStore } from "@/stores/holidays";

const request = { country: "SE", region: null, start: "2026-12-01", end: "2026-12-31" };

describe("holidays store", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("groups the names by their date string", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({
      data: [
        { date: "2026-12-25", name: "Christmas Day" },
        { date: "2026-12-25", name: "Another" },
      ],
    });
    await expect(useHolidaysStore().fetchRange(request)).resolves.toEqual({
      "2026-12-25": ["Christmas Day", "Another"],
    });
    expect(get).toHaveBeenCalledWith("/holidays", {
      params: { start: "2026-12-01", end: "2026-12-31" },
    });
  });

  it("serves the cached answer for the same choice when offline, else nothing", async () => {
    const get = vi
      .spyOn(api, "get")
      .mockResolvedValue({ data: [{ date: "2026-12-25", name: "Christmas Day" }] });
    const store = useHolidaysStore();
    await store.fetchRange(request);
    get.mockRejectedValue(new Error("offline"));
    expect(await store.fetchRange(request)).toEqual({ "2026-12-25": ["Christmas Day"] });
    expect(await store.fetchRange({ ...request, country: "NO" })).toEqual({});
  });

  it("knows no countries when the server can't list them", async () => {
    const get = vi.spyOn(api, "get").mockRejectedValue({ response: { status: 404 } });
    const store = useHolidaysStore();
    await store.loadCountries();
    expect(store.countries).toBeNull();
    get.mockResolvedValue({ data: "<!doctype html>" });
    await store.loadCountries();
    expect(store.countries).toBeNull();
    get.mockResolvedValue({ data: [{ code: "SE", name: "Sweden", regions: [] }] });
    await store.loadCountries();
    expect(store.countries).toHaveLength(1);
  });
});
