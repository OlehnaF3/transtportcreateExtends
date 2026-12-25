'use strict';

importScripts('config.js', 'api.js');

const BG_KEYS = {
  HISTORY: 'wms_transport_history',
  JOB_STATE: 'wms_bg_job_state',
  LAST_TOKEN: 'wms_last_token'
};

async function resolveToken(providedToken) {
  if (providedToken) {
    await chrome.storage.local.set({ [BG_KEYS.LAST_TOKEN]: providedToken });
    return providedToken;
  }
  const tabToken = await WmsApi.getTokenFromActiveTab();
  if (tabToken) {
    await chrome.storage.local.set({ [BG_KEYS.LAST_TOKEN]: tabToken });
    return tabToken;
  }
  const saved = await chrome.storage.local.get([BG_KEYS.LAST_TOKEN]);
  return saved[BG_KEYS.LAST_TOKEN] || '';
}

async function updateJobState(patch) {
  const saved = await chrome.storage.local.get([BG_KEYS.JOB_STATE]);
  const prev = saved[BG_KEYS.JOB_STATE] || {};
  const next = { ...prev, ...patch, updatedAt: Date.now() };
  await chrome.storage.local.set({ [BG_KEYS.JOB_STATE]: next });
  return next;
}

async function appendHistoryRecord(record) {
  const saved = await chrome.storage.local.get([BG_KEYS.HISTORY]);
  const list = Array.isArray(saved[BG_KEYS.HISTORY]) ? saved[BG_KEYS.HISTORY] : [];
  list.unshift({
    createdAt: new Date().toISOString(),
    ...record
  });
  await chrome.storage.local.set({ [BG_KEYS.HISTORY]: list.slice(0, 200) });
}

function filterFreeOrdersByDirection(allOrders, directionName) {
  const target = String(directionName || '').trim().toLowerCase();
  return allOrders.filter(
    (o) => o.id && !o.transportId && o.reference3.toLowerCase() === target
  );
}

async function runSingleCreateJob(payload) {
  const { directionName, model, customNumber, autoLoad, preloadedOrderIds, token: rawToken } = payload;
  await updateJobState({
    running: true,
    statusText: 'Создаём машину в фоне…',
    statusType: '',
    clearForm: false
  });

  try {
    const cfg = await AppConfig.loadConfig();
    const token = await resolveToken(rawToken);
    const created = await WmsApi.createTransport(token, cfg, {
      directionName,
      model,
      number: customNumber
    });

    let attachedIds = [];
    if (autoLoad && directionName) {
      let orderIds = Array.isArray(preloadedOrderIds) ? preloadedOrderIds : null;
      if (!orderIds) {
        const allOrders = await WmsApi.getAllIncompleteOrders(token, cfg);
        orderIds = filterFreeOrdersByDirection(allOrders, directionName).map((o) => o.id);
      }
      if (orderIds.length > 0) {
        await updateJobState({
          running: true,
          statusText: `Машина создана (рейс №${created.transportNumber}). Привязываем заказы (${orderIds.length})…`,
          statusType: ''
        });
        await WmsApi.attachOrdersToTransport(token, cfg, created.id, orderIds);
        attachedIds = orderIds;
      }
    }

    await appendHistoryRecord({
      transportId: created.id,
      transportNumber: created.transportNumber,
      direction: directionName || '',
      reference1: created.reference1 || '',
      model: created.model || '',
      number: created.number || '',
      ordersCount: attachedIds.length,
      orderIds: attachedIds
    });

    const msg =
      attachedIds.length > 0
        ? `Готово! Создан рейс №${created.transportNumber} (${created.number}), привязано заказов: ${attachedIds.length}.`
        : `Готово! Создан рейс №${created.transportNumber} (${created.number}).`;

    await updateJobState({
      running: false,
      statusText: msg,
      statusType: 'ok',
      clearForm: true,
      auditContext: null
    });
  } catch (err) {
    await updateJobState({
      running: false,
      statusText: `Ошибка создания: ${WmsApi.extractErrorMessage(err)}`,
      statusType: 'err',
      clearForm: false
    });
  }
}

async function runAttachExistingJob(payload) {
  const { targetTransport, directionName, orderIds, token: rawToken } = payload;
  await updateJobState({
    running: true,
    statusText: `Привязываем заказы (${orderIds.length}) к рейсу №${targetTransport.transportNumber || targetTransport.id}…`,
    statusType: '',
    clearForm: false
  });

  try {
    const cfg = await AppConfig.loadConfig();
    const token = await resolveToken(rawToken);
    await WmsApi.attachOrdersToTransport(token, cfg, targetTransport.id, orderIds);

    await appendHistoryRecord({
      transportId: targetTransport.id,
      transportNumber: targetTransport.transportNumber || targetTransport.id,
      direction: directionName || '',
      reference1: targetTransport.reference1 || directionName || '',
      model: '',
      number: targetTransport.number || '',
      ordersCount: orderIds.length,
      orderIds
    });

    await updateJobState({
      running: false,
      statusText: `Готово! К рейсу №${targetTransport.transportNumber || targetTransport.id} привязано заказов: ${orderIds.length}.`,
      statusType: 'ok',
      clearForm: true,
      auditContext: null
    });
  } catch (err) {
    await updateJobState({
      running: false,
      statusText: `Ошибка привязки: ${WmsApi.extractErrorMessage(err)}`,
      statusType: 'err',
      clearForm: false
    });
  }
}

async function runAuditStepJob(payload) {
  const { step, selectedItems, remainingToCreate, token: rawToken } = payload;
  await updateJobState({
    running: true,
    statusText: 'Выполняем массовую обработку в фоне…',
    statusType: '',
    clearForm: false
  });

  try {
    const cfg = await AppConfig.loadConfig();
    const token = await resolveToken(rawToken);

    if (step === 'ATTACH_EXISTING') {
      let totalAttached = 0;
      for (let i = 0; i < selectedItems.length; i++) {
        const item = selectedItems[i];
        await updateJobState({
          running: true,
          statusText: `Привязываем расходы (${i + 1}/${selectedItems.length}): ${item.direction}…`,
          statusType: ''
        });
        await WmsApi.attachOrdersToTransport(token, cfg, item.transport.id, item.orderIds);
        totalAttached += item.orderIds.length;

        await appendHistoryRecord({
          transportId: item.transport.id,
          transportNumber: item.transport.transportNumber || item.transport.id,
          direction: item.direction,
          reference1: item.transport.reference1 || item.direction,
          model: '',
          number: item.transport.number || item.direction,
          ordersCount: item.orderIds.length,
          orderIds: item.orderIds
        });
      }

      if (Array.isArray(remainingToCreate) && remainingToCreate.length > 0) {
        await updateJobState({
          running: false,
          statusText: `Привязано расходов: ${totalAttached} шт. Подтвердите создание новых машин.`,
          statusType: 'warn',
          auditContext: {
            step: 'CREATE_NEW',
            toAttachExisting: [],
            toCreateNew: remainingToCreate
          }
        });
      } else {
        await updateJobState({
          running: false,
          statusText: `Готово! К существующим машинам привязано расходов: ${totalAttached} шт.`,
          statusType: 'ok',
          auditContext: null
        });
      }
      return;
    }

    if (step === 'CREATE_NEW') {
      let createdCount = 0;
      let attachedCount = 0;

      for (let i = 0; i < selectedItems.length; i++) {
        const item = selectedItems[i];
        await updateJobState({
          running: true,
          statusText: `Создаём машину (${i + 1}/${selectedItems.length}): ${item.direction}…`,
          statusType: ''
        });

        const created = await WmsApi.createTransport(token, cfg, {
          directionName: item.direction,
          model: null,
          number: null
        });

        await WmsApi.attachOrdersToTransport(token, cfg, created.id, item.orderIds);
        createdCount++;
        attachedCount += item.orderIds.length;

        await appendHistoryRecord({
          transportId: created.id,
          transportNumber: created.transportNumber,
          direction: item.direction,
          reference1: created.reference1 || item.direction,
          model: '',
          number: created.number || item.direction,
          ordersCount: item.orderIds.length,
          orderIds: item.orderIds
        });
      }

      await updateJobState({
        running: false,
        statusText: `Готово! Создано машин: ${createdCount}, привязано расходов: ${attachedCount} шт.`,
        statusType: 'ok',
        auditContext: null
      });
    }
  } catch (err) {
    await updateJobState({
      running: false,
      statusText: `Ошибка при выполнении операции: ${WmsApi.extractErrorMessage(err)}`,
      statusType: 'err'
    });
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message?.type) return false;

  if (message.type === 'START_SINGLE_CREATE') {
    runSingleCreateJob(message.payload);
    sendResponse({ ok: true });
    return true;
  }

  if (message.type === 'START_ATTACH_EXISTING') {
    runAttachExistingJob(message.payload);
    sendResponse({ ok: true });
    return true;
  }

  if (message.type === 'START_AUDIT_STEP') {
    runAuditStepJob(message.payload);
    sendResponse({ ok: true });
    return true;
  }

  return false;
});
