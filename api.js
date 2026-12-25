'use strict';

var WmsApi = (() => {
  const PATHS = {
    COUNTER: '/api/counter/CounterService/getCounter?className=com.instock.common.pojos.Transport&field=transportNumber',
    TRANSPORT_CRUD: '/api/data/crud/transport.Transport',
    TRANSPORT_VIEW: '/api/data/flexView/transport.Transport',
    ORG_GROUP_VIEW: '/api/data/flexView/admin.OrganizationGroup',
    SO_H_VIEW: '/api/data/flexView/so.SO_H',
    LOAD_ORDERS: '/api/so/SOService/loadOrders'
  };

  const COLUMNS = {
    ORG_GROUP: ['enabled', 'name', 'id'],
    TRANSPORT: ['transport.reference1', 'transport.number', 'transport.transportNumber', 'id'],
    SO_H: ['soh.id', 'soh.transport.id', 'soh.reference3']
  };

  function getUrl(cfg, path) {
    const base = String(cfg?.baseUrl || AppConfig.DEFAULT_CONFIG.baseUrl).replace(/\/+$/, '');
    return `${base}${path}`;
  }

  function fixEncoding(str) {
    if (typeof str !== 'string') return str;
    if (/[\u4e00-\u9fff\u3400-\u4dbf]/.test(str)) {
      try {
        const bytes = new Uint8Array([...str].map((c) => c.charCodeAt(0) & 0xff));
        return new TextDecoder('utf-8').decode(bytes);
      } catch {
        return str;
      }
    }
    return str;
  }

  function extractErrorMessage(err) {
    const raw = err?.message || String(err);
    const jsonStart = raw.indexOf('{');
    if (jsonStart !== -1) {
      try {
        const parsed = JSON.parse(raw.slice(jsonStart));
        if (parsed?.message) return parsed.message;
      } catch {
        // ignore
      }
    }
    return raw;
  }

  async function getTokenFromActiveTab() {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = tabs?.[0];
    if (!tab?.id) return '';
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const readStorage = (s) => {
            try {
              return s.getItem('jwt') || s.getItem('token') || '';
            } catch {
              return '';
            }
          };
          const readCookie = () => {
            try {
              const m = document.cookie.match(/(?:^|;\s*)(?:token|jwt)=([^;]+)/);
              return m ? decodeURIComponent(m[1]) : '';
            } catch {
              return '';
            }
          };
          return readStorage(localStorage) || readStorage(sessionStorage) || readCookie() || '';
        }
      });
      const raw = results?.[0]?.result || '';
      return String(raw).replace(/^"|"$/g, '').trim();
    } catch {
      return '';
    }
  }

  function buildHeaders(token) {
    return {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/plain, */*',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    };
  }

  async function requestJson(url, options = {}) {
    const res = await fetch(url, options);
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      return text.trim();
    }
  }

  async function fetchAllFlexView(token, cfg, path, columns, filterValues, sortColumn = 'id', ascSortOrder = false) {
    const allRows = [];
    const pageSize = Number(cfg?.pageSize) || 200;
    const maxPages = Number(cfg?.maxPages) || 100;
    const url = getUrl(cfg, path);
    let page = 0;

    while (page < maxPages) {
      const json = await requestJson(url, {
        method: 'POST',
        headers: buildHeaders(token),
        body: JSON.stringify({
          filterValues,
          columns,
          sortColumn,
          ascSortOrder,
          pageSize: String(pageSize),
          pageNumber: page
        })
      });

      const pageRows = (json.data || []).map((row) => {
        const mapped = {};
        columns.forEach((col, idx) => {
          mapped[col] = fixEncoding(row[idx]);
        });
        return mapped;
      });

      allRows.push(...pageRows);
      const total = typeof json?.resultSize === 'number' ? json.resultSize : allRows.length;
      if (pageRows.length === 0 || allRows.length >= total) break;
      page++;
    }

    return allRows;
  }

  async function getAllOrganizationGroups(token, cfg) {
    return fetchAllFlexView(
      token,
      cfg,
      PATHS.ORG_GROUP_VIEW,
      COLUMNS.ORG_GROUP,
      { enabled: 'true' },
      'name',
      true
    );
  }

  async function getNextTransportNumber(token, cfg) {
    const json = await requestJson(getUrl(cfg, PATHS.COUNTER), {
      method: 'GET',
      headers: buildHeaders(token)
    });

    let num = null;
    if (typeof json === 'string' || typeof json === 'number') {
      num = json;
    } else if (json && typeof json === 'object') {
      num = json?.data?.transportNumber ?? json?.data?.value ?? json?.data ?? json?.value ?? json?.transportNumber;
    }

    if (num == null || String(num).trim() === '') {
      throw new Error('Не удалось получить номер рейса из счётчика');
    }
    return String(num).trim();
  }

  function buildTransportPayload(transportNumber, cfg, { directionName = null, model = null, number = null } = {}) {
    const resolvedNumber = number || directionName || null;
    return {
      data: {
        transportNumber,
        'whse.name': cfg?.whseName || '1',
        'owner.name': cfg?.ownerName || '1',
        multiOwner: false,
        exitAllowed: true,
        allowedUnload: true,
        allowedIn: true,
        status: cfg?.defaultStatus || 'PLANED',
        'pass.number': null,
        'stage.label': null,
        transportType: null,
        uiTransportDescription: null,
        'vehicle.tag': null,
        'driver.fio': null,
        model: model || null,
        number: resolvedNumber,
        trailerNumber: null,
        sealNumber: null,
        volume: null,
        fio: null,
        driverPhone: null,
        driverPassport: null,
        driverLicense: null,
        expectedDate: null,
        planStartDockDate: null,
        planDockDuration: null,
        planStopDockDate: null,
        'parkingZone.name': null,
        'parkingSpace.label': null,
        pickPriority: null,
        arriveDate: null,
        enterDate: null,
        factStartDockDate: null,
        factStopDockDate: null,
        exitDate: null,
        reference1: directionName || null,
        reference2: null,
        reference3: null,
        reference4: null,
        reference5: null,
        reference6: null,
        reference7: null,
        reference8: null,
        reference9: null,
        reference10: null,
        weighingDateIn: null,
        weightIn: null,
        problem: false,
        weighingDateOut: null,
        weightOut: null,
        'whse.id': cfg?.whseId || '1',
        'owner.id': cfg?.ownerId || '1',
        'pass.id': null,
        'stage.id': null,
        'vehicle.id': null,
        'driver.id': null,
        'parkingZone.id': null,
        'parkingSpace.id': null,
        loaders: ''
      },
      operation: 'ADD',
      version: 1
    };
  }

  async function createTransport(token, cfg, params) {
    const transportNumber = await getNextTransportNumber(token, cfg);
    const payload = buildTransportPayload(transportNumber, cfg, params);
    const result = await requestJson(getUrl(cfg, PATHS.TRANSPORT_CRUD), {
      method: 'POST',
      headers: buildHeaders(token),
      body: JSON.stringify(payload)
    });

    const createdId = result?.data?.id ?? result?.id;
    if (!createdId) {
      throw new Error('Сервер создал запись, но не вернул ID машины');
    }

    return {
      id: String(createdId),
      transportNumber,
      number: payload.data.number,
      reference1: payload.data.reference1,
      model: payload.data.model
    };
  }

  async function getAllOpenTransports(token, cfg) {
    const rows = await fetchAllFlexView(
      token,
      cfg,
      PATHS.TRANSPORT_VIEW,
      COLUMNS.TRANSPORT,
      { 'transport.complete': 'false' },
      'id',
      false
    );
    return rows.map((r) => ({
      id: String(r.id || '').trim(),
      number: String(r['transport.number'] || '').trim(),
      reference1: String(r['transport.reference1'] || '').trim(),
      transportNumber: String(r['transport.transportNumber'] || '').trim()
    }));
  }

  async function getAllIncompleteOrders(token, cfg) {
    const rows = await fetchAllFlexView(
      token,
      cfg,
      PATHS.SO_H_VIEW,
      COLUMNS.SO_H,
      { 'soh.complete': 'false' },
      'soh.id',
      false
    );

    return rows.map((r) => ({
      id: String(r['soh.id'] || '').trim(),
      transportId: String(r['soh.transport.id'] || '').trim(),
      reference3: String(r['soh.reference3'] || '').trim()
    }));
  }

  async function attachOrdersToTransport(token, cfg, transportId, orderIds) {
    if (!orderIds || orderIds.length === 0) return null;
    const printerId = String(cfg?.printerId || '2');
    const printerCopies = Number(cfg?.printerCopies) || 4;

    return requestJson(getUrl(cfg, PATHS.LOAD_ORDERS), {
      method: 'POST',
      headers: buildHeaders(token),
      body: JSON.stringify({
        ids: orderIds,
        transportID: String(transportId),
        docs: {
          reportInstance: [],
          ids: orderIds,
          byReports: false,
          formProperty: 'com.instock.common.pojos.VT_SO_H',
          printers: { [printerId]: printerCopies }
        }
      })
    });
  }

  return {
    extractErrorMessage,
    getTokenFromActiveTab,
    getAllOrganizationGroups,
    createTransport,
    getAllOpenTransports,
    getAllIncompleteOrders,
    attachOrdersToTransport
  };
})();

if (typeof globalThis !== 'undefined') {
  globalThis.WmsApi = WmsApi;
}
