'use strict';

window.AppUtils = (() => {
  const STORAGE_KEYS = {
    GROUPS_CACHE: 'wms_groups_cache',
    SELECTED_GROUP: 'wms_selected_group',
    GROUP_FILTER: 'wms_group_filter',
    MODEL_TEXT: 'wms_model_text',
    NUMBER_TEXT: 'wms_number_text',
    AUTO_LOAD_ORDERS: 'wms_auto_load_orders',
    HISTORY: 'wms_transport_history',
    JOB_STATE: 'wms_bg_job_state'
  };

  function $(id) {
    return document.getElementById(id);
  }

  function toNullableString(value) {
    const trimmed = String(value ?? '').trim();
    return trimmed === '' ? null : trimmed;
  }

  function formatDateTime(isoString) {
    try {
      const d = new Date(isoString);
      return d.toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return isoString || '';
    }
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportHistoryCsv(history) {
    const header = [
      'Дата и время',
      'ID машины',
      'Номер рейса',
      'Направление',
      'Reference1',
      'Модель',
      'Номер авто',
      'Кол-во заказов',
      'ID заказов'
    ];
    const escapeCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = history.map((item) => [
      item.createdAt,
      item.transportId,
      item.transportNumber,
      item.direction,
      item.reference1,
      item.model || '',
      item.number || '',
      item.ordersCount ?? 0,
      (item.orderIds || []).join(', ')
    ].map(escapeCsv).join(';'));

    const csvContent = '\uFEFF' + [header.map(escapeCsv).join(';'), ...rows].join('\r\n');
    downloadFile(`wms-transports-${Date.now()}.csv`, csvContent, 'text/csv;charset=utf-8');
  }

  function exportHistoryJson(history) {
    const jsonContent = JSON.stringify(history, null, 2);
    downloadFile(`wms-transports-${Date.now()}.json`, jsonContent, 'application/json;charset=utf-8');
  }

  function exportConfigJson(configObj) {
    const jsonContent = JSON.stringify(configObj, null, 2);
    downloadFile('wms-transport-config.json', jsonContent, 'application/json;charset=utf-8');
  }

  async function storageGet(keys) {
    return chrome.storage.local.get(keys);
  }

  async function storageSet(data) {
    return chrome.storage.local.set(data);
  }

  return {
    STORAGE_KEYS,
    $,
    toNullableString,
    formatDateTime,
    exportHistoryCsv,
    exportHistoryJson,
    exportConfigJson,
    storageGet,
    storageSet
  };
})();
