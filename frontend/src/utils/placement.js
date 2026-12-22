/**
 * Where a service source is placed (§3.6 of 2026-10-30-content-and-plugins.md).
 *
 * Calendars and photos are feeds: every source merges into any matching region.
 * A service source is *placed* — it only shows once a region's content names it
 * (`service:{id}`). Content therefore has to say where each one lives, and the
 * page editor needs a way to put one there.
 */

import {
  getLeafRegions,
  getPathById,
  normalizeDashboardScreens,
  setRegionContentAtPath,
} from "./layout";

const regionShowsService = (region, serviceId) =>
  region?.kind === "service" &&
  (region.serviceId === serviceId || (region.instanceIds || []).includes(serviceId));

/** Pages (screens) whose regions already show this service source. */
export const pagesUsingService = (config, serviceId) => {
  if (!serviceId) return [];
  const screens = normalizeDashboardScreens(config?.dashboardScreens);
  return screens.screens
    .filter(screen =>
      getLeafRegions(screen.layout).some(region => regionShowsService(region, serviceId))
    )
    .map(screen => ({ id: screen.id, name: screen.name }));
};

/** Human labels for the page names in a placement line. */
export const pageNamesLabel = pages => (pages || []).map(page => page.name).join(", ");

/**
 * Give one region on one page new content. Region ids are only unique inside a
 * page (every page from a preset has a region-1), so the page is always named.
 * An unknown page or region changes nothing: a stale tap can never move content
 * somewhere else.
 */
const setContentOnPage = (screensConfig, pageId, regionId, content) => {
  const screens = normalizeDashboardScreens(screensConfig);
  const path = getPathById(screens.screens.find(screen => screen.id === pageId)?.layout, regionId);
  if (!path) return screens;
  return {
    ...screens,
    screens: screens.screens.map(screen =>
      screen.id === pageId
        ? { ...screen, layout: setRegionContentAtPath(screen.layout, path, content) }
        : screen
    ),
  };
};

/**
 * Put a service source in a leaf region of page `pageId`, returning a screens
 * config ready to be saved through `update:config`.
 */
export const placeServiceInRegion = (screensConfig, serviceId, pageId, regionId) =>
  setContentOnPage(screensConfig, pageId, regionId, {
    kind: "service",
    serviceId,
    instanceIds: [serviceId],
  });

/** The leaf region a tap in place mode on page `pageId` would fill. */
export const findPlaceableRegion = (config, pageId, regionId) => {
  const { screens } = normalizeDashboardScreens(config?.dashboardScreens);
  const screen = screens.find(s => s.id === pageId);
  const region = getLeafRegions(screen?.layout).find(leaf => leaf.id === regionId);
  return region ? { screen, path: getPathById(screen.layout, regionId), region } : null;
};

/**
 * Put a calendar or photos region on page `pageId` (CLV-49 §5 "Put it on a
 * page"). All sources of that kind show, so the region carries no instance filter.
 */
export const placeKindInRegion = (screensConfig, kind, pageId, regionId) => {
  if (kind !== "calendar" && kind !== "photos") {
    return normalizeDashboardScreens(screensConfig);
  }
  return setContentOnPage(screensConfig, pageId, regionId, { kind, instanceIds: [] });
};
