'use strict';

var AppConfig = (() => {
  const DEFAULT_CONFIG = {
    baseUrl: '//',
    whseId: '1',
    whseName: '1',
    ownerId: '1',
    ownerName: '1',
    defaultStatus: 'PLANED',
    pageSize: 200,
    maxPages: 100,
    printerId: '2',
    printerCopies: 4,
    autoLoadOrdersDefault: true
  };

  const CONFIG_STORAGE_KEY = 'wms_app_config';

  function sanitizeConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const baseUrl = String(src.baseUrl || DEFAULT_CONFIG.baseUrl).trim().replace(/\/+$/, '');
    const pageSize = Math.max(10, Math.min(1000, Number(src.pageSize) || DEFAULT_CONFIG.pageSize));
    const maxPages = Math.max(1, Math.min(500, Number(src.maxPages) || DEFAULT_CONFIG.maxPages));
    const printerCopies = Math.max(1, Math.min(50, Number(src.printerCopies) || DEFAULT_CONFIG.printerCopies));

    return {
      baseUrl: baseUrl || DEFAULT_CONFIG.baseUrl,
      whseId: String(src.whseId ?? DEFAULT_CONFIG.whseId).trim() || '1',
      whseName: String(src.whseName ?? DEFAULT_CONFIG.whseName).trim() || '1',
      ownerId: String(src.ownerId ?? DEFAULT_CONFIG.ownerId).trim() || '1',
      ownerName: String(src.ownerName ?? DEFAULT_CONFIG.ownerName).trim() || '1',
      defaultStatus: String(src.defaultStatus ?? DEFAULT_CONFIG.defaultStatus).trim() || 'PLANED',
      pageSize,
      maxPages,
      printerId: String(src.printerId ?? DEFAULT_CONFIG.printerId).trim() || '2',
      printerCopies,
      autoLoadOrdersDefault:
        typeof src.autoLoadOrdersDefault === 'boolean'
          ? src.autoLoadOrdersDefault
          : DEFAULT_CONFIG.autoLoadOrdersDefault
    };
  }

  async function loadConfig() {
    try {
      const saved = await chrome.storage.local.get([CONFIG_STORAGE_KEY]);
      return sanitizeConfig(saved[CONFIG_STORAGE_KEY]);
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  async function saveConfig(nextConfig) {
    const clean = sanitizeConfig(nextConfig);
    await chrome.storage.local.set({ [CONFIG_STORAGE_KEY]: clean });
    return clean;
  }

  async function resetConfig() {
    const clean = { ...DEFAULT_CONFIG };
    await chrome.storage.local.set({ [CONFIG_STORAGE_KEY]: clean });
    return clean;
  }

  return {
    DEFAULT_CONFIG,
    CONFIG_STORAGE_KEY,
    sanitizeConfig,
    loadConfig,
    saveConfig,
    resetConfig
  };
})();

if (typeof globalThis !== 'undefined') {
  globalThis.AppConfig = AppConfig;
}
