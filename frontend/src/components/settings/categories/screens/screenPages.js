import { effectiveAvailablePages } from "@/utils/availablePages";

// The page a screen starts on: its own choice while that page is shown, else
// the catalog's active page, else the first one shown. `catalog` is
// normalizeDashboardScreens(config.dashboardScreens).
export function startPageIdFor(overrides, config, catalog) {
  const ids = effectiveAvailablePages(overrides, config, catalog.screens);
  const def = overrides?.defaultScreenId;
  if (def && ids.includes(def)) return def;
  if (catalog.activeScreenId && ids.includes(catalog.activeScreenId)) {
    return catalog.activeScreenId;
  }
  return ids[0] ?? null;
}

export function pageOrFirst(pages, id) {
  return pages.find(page => page.id === id) || pages[0] || null;
}
