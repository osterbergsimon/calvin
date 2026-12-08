import { defineStore } from "pinia";
import { ref } from "vue";
import api from "../services/api";
import { fetchWithCache } from "../utils/cache";

// Holiday dates for a range don't change within a day; the cache is only the
// offline fallback (fetchWithCache asks the server first).
const CACHE_TTL = 24 * 60 * 60 * 1000;

/**
 * @typedef {import("../api/types").components["schemas"]["HolidayCountry"]} HolidayCountry
 * @typedef {import("../api/types").components["schemas"]["Holiday"]} Holiday
 */

export const useHolidaysStore = defineStore("holidays", () => {
  /** @type {import("vue").Ref<HolidayCountry[]|null>} null: not known (or can't be listed) */
  const countries = ref(null);

  const loadCountries = async () => {
    try {
      const { data } = await api.get("/holidays/countries");
      countries.value = Array.isArray(data) && data.length ? data : null;
    } catch {
      // An old server, or no connection: Settings hides the rows.
      countries.value = null;
    }
  };

  /**
   * The holidays from `start` to `end` (YYYY-MM-DD, both included) as
   * `{ date: [names] }`. The dates stay strings: parsing a bare date would read
   * it as UTC midnight, a day early west of Greenwich. Never throws: a holiday
   * is a hint, so a failure shows nothing.
   */
  const fetchRange = async ({ country, region, start, end }) => {
    let rows;
    try {
      const key = `holidays_${country}_${region || "all"}_${start}_${end}`;
      ({ data: rows } = await fetchWithCache(key, CACHE_TTL, async () => {
        const { data } = await api.get("/holidays", { params: { start, end } });
        if (!Array.isArray(data)) throw new Error("Unexpected holidays answer");
        return data;
      }));
    } catch {
      return {};
    }
    const byDate = {};
    for (const { date, name } of rows) (byDate[date] ||= []).push(name);
    return byDate;
  };

  return { countries, loadCountries, fetchRange };
});
