/**
 * What each region showed before, one content per kind, remembered while the
 * pages editor is open and never saved (calvin-7at6.2).
 *
 * Regions are known by page and region id, and ids come back: every page has a
 * region-1, and a removed or unsplit region's id can name another one. So each
 * entry also holds what the editor last saw under that id. `follow` takes the
 * editor's own edit; `check` forgets an entry whose region is anything else.
 */

import { shallowReactive, shallowRef } from "vue";

const keyOf = (pageId, regionId) => JSON.stringify([pageId, regionId]);
const copy = value => JSON.parse(JSON.stringify(value));
const contentOf = region => {
  const { kind, serviceId = null, instanceIds = [], view } = region;
  return copy({ kind, serviceId, instanceIds, view });
};
const signature = content => JSON.stringify([content.kind, content.instanceIds, content.view]);

const leavesByKey = config => {
  const leaves = new Map();
  for (const screen of config?.screens || []) {
    const walk = regions => {
      for (const region of regions || []) {
        if (region.split) walk(region.split.regions);
        else leaves.set(keyOf(screen.id, region.id), region);
      }
    };
    walk(screen.layout?.regions);
  }
  return leaves;
};

export function useParkedRegionContent() {
  // key -> { byKind: { kind: content }, seen: signature }
  const entries = shallowReactive(new Map());
  // The content before the latest kind change: { key, content }.
  const latest = shallowRef(null);

  const forget = key => {
    entries.delete(key);
    if (latest.value?.key === key) latest.value = null;
  };

  const park = (pageId, region) => {
    const key = keyOf(pageId, region.id);
    const content = contentOf(region);
    const byKind = { ...entries.get(key)?.byKind, [content.kind]: content };
    entries.set(key, { byKind, seen: signature(content) });
    latest.value = { key, content };
  };

  const take = (pageId, regionId, kind) => {
    const content = entries.get(keyOf(pageId, regionId))?.byKind[kind];
    return content ? copy(content) : null;
  };

  const undoFor = (pageId, regionId) =>
    latest.value?.key === keyOf(pageId, regionId) ? copy(latest.value.content) : null;

  const clearUndo = () => (latest.value = null);
  const drop = (pageId, regionId) => forget(keyOf(pageId, regionId));
  const clearAll = () => {
    entries.clear();
    latest.value = null;
  };

  // The editor's own edit: what is under each id now is still that region.
  const follow = config => {
    const leaves = leavesByKey(config);
    for (const [key, entry] of [...entries]) {
      const region = leaves.get(key);
      if (region) entry.seen = signature(contentOf(region));
      else forget(key);
    }
  };

  // A config from anywhere: a region that differs from what was last seen may
  // be another one under the same id.
  const check = config => {
    const leaves = leavesByKey(config);
    for (const [key, entry] of [...entries]) {
      const region = leaves.get(key);
      if (!region || signature(contentOf(region)) !== entry.seen) forget(key);
    }
  };

  return { park, take, undoFor, clearUndo, drop, clearAll, follow, check };
}
