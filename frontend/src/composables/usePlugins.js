/**
 * Composable for plugin management.
 * Uses singleton pattern to ensure state is shared across all components.
 */

import { ref, computed } from "vue";
import * as pluginsApi from "../services/pluginsApi";
import { useWebServicesStore } from "../stores/webServices";
import { errorDetailMessage } from "../utils/apiErrors";
import { logError, logWarn } from "../utils/logger";

// Shared state (singleton pattern)
const plugins = ref([]);
// Installed plugins the server did not load (needs a newer Calvin, or broke).
// Kept out of `plugins`, so no source picker offers them.
const unloadedPlugins = ref([]);
const pluginInstances = ref({});
const pluginConfigs = ref({});
const pluginDisplayOrders = ref({});
const imagePluginDisplayOrders = ref({});
const loadingPlugins = ref(false);
// Loads can overlap (an install refreshes the list while the page still loads).
// Each load is a generation and only one numbered `oldestWritable` or higher may
// write, so the newest load that answered wins. Every caller shares one promise,
// `inFlight`, settled when the newest load has answered, or when none is running.
let lastLoad = 0;
let oldestWritable = 0;
let runningLoads = 0;
let inFlight = null;
const installingPlugin = ref(false);
const enumeratingPlugins = ref(false);
const selectedPluginZip = ref(null);
const githubRepoUrl = ref("");
const githubBranch = ref("main");
const availablePlugins = ref([]);
// The official add-on catalog, enumerated separately from `availablePlugins`
// so browsing another repository never puts its rows under "Calvin catalog".
const catalogPlugins = ref([]);
const catalogEnumerating = ref(false);
const catalogError = ref("");
const pluginInstallError = ref("");
const pluginInstallSuccess = ref("");
const pluginBranchSwitched = ref(false);
const pluginActualBranch = ref("");
const expandedPlugins = ref({});
const pluginFormData = ref({});
const savingPlugin = ref(null);
const testingPlugin = ref({});
const fetchingPlugin = ref({});
const pluginSaveStatus = ref({});
const pluginTestStatus = ref({});
const pluginFetchStatus = ref({});

// Computed properties (using shared refs)
const imagePlugins = computed(() => {
  return plugins.value.filter(p => p.type === "image" && p.enabled);
});

const sortedPluginCategories = computed(() => {
  const categories = [
    { type: "calendar", label: "Calendar", plugins: [] },
    { type: "image", label: "Image", plugins: [] },
    { type: "service", label: "Service", plugins: [] },
    { type: "backend", label: "Background", plugins: [] },
    { type: "theme", label: "Theme", plugins: [] },
  ];

  plugins.value.forEach(plugin => {
    const category = categories.find(c => c.type === plugin.type);
    if (category) {
      category.plugins.push(plugin);
    }
  });

  return categories.filter(c => c.plugins.length > 0);
});

// One load. Answers true if it got the list and nothing newer replaced it.
const runLoad = async load => {
  const replaced = () => load < oldestWritable;
  try {
    const [pluginsResponse, installedResponse] = await Promise.all([
      pluginsApi.getPlugins(),
      pluginsApi.getInstalledPlugins().catch(error => {
        // Silently handle 404 for installed plugins endpoint
        if (error.response?.status === 404) {
          return { plugins: [] };
        }
        logWarn("[usePlugins]", "Failed to load installed plugins:", error);
        return { plugins: [] };
      }),
    ]);

    if (replaced()) return false;
    oldestWritable = load;

    const allPlugins = pluginsResponse.plugins || [];
    const installed = installedResponse.plugins || [];
    const installedById = Object.fromEntries(installed.map(p => [p.id, p]));

    // Mark installed plugins. The type list has no version of its own; the
    // installed manifest does, and Update compares against it.
    plugins.value = allPlugins.map(plugin => {
      const manifest = installedById[plugin.id];
      return manifest
        ? { ...plugin, version: manifest.version ?? plugin.version, _installed: true }
        : { ...plugin, _installed: false };
    });

    const loadedIds = new Set(allPlugins.map(p => p.id));
    unloadedPlugins.value = installed
      .filter(p => !loadedIds.has(p.id) && (p.needs_calvin || p.load_error))
      .map(p => ({
        id: p.id,
        name: p.name,
        type: p.type,
        version: p.version,
        needs_calvin: p.needs_calvin,
        load_error: p.load_error,
        enabled: false,
        _installed: true,
      }));
    for (const plugin of unloadedPlugins.value) {
      const response = await pluginsApi.getPluginInstances(plugin.id).catch(() => null);
      if (replaced()) return false;
      keepInstances(plugin.id, response);
    }

    // Load instances and configs for each plugin
    for (const plugin of plugins.value) {
      try {
        // Skip config loading for themes (they don't have configs)
        if (plugin.type === "theme") {
          pluginInstances.value[plugin.id] = [];
          pluginConfigs.value[plugin.id] = {};
          continue;
        }

        // Get display_order from plugin's common_config_schema first (from plugin list)
        // This is the source of truth and avoids needing to fetch config separately
        const pluginSchema = plugin.common_config_schema || {};
        let displayOrder = pluginSchema.display_order;

        const [instancesResponse, configResponse] = await Promise.all([
          pluginsApi.getPluginInstances(plugin.id).catch(() => null),
          pluginsApi.getPluginConfig(plugin.id).catch(() => null),
        ]);
        if (replaced()) return false;

        keepInstances(plugin.id, instancesResponse);
        // A failed request keeps what an earlier load got.
        pluginConfigs.value[plugin.id] = configResponse || pluginConfigs.value[plugin.id] || {};

        // Load display orders from config (fallback to config API if not in schema)
        const config = pluginConfigs.value[plugin.id];
        // Use config API value only if schema doesn't have it
        if (displayOrder === undefined || displayOrder === null) {
          displayOrder = config.display_order;
        }

        // Handle display_order being an object (from schema with type/description)
        if (typeof displayOrder === "object" && displayOrder !== null) {
          displayOrder = displayOrder.value || displayOrder.default || "0";
        }

        // Parse and set display order
        let parsedOrder = parseInt(String(displayOrder || "0"), 10);
        // Handle NaN case
        if (isNaN(parsedOrder)) {
          logWarn(
            "[usePlugins]",
            `Invalid display_order for ${plugin.id}: ${displayOrder}, defaulting to 0`
          );
          parsedOrder = 0;
        }

        if (plugin.type === "service") {
          pluginDisplayOrders.value[plugin.id] = parsedOrder;
        } else if (plugin.type === "image") {
          imagePluginDisplayOrders.value[plugin.id] = parsedOrder;
        }
      } catch (error) {
        logError("[usePlugins]", `Failed to load data for plugin ${plugin.id}:`, error);
        keepInstances(plugin.id, null);
        pluginConfigs.value[plugin.id] ||= {};
      }
    }
    return true;
  } catch (error) {
    // The list, instances and configs stay as the last good load left them.
    logError("[usePlugins]", "Failed to load plugins:", error);
    return false;
  }
};

const keepInstances = (pluginId, response) => {
  if (response) pluginInstances.value[pluginId] = response.instances || [];
  else pluginInstances.value[pluginId] ||= [];
};

const loadPlugins = () => {
  const load = ++lastLoad;
  runningLoads += 1;
  loadingPlugins.value = true;
  if (!inFlight) {
    let settle;
    const promise = new Promise(resolve => (settle = resolve));
    inFlight = { promise, settle };
  }
  const { promise } = inFlight;
  runLoad(load).then(answered => {
    runningLoads -= 1;
    const newestAnswered = answered && load === lastLoad;
    if (!inFlight || (!newestAnswered && runningLoads > 0)) return;
    loadingPlugins.value = false;
    inFlight.settle();
    inFlight = null;
  });
  return promise;
};

// Something changed on the server, so what a running load asked for is out of
// date: stop those loads writing and ask again.
const reloadIfLoading = () => {
  if (!inFlight) return;
  oldestWritable = lastLoad + 1;
  loadPlugins();
};

export function usePlugins() {
  // Install plugin from zip
  const installPluginFromZip = async file => {
    installingPlugin.value = true;
    pluginInstallError.value = "";
    pluginInstallSuccess.value = "";

    try {
      const response = await pluginsApi.installPluginFromZip(file);
      pluginInstallSuccess.value = "Plugin installed successfully!";
      setTimeout(() => {
        pluginInstallSuccess.value = "";
      }, 5000);

      await loadPlugins();
      return response.manifest?.id ? [response.manifest.id] : [];
    } catch (error) {
      pluginInstallError.value = errorDetailMessage(error, "Failed to install plugin");
      setTimeout(() => {
        pluginInstallError.value = "";
      }, 10000);
      return [];
    } finally {
      installingPlugin.value = false;
    }
  };

  // Enumerate plugins from GitHub
  const enumeratePluginsFromGitHub = async (repoUrl, branch = "main") => {
    if (!repoUrl || !repoUrl.trim()) {
      pluginInstallError.value = "Repository URL is required";
      setTimeout(() => {
        pluginInstallError.value = "";
      }, 10000);
      return;
    }

    enumeratingPlugins.value = true;
    availablePlugins.value = [];
    pluginBranchSwitched.value = false;
    pluginActualBranch.value = "";

    try {
      const response = await pluginsApi.enumeratePluginsFromGitHub(repoUrl, branch);
      const enumeratedPlugins = response.plugins || [];
      const enumeratedThemes = response.themes || [];

      // Merge themes into plugins array (themes are also plugins for installation purposes)
      const allItems = [
        ...enumeratedPlugins,
        ...enumeratedThemes.map(theme => ({
          ...theme,
          type: "theme", // Ensure type is set to theme
        })),
      ];

      // Get installed plugins to compare versions
      let installedPluginsMap = {};
      try {
        const installedResponse = await pluginsApi.getInstalledPlugins();
        const installed = installedResponse.plugins || [];
        installedPluginsMap = Object.fromEntries(installed.map(p => [p.id, p]));
      } catch (error) {
        // Silently handle 404 for installed plugins endpoint
        if (error.response?.status !== 404) {
          logWarn("[usePlugins]", "Failed to load installed plugins for comparison:", error);
        }
      }

      // Mark installed plugins and add version info
      availablePlugins.value = allItems.map(plugin => {
        const installed = installedPluginsMap[plugin.id];
        if (installed) {
          return {
            ...plugin,
            _installed: true,
            _installedVersion: installed.version || null,
          };
        }
        return {
          ...plugin,
          _installed: false,
          _installedVersion: null,
        };
      });

      pluginBranchSwitched.value = response.branch_switched || false;
      pluginActualBranch.value = response.branch || branch;
    } catch (error) {
      logError("[usePlugins]", "Failed to enumerate plugins from GitHub:", error);
      pluginInstallError.value = errorDetailMessage(
        error,
        "Failed to enumerate plugins from GitHub"
      );
      setTimeout(() => {
        pluginInstallError.value = "";
      }, 10000);
    } finally {
      enumeratingPlugins.value = false;
    }
  };

  // Enumerate the official catalog into its own list (§3.3). Independent of the
  // "another GitHub repository" browse flow; failures leave it empty.
  const enumerateCatalogPlugins = async (repoUrl, branch = "main") => {
    catalogEnumerating.value = true;
    catalogError.value = "";
    catalogPlugins.value = [];
    try {
      const response = await pluginsApi.enumeratePluginsFromGitHub(repoUrl, branch);
      const allItems = [
        ...(response.plugins || []),
        ...(response.themes || []).map(theme => ({ ...theme, type: "theme" })),
      ];
      let installedById = {};
      try {
        const installedResponse = await pluginsApi.getInstalledPlugins();
        installedById = Object.fromEntries(
          (installedResponse.plugins || []).map(plugin => [plugin.id, plugin])
        );
      } catch (error) {
        if (error.response?.status !== 404) {
          logWarn("[usePlugins]", "Failed to load installed plugins for the catalog:", error);
        }
      }
      catalogPlugins.value = allItems.map(plugin =>
        installedById[plugin.id]
          ? {
              ...plugin,
              _installed: true,
              _installedVersion: installedById[plugin.id].version || null,
            }
          : { ...plugin, _installed: false, _installedVersion: null }
      );
      return response;
    } catch (error) {
      logError("[usePlugins]", "Failed to enumerate the plugin catalog:", error);
      catalogPlugins.value = [];
      catalogError.value = errorDetailMessage(error, "Could not reach the plugin catalog");
      return null;
    } finally {
      catalogEnumerating.value = false;
    }
  };

  // Install plugin from GitHub
  const installPluginFromGitHub = async (repoUrl, pluginPath, branch = "main", force = false) => {
    installingPlugin.value = true;
    pluginInstallError.value = "";
    pluginInstallSuccess.value = "";
    pluginBranchSwitched.value = false;
    pluginActualBranch.value = "";

    try {
      const response = await pluginsApi.installPluginFromGitHub(repoUrl, pluginPath, branch, force);
      pluginInstallSuccess.value = "Plugin installed successfully!";
      pluginBranchSwitched.value = response.branch_switched || false;
      pluginActualBranch.value = response.branch || branch;
      // Mark the installed plugin in-place so both lists stay visible and the
      // catalog row flips to Installed/Update without a re-enumerate.
      const installedId = response.manifest?.id || pluginPath;
      const markInstalled = list => {
        const idx = list.value.findIndex(p => p.id === installedId || p.path === pluginPath);
        if (idx === -1) return;
        list.value[idx] = {
          ...list.value[idx],
          _installed: true,
          _installedVersion: response.manifest?.version || list.value[idx].version,
        };
      };
      markInstalled(availablePlugins);
      markInstalled(catalogPlugins);

      await loadPlugins();

      setTimeout(() => {
        pluginInstallSuccess.value = "";
      }, 5000);
      return [installedId];
    } catch (error) {
      const errorDetail = errorDetailMessage(error, "");
      if (errorDetail.includes("older than") || errorDetail.includes("version")) {
        pluginInstallError.value = errorDetail;
      } else {
        pluginInstallError.value = errorDetail || "Failed to install plugin from GitHub";
      }
      setTimeout(() => {
        pluginInstallError.value = "";
      }, 10000);
      return [];
    } finally {
      installingPlugin.value = false;
    }
  };

  // Install multiple plugins from GitHub
  const installPluginsFromGitHub = async (plugins, repoUrl, branch = "main") => {
    installingPlugin.value = true;
    pluginInstallError.value = "";
    pluginInstallSuccess.value = "";
    pluginBranchSwitched.value = false;
    pluginActualBranch.value = "";

    const results = {
      success: [],
      failed: [],
    };

    try {
      for (const plugin of plugins) {
        try {
          const response = await pluginsApi.installPluginFromGitHub(
            repoUrl,
            plugin.path,
            branch,
            false // Don't force for bulk installs
          );
          results.success.push({
            id: plugin.id,
            name: plugin.name || plugin.id,
            response,
          });
          if (response.branch_switched) {
            pluginBranchSwitched.value = true;
            pluginActualBranch.value = response.branch || branch;
          }
        } catch (error) {
          results.failed.push({
            id: plugin.id,
            name: plugin.name || plugin.id,
            error: errorDetailMessage(error, "Unknown error"),
          });
        }
      }

      // Build combined message
      if (results.success.length > 0 && results.failed.length === 0) {
        // All succeeded
        const successNames = results.success.map(s => s.name).join(", ");
        pluginInstallSuccess.value = `Successfully installed ${results.success.length} plugin(s): ${successNames}`;
      } else if (results.success.length > 0 && results.failed.length > 0) {
        // Partial success
        const successNames = results.success.map(s => s.name).join(", ");
        const failedNames = results.failed.map(f => f.name).join(", ");
        pluginInstallSuccess.value = `Successfully installed ${results.success.length} plugin(s): ${successNames}`;
        pluginInstallError.value = `Failed to install ${results.failed.length} plugin(s): ${failedNames}`;
      } else if (results.failed.length > 0) {
        // All failed
        const failedNames = results.failed.map(f => f.name).join(", ");
        const failedDetails = results.failed.map(f => `${f.name}: ${f.error}`).join("; ");
        pluginInstallError.value = `Failed to install ${results.failed.length} plugin(s): ${failedNames}. Details: ${failedDetails}`;
      }

      // Mark installed plugins in-place so the list stays visible
      for (const s of results.success) {
        const idx = availablePlugins.value.findIndex(
          p => p.id === s.id || p.path === s.response?.manifest?.id
        );
        if (idx !== -1) {
          availablePlugins.value[idx] = {
            ...availablePlugins.value[idx],
            _installed: true,
            _installedVersion: s.response?.manifest?.version || availablePlugins.value[idx].version,
          };
        }
      }

      if (results.success.length > 0) {
        await loadPlugins();
      }

      setTimeout(() => {
        pluginInstallSuccess.value = "";
        pluginInstallError.value = "";
      }, 10000);
    } catch (error) {
      pluginInstallError.value = errorDetailMessage(error, "Failed to install plugins from GitHub");
      setTimeout(() => {
        pluginInstallError.value = "";
      }, 10000);
    } finally {
      installingPlugin.value = false;
    }
    return results.success.map(s => s.response?.manifest?.id || s.id);
  };

  // Enumerate plugins from a local path (dev mode only)
  const enumeratePluginsFromLocal = async localPath => {
    if (!localPath || !localPath.trim()) {
      pluginInstallError.value = "Local path is required";
      setTimeout(() => {
        pluginInstallError.value = "";
      }, 10000);
      return;
    }

    enumeratingPlugins.value = true;
    availablePlugins.value = [];

    try {
      const response = await pluginsApi.enumeratePluginsFromLocal(localPath);
      const enumeratedPlugins = response.plugins || [];
      const enumeratedThemes = response.themes || [];

      const allItems = [
        ...enumeratedPlugins,
        ...enumeratedThemes.map(theme => ({ ...theme, type: "theme" })),
      ];

      let installedPluginsMap = {};
      try {
        const installedResponse = await pluginsApi.getInstalledPlugins();
        installedPluginsMap = Object.fromEntries(
          (installedResponse.plugins || []).map(p => [p.id, p])
        );
      } catch (error) {
        if (error.response?.status !== 404) {
          logWarn("[usePlugins]", "Failed to load installed plugins for comparison:", error);
        }
      }

      availablePlugins.value = allItems.map(plugin => {
        const installed = installedPluginsMap[plugin.id];
        return installed
          ? {
              ...plugin,
              _installed: true,
              _installedVersion: installed.version || null,
            }
          : { ...plugin, _installed: false, _installedVersion: null };
      });
    } catch (error) {
      logError("[usePlugins]", "Failed to enumerate plugins from local path:", error);
      pluginInstallError.value = errorDetailMessage(
        error,
        "Failed to enumerate plugins from local path"
      );
      setTimeout(() => {
        pluginInstallError.value = "";
      }, 10000);
    } finally {
      enumeratingPlugins.value = false;
    }
  };

  // Install a single plugin from a local path (dev mode only)
  const installPluginFromLocal = async (localPath, pluginPath, force = false) => {
    installingPlugin.value = true;
    pluginInstallError.value = "";
    pluginInstallSuccess.value = "";

    try {
      const response = await pluginsApi.installPluginFromLocal(localPath, pluginPath, force);
      pluginInstallSuccess.value = "Plugin installed successfully!";
      // Mark the installed plugin in-place so the list stays visible
      const installedId = response.manifest?.id || pluginPath;
      const idx = availablePlugins.value.findIndex(
        p => p.id === installedId || p.path === pluginPath
      );
      if (idx !== -1) {
        availablePlugins.value[idx] = {
          ...availablePlugins.value[idx],
          _installed: true,
          _installedVersion: response.manifest?.version || availablePlugins.value[idx].version,
        };
      }

      await loadPlugins();

      setTimeout(() => {
        pluginInstallSuccess.value = "";
      }, 5000);
      return [installedId];
    } catch (error) {
      pluginInstallError.value = errorDetailMessage(
        error,
        "Failed to install plugin from local path"
      );
      setTimeout(() => {
        pluginInstallError.value = "";
      }, 10000);
      return [];
    } finally {
      installingPlugin.value = false;
    }
  };

  // Install multiple plugins from a local path (dev mode only)
  const installPluginsFromLocal = async (plugins, localPath) => {
    installingPlugin.value = true;
    pluginInstallError.value = "";
    pluginInstallSuccess.value = "";

    const results = { success: [], failed: [] };

    try {
      for (const plugin of plugins) {
        try {
          const response = await pluginsApi.installPluginFromLocal(localPath, plugin.path, false);
          results.success.push({
            id: plugin.id,
            name: plugin.name || plugin.id,
            response,
          });
        } catch (error) {
          results.failed.push({
            id: plugin.id,
            name: plugin.name || plugin.id,
            error: errorDetailMessage(error, "Unknown error"),
          });
        }
      }

      if (results.success.length > 0 && results.failed.length === 0) {
        pluginInstallSuccess.value = `Successfully installed ${results.success.length} plugin(s): ${results.success.map(s => s.name).join(", ")}`;
      } else if (results.success.length > 0) {
        pluginInstallSuccess.value = `Successfully installed ${results.success.length} plugin(s): ${results.success.map(s => s.name).join(", ")}`;
        pluginInstallError.value = `Failed to install ${results.failed.length} plugin(s): ${results.failed.map(f => f.name).join(", ")}`;
      } else {
        pluginInstallError.value = `Failed to install ${results.failed.length} plugin(s): ${results.failed.map(f => `${f.name}: ${f.error}`).join("; ")}`;
      }

      // Mark installed plugins in-place so the list stays visible
      for (const s of results.success) {
        const idx = availablePlugins.value.findIndex(
          p => p.id === s.id || p.path === s.response?.manifest?.id
        );
        if (idx !== -1) {
          availablePlugins.value[idx] = {
            ...availablePlugins.value[idx],
            _installed: true,
            _installedVersion: s.response?.manifest?.version || availablePlugins.value[idx].version,
          };
        }
      }

      if (results.success.length > 0) await loadPlugins();

      setTimeout(() => {
        pluginInstallSuccess.value = "";
        pluginInstallError.value = "";
      }, 10000);
    } catch (error) {
      pluginInstallError.value = errorDetailMessage(
        error,
        "Failed to install plugins from local path"
      );
      setTimeout(() => {
        pluginInstallError.value = "";
      }, 10000);
    } finally {
      installingPlugin.value = false;
    }
    return results.success.map(s => s.response?.manifest?.id || s.id);
  };

  // Uninstall plugin
  const uninstallPlugin = async (pluginId, pluginType = null) => {
    try {
      await pluginsApi.uninstallPlugin(pluginId, pluginType);
      // Gone on the server: drop it now, and let no earlier load bring it back.
      oldestWritable = lastLoad + 1;
      plugins.value = plugins.value.filter(p => p.id !== pluginId);
      unloadedPlugins.value = unloadedPlugins.value.filter(p => p.id !== pluginId);
      await loadPlugins();
    } catch (error) {
      logError("[usePlugins]", "Failed to uninstall plugin:", error);
      throw error;
    }
  };

  const loadPluginConfig = async pluginId => {
    try {
      const config = await pluginsApi.getPluginConfig(pluginId);
      pluginConfigs.value[pluginId] = config;
      pluginFormData.value[pluginId] = { ...config };
      return config;
    } catch (error) {
      logError("[usePlugins]", `Failed to load config for plugin ${pluginId}:`, error);
      throw error;
    }
  };

  const updatePluginFormValue = (pluginId, key, value) => {
    if (!pluginFormData.value[pluginId]) {
      pluginFormData.value[pluginId] = {};
    }
    pluginFormData.value[pluginId][key] = value;
  };

  const savePluginConfig = async pluginId => {
    savingPlugin.value = pluginId;
    pluginSaveStatus.value[pluginId] = null;

    try {
      const config = pluginFormData.value[pluginId] || {};
      await pluginsApi.updatePlugin(pluginId, config);
      const normalizedConfig = await loadPluginConfig(pluginId);
      pluginConfigs.value[pluginId] = { ...normalizedConfig };
      pluginFormData.value[pluginId] = { ...normalizedConfig };
      await loadPlugins();
      await useWebServicesStore().fetchServices();
      pluginSaveStatus.value[pluginId] = {
        success: true,
        message: "Saved.",
      };
      setTimeout(() => {
        pluginSaveStatus.value[pluginId] = null;
      }, 5000);
    } catch (error) {
      logError("[usePlugins]", `Failed to save config for plugin ${pluginId}:`, error);
      pluginSaveStatus.value[pluginId] = {
        success: false,
        message: errorDetailMessage(error, "Failed to save configuration"),
      };
      throw error;
    } finally {
      savingPlugin.value = null;
    }
  };

  const testPluginConnection = async pluginId => {
    testingPlugin.value[pluginId] = true;
    pluginTestStatus.value[pluginId] = null;

    try {
      const testConfig = pluginFormData.value[pluginId] || {};
      const response = await pluginsApi.testPlugin(pluginId, testConfig);
      pluginTestStatus.value[pluginId] = {
        success: response.success || false,
        message: response.message || "Test completed",
      };
      return response;
    } catch (error) {
      logError("[usePlugins]", `Failed to test plugin ${pluginId}:`, error);
      pluginTestStatus.value[pluginId] = {
        success: false,
        message: errorDetailMessage(error, "Test failed"),
      };
      throw error;
    } finally {
      testingPlugin.value[pluginId] = false;
    }
  };

  const fetchPluginNow = async pluginId => {
    fetchingPlugin.value[pluginId] = true;
    pluginFetchStatus.value[pluginId] = null;

    try {
      const response = await pluginsApi.fetchPlugin(pluginId);
      pluginFetchStatus.value[pluginId] = {
        success: true,
        message: "Fetch initiated successfully",
      };
      return response;
    } catch (error) {
      logError("[usePlugins]", `Failed to fetch plugin ${pluginId}:`, error);
      pluginFetchStatus.value[pluginId] = {
        success: false,
        message: errorDetailMessage(error, "Failed to initiate fetch"),
      };
      throw error;
    } finally {
      fetchingPlugin.value[pluginId] = false;
    }
  };

  // Toggle plugin enabled state
  const togglePlugin = async (pluginId, enabled) => {
    let outcome = null;
    try {
      await pluginsApi.updatePluginConfig(pluginId, { enabled });

      // Update local state immediately (optimistic update)
      const plugin = plugins.value.find(p => p.id === pluginId);
      if (plugin) {
        plugin.enabled = enabled;
      }
      reloadIfLoading();

      // Turning on starts the instances that are themselves enabled (a paused one
      // would answer /start with a 400), working from a fresh list because the
      // cached one may not be loaded yet. A failed start does not undo the turn-on:
      // the plugin stays on and the caller is told how many instances did not start
      // (calvin-zbcg).
      if (enabled) {
        let instances = pluginInstances.value[pluginId] || [];
        try {
          instances = (await pluginsApi.getPluginInstances(pluginId)).instances || instances;
        } catch (error) {
          logError("[usePlugins]", `Failed to list instances of ${pluginId}:`, error);
        }
        const startable = instances.filter(instance => instance.enabled !== false);
        const results = await Promise.allSettled(
          startable.map(instance => pluginsApi.startPluginInstance(instance.id))
        );
        outcome = {
          started: results.filter(r => r.status === "fulfilled").length,
          failed: results.filter(r => r.status === "rejected").length,
        };
        results.forEach(r => {
          if (r.status === "rejected") {
            logError("[usePlugins]", `Failed to start an instance of ${pluginId}:`, r.reason);
          }
        });
      }
      // If disabling and there are instances, stop them all
      if (
        !enabled &&
        pluginInstances.value[pluginId] &&
        pluginInstances.value[pluginId].length > 0
      ) {
        const instances = pluginInstances.value[pluginId];
        const promises = instances.map(instance => pluginsApi.stopPluginInstance(instance.id));
        await Promise.all(promises);
      }

      // A load made since the change above asked before the starts and stops.
      reloadIfLoading();

      // Only reload instances for this specific plugin to update running status
      // This avoids reloading the entire plugins list
      try {
        const instancesResponse = await pluginsApi.getPluginInstances(pluginId);
        pluginInstances.value[pluginId] = instancesResponse.instances || [];
      } catch (error) {
        logError("[usePlugins]", `Failed to reload instances for plugin ${pluginId}:`, error);
      }
      return outcome;
    } catch (error) {
      logError("[usePlugins]", "Failed to toggle plugin:", error);
      // Revert optimistic update on error
      const plugin = plugins.value.find(p => p.id === pluginId);
      if (plugin) {
        plugin.enabled = !enabled;
      }
      throw error;
    }
  };

  // Update service plugin display order
  const updatePluginOrder = async (pluginId, order) => {
    try {
      const currentConfig = pluginConfigs.value[pluginId] || {};
      const updatedConfig = { ...currentConfig, display_order: order };

      // Clean config values (ensure strings, not objects)
      const cleanedConfig = {};
      for (const [key, value] of Object.entries(updatedConfig)) {
        if (key === "display_order") {
          cleanedConfig[key] = String(value);
        } else if (value === null || value === undefined) {
          cleanedConfig[key] = "";
        } else if (typeof value === "object") {
          cleanedConfig[key] = value.value || value.default || "";
        } else {
          cleanedConfig[key] = String(value);
        }
      }

      await pluginsApi.updatePlugin(pluginId, cleanedConfig);
      pluginConfigs.value[pluginId] = cleanedConfig;
      pluginDisplayOrders.value[pluginId] = order;
    } catch (error) {
      logError("[usePlugins]", `Failed to update order for plugin ${pluginId}:`, error);
      throw error;
    }
  };

  // Update image plugin display order
  const updateImagePluginOrder = async (pluginId, order) => {
    try {
      const currentConfig = pluginConfigs.value[pluginId] || {};
      const updatedConfig = { ...currentConfig, display_order: order };

      // Clean config values (ensure strings, not objects)
      const cleanedConfig = {};
      for (const [key, value] of Object.entries(updatedConfig)) {
        if (key === "display_order") {
          cleanedConfig[key] = String(value);
        } else if (value === null || value === undefined) {
          cleanedConfig[key] = "";
        } else if (typeof value === "object") {
          cleanedConfig[key] = value.value || value.default || "";
        } else {
          cleanedConfig[key] = String(value);
        }
      }

      await pluginsApi.updatePlugin(pluginId, cleanedConfig);
      pluginConfigs.value[pluginId] = cleanedConfig;
      imagePluginDisplayOrders.value[pluginId] = order;
    } catch (error) {
      logError("[usePlugins]", `Failed to update order for image plugin ${pluginId}:`, error);
      throw error;
    }
  };

  // Update instance order for a plugin
  const updateInstanceOrder = async (pluginId, newOrder) => {
    try {
      const instanceOrders = {};
      newOrder.forEach((instance, index) => {
        instanceOrders[instance.id] = index;
      });
      await pluginsApi.updatePluginInstanceOrder(pluginId, instanceOrders);
      // Reload instances to get updated order
      const instancesResponse = await pluginsApi.getPluginInstances(pluginId);
      pluginInstances.value[pluginId] = instancesResponse.instances || [];
    } catch (error) {
      logError("[usePlugins]", `Failed to update instance order for ${pluginId}:`, error);
      throw error;
    }
  };

  // Update image instance order for a plugin
  const updateImageInstanceOrder = async (pluginId, newOrder) => {
    try {
      const instanceOrders = {};
      newOrder.forEach((instance, index) => {
        instanceOrders[instance.id] = index;
      });
      await pluginsApi.updatePluginInstanceOrder(pluginId, instanceOrders);
      // Reload instances to get updated order
      const instancesResponse = await pluginsApi.getPluginInstances(pluginId);
      pluginInstances.value[pluginId] = instancesResponse.instances || [];
    } catch (error) {
      logError("[usePlugins]", `Failed to update image instance order for ${pluginId}:`, error);
      throw error;
    }
  };

  return {
    // State
    plugins,
    unloadedPlugins,
    pluginInstances,
    pluginConfigs,
    pluginDisplayOrders,
    imagePluginDisplayOrders,
    loadingPlugins,
    installingPlugin,
    enumeratingPlugins,
    selectedPluginZip,
    githubRepoUrl,
    githubBranch,
    availablePlugins,
    catalogPlugins,
    catalogEnumerating,
    catalogError,
    pluginInstallError,
    pluginInstallSuccess,
    pluginBranchSwitched,
    pluginActualBranch,
    expandedPlugins,
    pluginFormData,
    savingPlugin,
    testingPlugin,
    fetchingPlugin,
    pluginSaveStatus,
    pluginTestStatus,
    pluginFetchStatus,
    // Computed
    imagePlugins,
    sortedPluginCategories,
    // Methods
    loadPlugins,
    installPluginFromZip,
    enumeratePluginsFromGitHub,
    enumerateCatalogPlugins,
    installPluginFromGitHub,
    installPluginsFromGitHub,
    enumeratePluginsFromLocal,
    installPluginFromLocal,
    installPluginsFromLocal,
    uninstallPlugin,
    loadPluginConfig,
    updatePluginFormValue,
    savePluginConfig,
    testPluginConnection,
    fetchPluginNow,
    togglePlugin,
    updatePluginOrder,
    updateImagePluginOrder,
    updateInstanceOrder,
    updateImageInstanceOrder,
  };
}
