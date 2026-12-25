'use strict';

(() => {
  const {
    STORAGE_KEYS,
    $,
    toNullableString,
    formatDateTime,
    exportHistoryCsv,
    exportHistoryJson,
    exportConfigJson,
    storageGet,
    storageSet
  } = window.AppUtils;

  const {
    extractErrorMessage,
    getTokenFromActiveTab,
    getAllOrganizationGroups,
    getAllOpenTransports,
    getAllIncompleteOrders
  } = WmsApi;

  let currentConfig = { ...AppConfig.DEFAULT_CONFIG };
  let groupsCache = [];
  let filteredGroups = [];
  let activeComboIndex = -1;
  let historyCache = [];
  let isBusy = false;
  let singleCardContext = null;
  let auditContext = null;

  function setStatus(text, type = '') {
    const box = $('statusBox');
    if (!text) {
      box.textContent = '';
      box.className = 'status';
      return;
    }
    box.textContent = text;
    box.className = `status show ${type}`.trim();
  }

  function hideActionCards() {
    $('singleActionCard').classList.remove('show');
    $('auditActionCard').classList.remove('show');
    $('auditFilterInput').value = '';
    singleCardContext = null;
    auditContext = null;
  }

  function setButtonsDisabled(disabled) {
    isBusy = disabled;
    $('runBtn').disabled = disabled;
    $('findOrdersBtn').disabled = disabled;
    $('auditOrdersBtn').disabled = disabled;
    $('groupsBtn').disabled = disabled;
    $('attachExistingBtn').disabled = disabled;
    $('createAnywayBtn').disabled = disabled;
    $('confirmAuditBtn').disabled = disabled;
  }

  function updateServerBadge() {
    try {
      const u = new URL(currentConfig.baseUrl);
      $('serverBadge').textContent = `(${u.host})`;
    } catch {
      $('serverBadge').textContent = currentConfig.baseUrl ? `(${currentConfig.baseUrl})` : '';
    }
  }

  // --- Работа с конфигом ---
  function fillConfigForm(cfg) {
    $('cfgBaseUrl').value = cfg.baseUrl;
    $('cfgWhseId').value = cfg.whseId;
    $('cfgWhseName').value = cfg.whseName;
    $('cfgOwnerId').value = cfg.ownerId;
    $('cfgOwnerName').value = cfg.ownerName;
    $('cfgDefaultStatus').value = cfg.defaultStatus;
    $('cfgPageSize').value = String(cfg.pageSize);
    $('cfgPrinterId').value = cfg.printerId;
    $('cfgPrinterCopies').value = String(cfg.printerCopies);
    $('cfgRawJson').value = JSON.stringify(cfg, null, 2);
  }

  function readConfigFromInputs() {
    return AppConfig.sanitizeConfig({
      ...currentConfig,
      baseUrl: $('cfgBaseUrl').value,
      whseId: $('cfgWhseId').value,
      whseName: $('cfgWhseName').value,
      ownerId: $('cfgOwnerId').value,
      ownerName: $('cfgOwnerName').value,
      defaultStatus: $('cfgDefaultStatus').value,
      pageSize: Number($('cfgPageSize').value),
      printerId: $('cfgPrinterId').value,
      printerCopies: Number($('cfgPrinterCopies').value)
    });
  }

  function syncInputsToRawJson() {
    const next = readConfigFromInputs();
    $('cfgRawJson').value = JSON.stringify(next, null, 2);
  }

  function renderHistory() {
    $('historyBtn').textContent = `История (${historyCache.length})`;
    const tbody = $('historyBody');
    tbody.innerHTML = '';

    if (historyCache.length === 0) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="5" style="text-align:center;opacity:0.7;">Записей пока нет</td>';
      tbody.appendChild(tr);
      return;
    }

    historyCache.forEach((item) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${formatDateTime(item.createdAt)}</td>
        <td>${item.transportNumber || item.transportId || '—'}</td>
        <td>${item.direction || '—'}</td>
        <td>${item.number || '—'}</td>
        <td>${item.ordersCount ?? 0}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  async function resetFormFields() {
    $('groupInput').value = '';
    $('groupValue').value = '';
    $('modelInput').value = '';
    $('numberInput').value = '';
    filterGroups('');
    await storageSet({
      [STORAGE_KEYS.SELECTED_GROUP]: '',
      [STORAGE_KEYS.GROUP_FILTER]: '',
      [STORAGE_KEYS.MODEL_TEXT]: '',
      [STORAGE_KEYS.NUMBER_TEXT]: ''
    });
  }

  // --- Синхронизация состояния фонового воркера ---
  async function applyJobState(jobState) {
    if (!jobState) return;
    setButtonsDisabled(Boolean(jobState.running));
    if (jobState.statusText) {
      setStatus(jobState.statusText, jobState.statusType || '');
    }
    if (jobState.clearForm) {
      await resetFormFields();
      await storageSet({
        [STORAGE_KEYS.JOB_STATE]: { ...jobState, clearForm: false }
      });
    }
    if (!jobState.running && jobState.auditContext) {
      auditContext = jobState.auditContext;
      $('auditFilterInput').value = '';
      renderAuditStep();
    }
  }

  // --- Combobox направлений ---
  function getSelectedGroup() {
    const id = $('groupValue').value;
    if (!id) return null;
    return groupsCache.find((g) => String(g.id) === String(id)) || null;
  }

  function renderComboList() {
    const listEl = $('groupList');
    listEl.innerHTML = '';

    if (filteredGroups.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'combo-item';
      empty.style.opacity = '0.7';
      empty.textContent = 'Совпадений не найдено';
      listEl.appendChild(empty);
      return;
    }

    filteredGroups.forEach((g, idx) => {
      const div = document.createElement('div');
      div.className = 'combo-item' + (idx === activeComboIndex ? ' active' : '');
      div.textContent = g.name;
      div.addEventListener('mousedown', (e) => {
        e.preventDefault();
        selectGroup(g);
      });
      listEl.appendChild(div);
    });
  }

  function filterGroups(queryText) {
    const q = String(queryText || '').trim().toLowerCase();
    filteredGroups = q
      ? groupsCache.filter((g) => String(g.name || '').trim().toLowerCase().startsWith(q))
      : [...groupsCache];

    activeComboIndex = filteredGroups.length > 0 ? 0 : -1;

    const countEl = $('filterCount');
    if (groupsCache.length === 0) {
      countEl.textContent = '';
    } else if (q) {
      countEl.textContent = `Найдено направлений: ${filteredGroups.length} из ${groupsCache.length}`;
    } else {
      countEl.textContent = `Доступно направлений: ${groupsCache.length}`;
    }

    renderComboList();
  }

  function openCombo() {
    filterGroups($('groupInput').value);
    $('groupList').classList.add('open');
  }

  function closeCombo() {
    $('groupList').classList.remove('open');
  }

  async function selectGroup(group) {
    $('groupInput').value = group ? group.name : '';
    $('groupValue').value = group ? String(group.id) : '';
    closeCombo();
    await storageSet({
      [STORAGE_KEYS.SELECTED_GROUP]: group ? String(group.id) : '',
      [STORAGE_KEYS.GROUP_FILTER]: group ? group.name : ''
    });
  }

  async function loadGroups(silent = false) {
    if (!silent) {
      setStatus('Обновляем список направлений…');
    }
    try {
      const token = await getTokenFromActiveTab();
      const rows = await getAllOrganizationGroups(token, currentConfig);
      groupsCache = rows;
      await storageSet({ [STORAGE_KEYS.GROUPS_CACHE]: rows });

      const currentId = $('groupValue').value;
      const matched = rows.find((g) => String(g.id) === String(currentId));
      if (matched) {
        $('groupInput').value = matched.name;
      }
      filterGroups($('groupInput').value);

      if (!silent) {
        setStatus(`Список направлений обновлён (${rows.length}).`, 'ok');
      }
    } catch (err) {
      if (!silent) {
        setStatus(`Ошибка загрузки направлений: ${extractErrorMessage(err)}`, 'err');
      }
    }
  }

  function filterFreeOrdersByDirection(allOrders, directionName) {
    const target = String(directionName || '').trim().toLowerCase();
    return allOrders.filter(
      (o) => o.id && !o.transportId && o.reference3.toLowerCase() === target
    );
  }

  // --- Одиночный сценарий: Создать машину ---
  async function handleCreateClick() {
    if (isBusy) return;
    hideActionCards();

    const group = getSelectedGroup();
    const typedDirection = toNullableString($('groupInput').value);
    const directionName = group ? group.name : typedDirection;
    const model = toNullableString($('modelInput').value);
    const customNumber = toNullableString($('numberInput').value);
    const targetNumber = customNumber || directionName;
    const autoLoad = $('autoLoadOrders').checked;

    if (!targetNumber) {
      setStatus('Выберите направление или укажите номер машины.', 'err');
      return;
    }

    setButtonsDisabled(true);
    setStatus('Проверяем открытые машины и свободные расходы…');

    try {
      const token = await getTokenFromActiveTab();
      const [openTransports, allOrders] = await Promise.all([
        getAllOpenTransports(token, currentConfig),
        directionName ? getAllIncompleteOrders(token, currentConfig) : Promise.resolve([])
      ]);

      const matchingTransports = openTransports.filter(
        (t) => t.number.toLowerCase() === targetNumber.toLowerCase()
      );
      const freeOrderIds = directionName
        ? filterFreeOrdersByDirection(allOrders, directionName).map((o) => o.id)
        : [];

      if (matchingTransports.length > 0) {
        singleCardContext = {
          directionName,
          model,
          customNumber,
          targetNumber,
          autoLoad,
          freeOrderIds,
          matchingTransports
        };

        showSingleActionCard({
          title: `Найдена открытая машина «${targetNumber}»`,
          desc:
            `В системе уже есть незакрытая машина (рейс №${matchingTransports[0].transportNumber || matchingTransports[0].id}). ` +
            (freeOrderIds.length > 0
              ? `Найдено свободных расходов по направлению: ${freeOrderIds.length} шт.`
              : 'Свободных расходов по этому направлению сейчас нет.'),
          transports: matchingTransports,
          showAttach: freeOrderIds.length > 0,
          createLabel: 'Создать ещё'
        });
        setButtonsDisabled(false);
        setStatus('Требуется ваше подтверждение.', 'warn');
        return;
      }

      await chrome.runtime.sendMessage({
        type: 'START_SINGLE_CREATE',
        payload: {
          directionName,
          model,
          customNumber,
          autoLoad,
          preloadedOrderIds: freeOrderIds,
          token
        }
      });
    } catch (err) {
      setButtonsDisabled(false);
      setStatus(`Ошибка: ${extractErrorMessage(err)}`, 'err');
    }
  }

  // --- Одиночный сценарий: Найти заказы ---
  async function handleFindOrdersClick() {
    if (isBusy) return;
    hideActionCards();

    const group = getSelectedGroup();
    const typedDirection = toNullableString($('groupInput').value);
    const directionName = group ? group.name : typedDirection;
    const model = toNullableString($('modelInput').value);
    const customNumber = toNullableString($('numberInput').value);
    const targetNumber = customNumber || directionName;

    if (!directionName) {
      setStatus('Выберите направление для поиска заказов.', 'err');
      return;
    }

    setButtonsDisabled(true);
    setStatus(`Ищем свободные заказы по направлению «${directionName}»…`);

    try {
      const token = await getTokenFromActiveTab();
      const [allOrders, openTransports] = await Promise.all([
        getAllIncompleteOrders(token, currentConfig),
        getAllOpenTransports(token, currentConfig)
      ]);

      const freeOrderIds = filterFreeOrdersByDirection(allOrders, directionName).map((o) => o.id);
      if (freeOrderIds.length === 0) {
        setButtonsDisabled(false);
        setStatus(`По направлению «${directionName}» свободных заказов нет.`, 'ok');
        return;
      }

      const matchingTransports = openTransports.filter(
        (t) => t.number.toLowerCase() === targetNumber.toLowerCase()
      );

      singleCardContext = {
        directionName,
        model,
        customNumber,
        targetNumber,
        autoLoad: true,
        freeOrderIds,
        matchingTransports
      };

      if (matchingTransports.length > 0) {
        showSingleActionCard({
          title: `Найдено заказов: ${freeOrderIds.length} шт.`,
          desc: `По направлению «${directionName}» уже открыта машина (рейс №${matchingTransports[0].transportNumber || matchingTransports[0].id}). Привязать заказы к ней или создать новую машину?`,
          transports: matchingTransports,
          showAttach: true,
          createLabel: 'Создать машину'
        });
      } else {
        showSingleActionCard({
          title: `Найдено заказов: ${freeOrderIds.length} шт.`,
          desc: `Открытых машин по направлению «${directionName}» пока нет. Создать новую машину и привязать эти заказы?`,
          transports: [],
          showAttach: false,
          createLabel: 'Создать машину'
        });
      }
      setButtonsDisabled(false);
      setStatus('Выберите дальнейшее действие.', 'warn');
    } catch (err) {
      setButtonsDisabled(false);
      setStatus(`Ошибка поиска заказов: ${extractErrorMessage(err)}`, 'err');
    }
  }

  function showSingleActionCard({ title, desc, transports, showAttach, createLabel }) {
    $('singleCardTitle').textContent = title;
    $('singleCardDesc').textContent = desc;

    const selectWrap = $('duplicateSelectWrap');
    const selectEl = $('duplicateTargetSelect');
    selectEl.innerHTML = '';

    if (transports.length > 1) {
      transports.forEach((t) => {
        const opt = document.createElement('option');
        opt.value = t.id;
        opt.textContent = `Рейс №${t.transportNumber || t.id} — ${t.number} (ID: ${t.id})`;
        selectEl.appendChild(opt);
      });
      selectWrap.style.display = 'block';
    } else {
      selectWrap.style.display = 'none';
    }

    $('attachExistingBtn').style.display = showAttach ? 'inline-block' : 'none';
    $('createAnywayBtn').textContent = createLabel || 'Создать машину';
    $('singleActionCard').classList.add('show');
  }

  async function handleAttachExistingClick() {
    if (isBusy || !singleCardContext) return;
    const ctx = singleCardContext;
    const targetTransport =
      ctx.matchingTransports.length > 1
        ? ctx.matchingTransports.find((t) => t.id === $('duplicateTargetSelect').value) || ctx.matchingTransports[0]
        : ctx.matchingTransports[0];

    if (!targetTransport) return;

    setButtonsDisabled(true);
    hideActionCards();
    const token = await getTokenFromActiveTab();

    await chrome.runtime.sendMessage({
      type: 'START_ATTACH_EXISTING',
      payload: {
        targetTransport,
        directionName: ctx.directionName,
        orderIds: ctx.freeOrderIds,
        token
      }
    });
  }

  async function handleCreateAnywayClick() {
    if (isBusy || !singleCardContext) return;
    const ctx = singleCardContext;
    setButtonsDisabled(true);
    hideActionCards();
    const token = await getTokenFromActiveTab();

    await chrome.runtime.sendMessage({
      type: 'START_SINGLE_CREATE',
      payload: {
        directionName: ctx.directionName,
        model: ctx.model,
        customNumber: ctx.customNumber,
        autoLoad: ctx.autoLoad,
        preloadedOrderIds: ctx.freeOrderIds,
        token
      }
    });
  }

  // --- Массовая проверка расходов с выборочными галочками по направлениям ---
  async function handleAuditOrdersClick() {
    if (isBusy) return;
    hideActionCards();
    setButtonsDisabled(true);
    setStatus('Проверяем все незавершённые расходы и открытые машины…');

    try {
      const token = await getTokenFromActiveTab();
      const [allOrders, openTransports] = await Promise.all([
        getAllIncompleteOrders(token, currentConfig),
        getAllOpenTransports(token, currentConfig)
      ]);

      const groupedByRef3 = new Map();
      allOrders.forEach((order) => {
        if (!order.id || order.transportId || !order.reference3) return;
        const key = order.reference3;
        if (!groupedByRef3.has(key)) {
          groupedByRef3.set(key, []);
        }
        groupedByRef3.get(key).push(order.id);
      });

      if (groupedByRef3.size === 0) {
        setButtonsDisabled(false);
        setStatus('Непривязанных расходов с заполненным направлением не найдено.', 'ok');
        return;
      }

      const openByNumber = new Map();
      openTransports.forEach((t) => {
        const norm = t.number.toLowerCase();
        if (norm && !openByNumber.has(norm)) {
          openByNumber.set(norm, t);
        }
      });

      const toAttachExisting = [];
      const toCreateNew = [];

      for (const [direction, orderIds] of groupedByRef3.entries()) {
        const existingTransport = openByNumber.get(direction.toLowerCase());
        if (existingTransport) {
          toAttachExisting.push({ direction, transport: existingTransport, orderIds, checked: true });
        } else {
          toCreateNew.push({ direction, orderIds, checked: true });
        }
      }

      auditContext = {
        step: toAttachExisting.length > 0 ? 'ATTACH_EXISTING' : 'CREATE_NEW',
        toAttachExisting,
        toCreateNew
      };

      setButtonsDisabled(false);
      renderAuditStep();
    } catch (err) {
      setButtonsDisabled(false);
      setStatus(`Ошибка при проверке расходов: ${extractErrorMessage(err)}`, 'err');
    }
  }

  function getActiveAuditList() {
    if (!auditContext) return [];
    return auditContext.step === 'ATTACH_EXISTING'
      ? auditContext.toAttachExisting
      : auditContext.toCreateNew;
  }

  function updateAuditSelectionUI() {
    const items = getActiveAuditList();
    const checkedItems = items.filter((i) => i.checked === true);
    $('auditSelectedCount').textContent = `Выбрано: ${checkedItems.length} из ${items.length}`;
    $('auditCheckAllBtn').disabled = isBusy || checkedItems.length === items.length;
    $('auditUncheckAllBtn').disabled = isBusy || checkedItems.length === 0;
    $('confirmAuditBtn').disabled = isBusy || checkedItems.length === 0;

    if (auditContext?.step === 'ATTACH_EXISTING') {
      $('confirmAuditBtn').textContent = `Привязать (${checkedItems.length})`;
    } else if (auditContext?.step === 'CREATE_NEW') {
      $('confirmAuditBtn').textContent = `Создать машины (${checkedItems.length})`;
    }
  }

  function renderAuditStep() {
    if (!auditContext) return;
    const listEl = $('auditCardList');
    listEl.innerHTML = '';

    const items = getActiveAuditList();
    if (items.length === 0) {
      hideActionCards();
      setStatus('Проверка завершена: направлений для обработки нет.', 'ok');
      return;
    }

    if (auditContext.step === 'ATTACH_EXISTING') {
      $('auditCardTitle').textContent = `Шаг 1: Найдены открытые машины (${items.length})`;
      $('auditCardDesc').textContent =
        'Для этих направлений машины уже созданы. Отметьте галочками нужные направления:';
    } else {
      $('auditCardTitle').textContent = `Создание машин по направлениям (${items.length})`;
      $('auditCardDesc').textContent =
        'Снимите галочки с направлений, которые пока не нужно создавать:';
    }

    const filterQuery = $('auditFilterInput').value.trim().toLowerCase();

    items.forEach((item) => {
      if (typeof item.checked !== 'boolean') {
        item.checked = true;
      }
      if (filterQuery && !String(item.direction || '').toLowerCase().includes(filterQuery)) {
        return;
      }

      const li = document.createElement('li');
      const rowLabel = document.createElement('label');
      rowLabel.className = 'audit-item-row';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = item.checked;
      cb.addEventListener('change', (e) => {
        item.checked = e.target.checked;
        updateAuditSelectionUI();
      });

      const span = document.createElement('span');
      span.className = 'audit-item-text';
      span.textContent =
        auditContext.step === 'ATTACH_EXISTING'
          ? `${item.direction} → рейс №${item.transport.transportNumber || item.transport.id} (расходов: ${item.orderIds.length} шт.)`
          : `${item.direction} — расходов: ${item.orderIds.length} шт.`;

      rowLabel.appendChild(cb);
      rowLabel.appendChild(span);
      li.appendChild(rowLabel);
      listEl.appendChild(li);
    });

    if (listEl.children.length === 0) {
      const emptyLi = document.createElement('li');
      emptyLi.style.padding = '8px';
      emptyLi.style.opacity = '0.7';
      emptyLi.textContent = 'По фильтру направлений не найдено';
      listEl.appendChild(emptyLi);
    }

    updateAuditSelectionUI();
    $('auditActionCard').classList.add('show');
    setStatus(
      auditContext.step === 'ATTACH_EXISTING'
        ? 'Отметьте нужные направления и подтвердите привязку расходов.'
        : 'Отметьте нужные направления и подтвердите создание машин.',
      'warn'
    );
  }

  async function handleConfirmAuditClick() {
    if (isBusy || !auditContext) return;
    const items = getActiveAuditList();
    const selectedItems = items.filter((i) => i.checked === true);
    if (selectedItems.length === 0) return;

    const currentStep = auditContext.step;
    const remainingToCreate = currentStep === 'ATTACH_EXISTING' ? auditContext.toCreateNew : [];

    setButtonsDisabled(true);
    hideActionCards();
    const token = await getTokenFromActiveTab();

    await chrome.runtime.sendMessage({
      type: 'START_AUDIT_STEP',
      payload: {
        step: currentStep,
        selectedItems,
        remainingToCreate,
        token
      }
    });
  }

  // --- Инициализация ---
  async function init() {
    currentConfig = await AppConfig.loadConfig();
    updateServerBadge();
    fillConfigForm(currentConfig);

    const saved = await storageGet([
      STORAGE_KEYS.GROUPS_CACHE,
      STORAGE_KEYS.SELECTED_GROUP,
      STORAGE_KEYS.GROUP_FILTER,
      STORAGE_KEYS.MODEL_TEXT,
      STORAGE_KEYS.NUMBER_TEXT,
      STORAGE_KEYS.AUTO_LOAD_ORDERS,
      STORAGE_KEYS.HISTORY,
      STORAGE_KEYS.JOB_STATE
    ]);

    if (Array.isArray(saved[STORAGE_KEYS.GROUPS_CACHE])) {
      groupsCache = saved[STORAGE_KEYS.GROUPS_CACHE];
    }
    if (typeof saved[STORAGE_KEYS.GROUP_FILTER] === 'string') {
      $('groupInput').value = saved[STORAGE_KEYS.GROUP_FILTER];
    }
    if (typeof saved[STORAGE_KEYS.SELECTED_GROUP] === 'string') {
      $('groupValue').value = saved[STORAGE_KEYS.SELECTED_GROUP];
    }
    if (typeof saved[STORAGE_KEYS.MODEL_TEXT] === 'string') {
      $('modelInput').value = saved[STORAGE_KEYS.MODEL_TEXT];
    }
    if (typeof saved[STORAGE_KEYS.NUMBER_TEXT] === 'string') {
      $('numberInput').value = saved[STORAGE_KEYS.NUMBER_TEXT];
    }
    if (typeof saved[STORAGE_KEYS.AUTO_LOAD_ORDERS] === 'boolean') {
      $('autoLoadOrders').checked = saved[STORAGE_KEYS.AUTO_LOAD_ORDERS];
    } else {
      $('autoLoadOrders').checked = currentConfig.autoLoadOrdersDefault;
    }
    if (Array.isArray(saved[STORAGE_KEYS.HISTORY])) {
      historyCache = saved[STORAGE_KEYS.HISTORY];
    }

    filterGroups($('groupInput').value);
    renderHistory();

    if (saved[STORAGE_KEYS.JOB_STATE]) {
      await applyJobState(saved[STORAGE_KEYS.JOB_STATE]);
    }

    loadGroups(true);
  }

  document.addEventListener('DOMContentLoaded', async () => {
    await init();

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[STORAGE_KEYS.HISTORY]) {
        historyCache = Array.isArray(changes[STORAGE_KEYS.HISTORY].newValue)
          ? changes[STORAGE_KEYS.HISTORY].newValue
          : [];
        renderHistory();
      }
      if (changes[STORAGE_KEYS.JOB_STATE]) {
        applyJobState(changes[STORAGE_KEYS.JOB_STATE].newValue);
      }
      if (changes[AppConfig.CONFIG_STORAGE_KEY]) {
        currentConfig = AppConfig.sanitizeConfig(changes[AppConfig.CONFIG_STORAGE_KEY].newValue);
        updateServerBadge();
      }
    });

    // Combobox события
    $('groupInput').addEventListener('focus', openCombo);
    $('groupInput').addEventListener('input', (e) => {
      $('groupValue').value = '';
      openCombo();
      storageSet({
        [STORAGE_KEYS.GROUP_FILTER]: e.target.value,
        [STORAGE_KEYS.SELECTED_GROUP]: ''
      });
    });

    $('groupInput').addEventListener('keydown', (e) => {
      const listOpen = $('groupList').classList.contains('open');
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!listOpen) openCombo();
        else if (filteredGroups.length > 0) {
          activeComboIndex = (activeComboIndex + 1) % filteredGroups.length;
          renderComboList();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (listOpen && filteredGroups.length > 0) {
          activeComboIndex = (activeComboIndex - 1 + filteredGroups.length) % filteredGroups.length;
          renderComboList();
        }
      } else if (e.key === 'Enter' && listOpen && activeComboIndex >= 0 && filteredGroups[activeComboIndex]) {
        e.preventDefault();
        selectGroup(filteredGroups[activeComboIndex]);
      } else if (e.key === 'Escape') {
        closeCombo();
      }
    });

    $('toggleGroup').addEventListener('click', () => {
      if ($('groupList').classList.contains('open')) closeCombo();
      else {
        openCombo();
        $('groupInput').focus();
      }
    });

    $('clearGroup').addEventListener('click', async () => {
      await selectGroup(null);
      openCombo();
      $('groupInput').focus();
    });

    document.addEventListener('click', (e) => {
      if (!$('groupCombo').contains(e.target)) {
        closeCombo();
      }
    });

    // Сохранение полей ввода
    $('modelInput').addEventListener('input', (e) => {
      storageSet({ [STORAGE_KEYS.MODEL_TEXT]: e.target.value });
    });
    $('numberInput').addEventListener('input', (e) => {
      storageSet({ [STORAGE_KEYS.NUMBER_TEXT]: e.target.value });
    });
    $('autoLoadOrders').addEventListener('change', (e) => {
      storageSet({ [STORAGE_KEYS.AUTO_LOAD_ORDERS]: e.target.checked });
    });

    // Основные кнопки действий
    $('groupsBtn').addEventListener('click', () => loadGroups(false));
    $('runBtn').addEventListener('click', handleCreateClick);
    $('findOrdersBtn').addEventListener('click', handleFindOrdersClick);
    $('auditOrdersBtn').addEventListener('click', handleAuditOrdersClick);

    // Карточка одиночного направления
    $('attachExistingBtn').addEventListener('click', handleAttachExistingClick);
    $('createAnywayBtn').addEventListener('click', handleCreateAnywayClick);
    $('cancelSingleCardBtn').addEventListener('click', async () => {
      hideActionCards();
      setStatus('');
      await storageSet({ [STORAGE_KEYS.JOB_STATE]: null });
    });

    // Массовая проверка расходов
    $('auditCheckAllBtn').addEventListener('click', () => {
      getActiveAuditList().forEach((item) => {
        item.checked = true;
      });
      renderAuditStep();
    });

    $('auditUncheckAllBtn').addEventListener('click', () => {
      getActiveAuditList().forEach((item) => {
        item.checked = false;
      });
      renderAuditStep();
    });

    $('auditFilterInput').addEventListener('input', () => {
      renderAuditStep();
    });

    $('confirmAuditBtn').addEventListener('click', handleConfirmAuditClick);
    $('cancelAuditBtn').addEventListener('click', async () => {
      if (auditContext && auditContext.step === 'ATTACH_EXISTING' && auditContext.toCreateNew.length > 0) {
        auditContext.step = 'CREATE_NEW';
        $('auditFilterInput').value = '';
        renderAuditStep();
      } else {
        hideActionCards();
        setStatus('');
        await storageSet({ [STORAGE_KEYS.JOB_STATE]: null });
      }
    });

    // История и экспорт
    $('historyBtn').addEventListener('click', () => {
      $('historyCard').classList.toggle('show');
    });
    $('exportCsvBtn').addEventListener('click', () => exportHistoryCsv(historyCache));
    $('exportJsonBtn').addEventListener('click', () => exportHistoryJson(historyCache));
    $('clearHistoryBtn').addEventListener('click', async () => {
      historyCache = [];
      await storageSet({ [STORAGE_KEYS.HISTORY]: [] });
      renderHistory();
    });

    // Модальное окно конфигурации
    $('configBtn').addEventListener('click', () => {
      fillConfigForm(currentConfig);
      $('configModal').classList.add('open');
    });
    $('closeConfigBtn').addEventListener('click', () => $('configModal').classList.remove('open'));
    $('configModal').addEventListener('click', (e) => {
      if (e.target === $('configModal')) $('configModal').classList.remove('open');
    });

    [
      'cfgBaseUrl',
      'cfgWhseId',
      'cfgWhseName',
      'cfgOwnerId',
      'cfgOwnerName',
      'cfgDefaultStatus',
      'cfgPageSize',
      'cfgPrinterId',
      'cfgPrinterCopies'
    ].forEach((fieldId) => {
      $(fieldId).addEventListener('input', syncInputsToRawJson);
    });

    $('presetTestBtn').addEventListener('click', () => {
      $('cfgBaseUrl').value = 'http://fl-v7-test:8080';
      syncInputsToRawJson();
    });

    $('presetProdBtn').addEventListener('click', () => {
      $('cfgBaseUrl').value = 'http://wms:8080';
      syncInputsToRawJson();
    });

    $('saveConfigBtn').addEventListener('click', async () => {
      try {
        const parsedRaw = JSON.parse($('cfgRawJson').value.trim() || '{}');
        currentConfig = await AppConfig.saveConfig(parsedRaw);
        fillConfigForm(currentConfig);
        updateServerBadge();
        $('configModal').classList.remove('open');
        setStatus(`Конфигурация сохранена (сервер: ${currentConfig.baseUrl}).`, 'ok');
        loadGroups(true);
      } catch (err) {
        setStatus(`Ошибка в JSON конфигурации: ${extractErrorMessage(err)}`, 'err');
      }
    });

    $('resetConfigBtn').addEventListener('click', async () => {
      currentConfig = await AppConfig.resetConfig();
      fillConfigForm(currentConfig);
      updateServerBadge();
      setStatus('Конфигурация сброшена на значения по умолчанию.', 'ok');
    });

    $('exportConfigBtn').addEventListener('click', () => {
      try {
        const parsedRaw = JSON.parse($('cfgRawJson').value.trim() || '{}');
        exportConfigJson(AppConfig.sanitizeConfig(parsedRaw));
      } catch {
        exportConfigJson(currentConfig);
      }
    });

    $('importConfigBtn').addEventListener('click', () => {
      $('configFileInput').value = '';
      $('configFileInput').click();
    });

    $('configFileInput').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        currentConfig = await AppConfig.saveConfig(parsed);
        fillConfigForm(currentConfig);
        updateServerBadge();
        setStatus(`Конфиг загружен из файла «${file.name}».`, 'ok');
        loadGroups(true);
      } catch (err) {
        setStatus(`Не удалось загрузить файл конфига: ${extractErrorMessage(err)}`, 'err');
      }
    });

    // Модальное окно FAQ
    $('faqBtn').addEventListener('click', () => $('faqModal').classList.add('open'));
    $('closeFaqBtn').addEventListener('click', () => $('faqModal').classList.remove('open'));
    $('faqModal').addEventListener('click', (e) => {
      if (e.target === $('faqModal')) $('faqModal').classList.remove('open');
    });
  });
})();
