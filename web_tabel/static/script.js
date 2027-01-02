const APP_PREFIX = window.APP_CONFIG.APP_PREFIX;
const CAN_EDIT = window.APP_CONFIG.CAN_EDIT;

let appState = null;
let savedState = null;
let canceledState = null;
let isDirty = false;

document.addEventListener("DOMContentLoaded", () => {
  const d = new Date();
  document.getElementById("yearInput").value = d.getFullYear();
  document.getElementById("monthInput").value = d.getMonth() + 1;
  currentLoadedYear = d.getFullYear();
  initUnsavedChangesModal();
  loadState();

  // Горячие клавиши отмены (Ctrl+Z) и возврата (Ctrl+Y / Ctrl+Shift+Z)
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
      if (document.activeElement && (document.activeElement.tagName === "INPUT" || document.activeElement.isContentEditable)) return;
      e.preventDefault();
      cancelChanges();
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
      if (document.activeElement && (document.activeElement.tagName === "INPUT" || document.activeElement.isContentEditable)) return;
      e.preventDefault();
      restoreChanges();
    }
  });
});

let pendingLeaveAction = null;
let currentLoadedYear = null;

function checkUnsavedBeforeLeave(action, message) {
  if (!isDirty || !CAN_EDIT) {
    action();
    return;
  }
  pendingLeaveAction = action;
  const modal = document.getElementById('unsavedChangesModal');
  const msgEl = document.getElementById('unsavedChangesMessage');
  if (msgEl && message) msgEl.textContent = message;
  if (modal) modal.style.display = 'flex';
}

function handleHomeClick(event) {
  if (event) event.preventDefault();
  const targetUrl = event && event.currentTarget ? event.currentTarget.getAttribute('href') : '/';
  checkUnsavedBeforeLeave(() => {
    isDirty = false;
    location.href = targetUrl;
  }, 'Есть несохранённые изменения. Сохранить их перед переходом на главную страницу?');
  return false;
}

function handleYearChange(event) {
  const newYear = document.getElementById("yearInput").value;
  checkUnsavedBeforeLeave(() => {
    currentLoadedYear = newYear;
    loadState();
  }, 'Есть несохранённые изменения. Сохранить их перед сменой года?');
  if (isDirty && currentLoadedYear) {
    document.getElementById("yearInput").value = currentLoadedYear;
  }
}

function initUnsavedChangesModal() {
  const modal = document.getElementById('unsavedChangesModal');
  const saveBtn = document.getElementById('unsavedSaveBtn');
  const discardBtn = document.getElementById('unsavedDiscardBtn');
  const cancelBtn = document.getElementById('unsavedCancelBtn');

  if (saveBtn) {
    saveBtn.onclick = async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Сохранение...';
      try {
        await saveState();
      } catch (e) {
        console.error(e);
        saveBtn.disabled = false;
        saveBtn.textContent = 'Сохранить';
        return;
      }
      saveBtn.disabled = false;
      saveBtn.textContent = 'Сохранить';
      markDirty(false);
      if (modal) modal.style.display = 'none';
      const act = pendingLeaveAction;
      pendingLeaveAction = null;
      if (act) act();
    };
  }

  if (discardBtn) {
    discardBtn.onclick = () => {
      markDirty(false);
      if (modal) modal.style.display = 'none';
      const act = pendingLeaveAction;
      pendingLeaveAction = null;
      if (act) act();
    };
  }

  if (cancelBtn) {
    cancelBtn.onclick = () => {
      pendingLeaveAction = null;
      if (modal) modal.style.display = 'none';
    };
  }
}

function setMonth(val) {
  checkUnsavedBeforeLeave(() => {
    document.getElementById("monthInput").value = val;
    loadState();
  }, 'Есть несохранённые изменения. Сохранить их перед переключением месяца?');
}

function renderMonthButtons() {
  const months = [
    "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
    "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"
  ];
  const currentMonth = parseInt(document.getElementById("monthInput").value, 10);
  const html = months.map((m, i) => {
    const val = i + 1;
    const active = val === currentMonth ? 'class="active"' : '';
    return `<button ${active} onclick="setMonth(${val})">${m}</button>`;
  }).join('');
  const strip = document.getElementById("monthStrip");
  if (strip) strip.innerHTML = html;
}

function updateMonthNormInfo() {
  const info = document.getElementById("monthNormInfo");
  if (!info || !appState) return;
  const month = parseInt(appState.month, 10);
  const row = appState.ts_norms_data && appState.ts_norms_data[month - 1] ? appState.ts_norms_data[month - 1] : null;
  const workDays = row && row[2] ? String(row[2]).trim() : "";
  const hours40 = row && row[4] ? String(row[4]).trim() : "";
  const hours36 = row && row[5] ? String(row[5]).trim() : "";

  if (!workDays && !hours40 && !hours36) {
    info.textContent = "";
    info.style.display = "none";
    return;
  }

  const parts = [];
  if (workDays) parts.push(`${workDays} дн.`);
  const hoursPart = [hours40, hours36].filter(Boolean).join(" / ");
  if (hoursPart) parts.push(hoursPart);
  info.textContent = `Раб. дни: ${parts.join(" ")}`;
  info.style.display = "inline-flex";
}

function switchTab(tabId) {
  document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  
  event.currentTarget.classList.add('active');
  document.getElementById('tab-' + tabId).classList.add('active');
  
  if (tabId === 'months') {
    applyVacations();
    setTimeout(autoResizeMonthHint, 10);
  }
}

/* Автоматическая подгонка высоты поля примечаний под объем текста */
function autoResizeMonthHint() {
  const mh = document.getElementById("monthHint");
  if (!mh || mh.offsetParent === null) return;
  mh.style.height = 'auto';
  mh.style.height = Math.max(70, mh.scrollHeight + 2) + 'px';
}

/* Глубокое клонирование объекта состояния */
function cloneState(value) {
  return value ? JSON.parse(JSON.stringify(value)) : null;
}

/* Обновление доступности кнопок отмены и возврата */
function updateHistoryButtons() {
  const cancelBtn = document.getElementById("cancelBtn");
  const restoreBtn = document.getElementById("restoreBtn");
  const hasDiff = CAN_EDIT && savedState && JSON.stringify(appState) !== JSON.stringify(savedState);
  if (cancelBtn) cancelBtn.disabled = !hasDiff;
  if (restoreBtn) restoreBtn.disabled = !CAN_EDIT || !canceledState;
}

/* Отмена несохраненных изменений */
function cancelChanges() {
  if (!CAN_EDIT || !savedState) return;
  canceledState = cloneState(appState);
  appState = cloneState(savedState);
  renderTable();
  markDirty(false);
  updateHistoryButtons();
}

/* Возврат отмененных изменений */
function restoreChanges() {
  if (!CAN_EDIT || !canceledState) return;
  appState = cloneState(canceledState);
  canceledState = null;
  renderTable();
  markDirty(true);
  updateHistoryButtons();
}

function markDirty(dirty) {
  if (dirty === false) {
    isDirty = false;
  } else if (savedState) {
    isDirty = !!(CAN_EDIT && JSON.stringify(appState) !== JSON.stringify(savedState));
  } else {
    isDirty = !!dirty;
  }
  const btn = document.getElementById("saveBtn");
  if (btn) {
    btn.style.display = CAN_EDIT ? "inline-block" : "none";
    btn.disabled = !CAN_EDIT;
    btn.textContent = "Сохранить";
    btn.classList.toggle("primary", !!isDirty && !!CAN_EDIT);
  }
  updateHistoryButtons();
}

async function loadState() {
  const year = document.getElementById("yearInput").value;
  const month = document.getElementById("monthInput").value;
  
  try {
    const res = await fetch(`${APP_PREFIX}/api/state?year=${year}&month=${month}`);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        alert("Нет доступа. Пожалуйста, авторизуйтесь.");
        window.location.href = "/";
        return;
      }
      throw new Error("Failed to load");
    }
    appState = await res.json();
    applyVacations(); // Re-apply vacations to fix old DB state
    renderMonthButtons();
    updateMonthNormInfo();
    renderTable();
    const resData = await res.json().catch(() => null);
    if (resData && resData._state_version !== undefined) {
      appState._state_version = resData._state_version;
    }
    savedState = cloneState(appState);
    canceledState = null;
    markDirty(false);
    updateHistoryButtons();
  } catch (err) {
    console.error(err);
    alert("Ошибка загрузки данных");
  }
}

function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

function renderTable() {
  const mh = document.getElementById("monthHint");
  if (mh) {
    mh.value = appState.month_hint || "";
    if (!CAN_EDIT) mh.readOnly = true;
    setTimeout(autoResizeMonthHint, 50);
  }
  updateExportMenu();
  updateMonthNormInfo();
  const year = parseInt(appState.year);
  const month = parseInt(appState.month);
  const days = daysInMonth(year, month);
  
  // Render Headers
  const thead = document.getElementById("tabelHeader");
  let hHTML = `<th class="col-idx">№</th><th class="col-pos">Должность</th><th class="col-fio">ФИО</th><th class="col-tab">Таб. №</th>`;
  for (let d = 1; d <= days; d++) {
    hHTML += `<th class="col-day">${String(d).padStart(2, '0')}</th>`;
  }
  thead.innerHTML = hHTML;
  
  renderTabelBody();
  // Render Data (Norms)
  const dbody = document.getElementById("dataBody");
  let dHTML = "";
  const monthsNames = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
  for (let r = 0; r < 12; r++) {
    dHTML += `<tr><td style="text-align: left;">${monthsNames[r]}</td>`;
    for (let c = 1; c < 8; c++) {
      const val = (appState.ts_norms_data && appState.ts_norms_data[r] && appState.ts_norms_data[r][c]) || "";
      dHTML += `<td><div class="cell" ${CAN_EDIT ? 'contenteditable="true"' : ''} oninput="dataEdited(${r}, ${c}, this)">${escapeHtml(val)}</div></td>`;
    }
    dHTML += `</tr>`;
  }
  dbody.innerHTML = dHTML;

  // Render Employees
  const ebody = document.getElementById("employeesBody");
  let eHTML = "";
  appState.employees.forEach((emp, r) => {
    const trClass = "";
    eHTML += `<tr class="${trClass}" draggable="true" ondragstart="rowDragStart(event, ${r})" ondragover="rowDragOver(event, ${r})" ondrop="rowDrop(event, ${r})">`;
    eHTML += `<td class="col-idx" style="cursor: grab;"><div class="rownum"><span>${r + 1}</span></div></td>`;
    eHTML += `<td><div class="cell" style="text-align: left;" ${CAN_EDIT ? 'contenteditable="true"' : ''} oninput="empEdited(${r}, 'pos', this)">${escapeHtml(emp.pos)}</div></td>`;
    eHTML += `<td><div class="cell" style="text-align: left;" ${CAN_EDIT ? 'contenteditable="true"' : ''} oninput="empEdited(${r}, 'name', this)">${escapeHtml(emp.name)}</div></td>`;
    eHTML += `<td><div class="cell" style="text-align: left;" ${CAN_EDIT ? 'contenteditable="true"' : ''} oninput="empEdited(${r}, 'full_name', this)">${escapeHtml(emp.full_name)}</div></td>`;
    eHTML += `<td><div class="cell" ${CAN_EDIT ? 'contenteditable="true"' : ''} oninput="empEdited(${r}, 'tab_num', this)">${escapeHtml(emp.tab_num)}</div></td>`;
    eHTML += `<td><input type="checkbox" onchange="empEdited(${r}, 'milk', this)" ${emp.milk ? 'checked' : ''} ${CAN_EDIT ? '' : 'disabled'}></td>`;
    eHTML += `<td><input type="checkbox" onchange="empEdited(${r}, 'milk_issue', this)" ${emp.milk_issue ? 'checked' : ''} ${CAN_EDIT ? '' : 'disabled'}></td>`;
    eHTML += `<td><input type="date" onchange="empEdited(${r}, 'hire_date', this)" value="${emp.hire_date || ''}" ${CAN_EDIT ? '' : 'disabled'}></td>`;
    eHTML += `<td><input type="date" onchange="empEdited(${r}, 'exclude_date', this)" value="${emp.exclude_date || ''}" ${CAN_EDIT ? '' : 'disabled'}></td>`;
    eHTML += `<td><div class="cell" style="text-align: left;" ${CAN_EDIT ? 'contenteditable="true"' : ''} oninput="empEdited(${r}, 'milk_note', this)">${escapeHtml(emp.milk_note)}</div></td>`;
    eHTML += `</tr>`;
  });
  ebody.innerHTML = eHTML;

  // Render Vacations
  const vbody = document.getElementById("vacationsBody");
  let vHTML = "";
  (appState.employees || []).forEach((emp, r) => {
    const empId = emp.id || emp.tab_num || `empty_${r}`;
    const tabNum = emp.tab_num || empId;
    const empName = emp.name || "";
    const trClass = emp.exclude_date ? "excluded" : "";
    vHTML += `<tr class="${trClass}" draggable="true" ondragstart="rowDragStart(event, ${r})" ondragover="rowDragOver(event, ${r})" ondrop="rowDrop(event, ${r})">`;
    vHTML += `<td class="col-idx" style="cursor: grab;"><div class="rownum"><span>${r + 1}</span></div></td>`;
    vHTML += `<td style="text-align: left;">${escapeHtml(emp.tab_num || '')}</td>`;
    vHTML += `<td style="text-align: left;">${escapeHtml(empName)}</td>`;

    // Сопоставляем отпуска из Графика отпусков строго по ID сотрудника (ID_XXX)
    const manualVac = (appState.vacations && (appState.vacations[empId] || appState.vacations[tabNum])) || {};
    const schedVacs = (appState.schedule_vacations && appState.schedule_vacations[empId]) || [];
    const yearStr = String(appState.year);
    const currentYearVacs = schedVacs.filter(v => v && v.start && (String(v.start).startsWith(yearStr) || String(v.end).startsWith(yearStr)));
    const hasSched = currentYearVacs.length > 0;
    const schedMapped = {};
    if (hasSched) {
      const baseCols = [[1, 2, 3], [5, 6, 7], [9, 10, 11]];
      currentYearVacs.slice(0, 3).forEach((v, idx) => {
        const [cStart, cEnd, cDays] = baseCols[idx];
        schedMapped[cStart] = formatIsoToRu(v.start);
        schedMapped[cEnd] = formatIsoToRu(v.end);
        schedMapped[cDays] = v.days ? String(v.days) : "";
      });
    }
    
    const cols = [1, 2, 3, 'sep', 5, 6, 7, 'sep', 9, 10, 11];
    cols.forEach(c => {
      if (c === 'sep') {
        vHTML += `<td style="background:#f0f0f0;"></td>`; // separator
      } else {
        const val = hasSched ? (schedMapped[c] || "") : (manualVac[c] || "");
        vHTML += `<td><div class="cell" ${CAN_EDIT ? 'contenteditable="true"' : ''} oninput="vacEdited('${tabNum}', ${c}, this)">${escapeHtml(val)}</div></td>`;
      }
    });
    vHTML += `</tr>`;
  });
  vbody.innerHTML = vHTML;

  // Автоматический вызов подстановки локальных меток (ФИО)
  if (window.applyCustomLabels) {
    window.applyCustomLabels();
  }
}

function renderTabelBody() {
  const year = parseInt(appState.year);
  const month = parseInt(appState.month);
  const days = daysInMonth(year, month);
  const tbody = document.getElementById("tabelBody");
  let bHTML = "";
  let visibleRowNumber = 1;
  
  appState.employees.forEach((emp, rIndex) => {
    const tabNum = emp.tab_num || `empty_${rIndex}`;
    
    let isFullyExcluded = false;
    let excludeDayStart = null;
    if (emp.exclude_date) {
      const parts = emp.exclude_date.split('-');
      if (parts.length === 3) {
        const exY = parseInt(parts[0]);
        const exM = parseInt(parts[1]);
        const exD = parseInt(parts[2]);
        if (year > exY || (year === exY && month > exM)) {
          isFullyExcluded = true;
        } else if (year === exY && month === exM) {
          excludeDayStart = exD;
        }
      }
    }
    
    let isFullyBeforeHire = false;
    let hireDayStart = null;
    if (emp.hire_date) {
      const parts = emp.hire_date.split('-');
      if (parts.length === 3) {
        const hY = parseInt(parts[0]);
        const hM = parseInt(parts[1]);
        const hD = parseInt(parts[2]);
        if (year < hY || (year === hY && month < hM)) {
          isFullyBeforeHire = true;
        } else if (year === hY && month === hM) {
          hireDayStart = hD;
        }
      }
    }
    
    if (isFullyExcluded || isFullyBeforeHire) {
      return;
    }
    
    const trClass = "";
    bHTML += `<tr class="${trClass}" draggable="true" ondragstart="rowDragStart(event, ${rIndex})" ondragover="rowDragOver(event, ${rIndex})" ondrop="rowDrop(event, ${rIndex})">`;
    bHTML += `<td class="col-idx"><div class="rownum"><span>${visibleRowNumber++}</span></div></td>`;
    bHTML += `<td class="col-pos"><div class="cell" style="text-align: left;">${escapeHtml(emp.pos)}</div></td>`;
    bHTML += `<td class="col-fio"><div class="cell" style="text-align: left;">${escapeHtml(emp.name || emp.full_name)}</div></td>`;
    bHTML += `<td class="col-tab"><div class="cell center">${escapeHtml(emp.tab_num)}</div></td>`;
    
    const rowData = appState.timesheet[tabNum] || {};
    
    for (let d = 1; d <= days; d++) {
      const val = rowData[d] || "";
      let isCellExcluded = isFullyExcluded || (excludeDayStart && d >= excludeDayStart) || isFullyBeforeHire || (hireDayStart && d < hireDayStart);
      const isWeekend = [0, 6].includes(new Date(year, month - 1, d).getDay());
      let tdClass = "col-day";
      if (isCellExcluded) tdClass += " excluded";
      
      let isH = false, isT = false;
      if (appState.system_dates) {
        isT = appState.system_dates.transfer.some(date => date[0] === month && date[1] === d);
        isH = appState.system_dates.holiday.some(date => date[0] === month && date[1] === d);
      }
      
      const cleanVal = String(val).trim().toUpperCase();
      
      if (cleanVal === "О" || cleanVal === "ДО" || cleanVal === "ОВ") {
        tdClass += " bg-vacation";
      } else if (cleanVal === "К" || cleanVal === "У") {
        tdClass += " bg-trip";
      } else if (cleanVal === "Б" || cleanVal === "БН") {
        tdClass += " bg-ill";
      } else if (cleanVal === "А") {
        tdClass += " bg-absence";
      } else if ((isWeekend || isH || isT) && cleanVal !== "" && cleanVal !== "В" && cleanVal !== "B") {
        tdClass += " bg-work-weekend";
      } else if (isH) {
        tdClass += " bg-holiday";
      } else if (isWeekend || isT || cleanVal === "В" || cleanVal === "B") {
        tdClass += " bg-weekend";
      }
      
      const contentEditable = (CAN_EDIT && !isCellExcluded) ? 'contenteditable="true"' : '';
      
      let extraStyle = "";
      let extraTdStyle = "";
      if (cleanVal === "В" || cleanVal === "B") {
        extraStyle = ' style="color: rgba(16, 32, 51, 0.2) !important;"';
      } else if (tdClass.includes("bg-work-weekend")) {
        extraTdStyle = ' style="background-color: #B3E5FC !important;"';
        extraStyle = '';
      }
      

      bHTML += `<td class="${tdClass}"${extraTdStyle}><div class="cell day-cell" ${contentEditable} oninput="cellEdited('${tabNum}', ${d}, this)" onblur="cellBlurred('${tabNum}', ${d}, this)"${extraStyle}>${escapeHtml(val)}</div></td>`;
    }
    
    bHTML += `</tr>`;
  });
  
  tbody.innerHTML = bHTML;
}

/**
 * Заменяет десятичную точку на запятую в дробных числах (например, 7.2 -> 7,2, 7.2М -> 7,2М).
 */
function normalizeDecimalDots(val) {
  return String(val || '').replace(/(\d)\.(\d)/g, '$1,$2');
}

/**
 * Нормализует значение ячейки дня табеля:
 * - заменяет десятичную точку на запятую в дробных числах;
 * - после числа разрешает добавлять только букву М (запрещает Э и любые другие символы).
 */
function normalizeDayCellValue(val) {
  const normalized = normalizeDecimalDots(val);
  const match = normalized.match(/^(\d+(?:[.,]\d*)?)(.*)$/);
  if (!match) return normalized;
  const numPart = match[1].replace('.', ',');
  const suffix = match[2];
  if (!suffix) return numPart;
  // После числа допускается только одна буква М (кириллическая или латинская)
  const mMatch = suffix.match(/^\s*([МмMm])/);
  return mMatch ? `${numPart}${mMatch[1]}` : numPart;
}

/**
 * Обновляет текст в contenteditable-ячейке с сохранением позиции курсора.
 */
function replaceCellDecimalDotInDom(el, normalized) {
  if (!el || el.innerText === normalized) return;
  let caretOffset = null;
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
    const range = sel.getRangeAt(0);
    const preRange = range.cloneRange();
    preRange.selectNodeContents(el);
    preRange.setEnd(range.endContainer, range.endOffset);
    caretOffset = preRange.toString().length;
  }
  el.innerText = normalized;
  if (caretOffset !== null && sel && el.firstChild) {
    try {
      const pos = Math.min(caretOffset, el.firstChild.length);
      const newRange = document.createRange();
      newRange.setStart(el.firstChild, pos);
      newRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(newRange);
    } catch (_) {}
  }
}

/**
 * Мгновенно обновляет цветовую подсветку ячейки дня в табеле при вводе значения.
 */
function updateTabelDayCellStyle(el, dayNum, val) {
  const td = el && el.closest ? el.closest('td') : null;
  if (!td) return;
  const year = parseInt(appState.year, 10);
  const month = parseInt(appState.month, 10);
  const d = parseInt(dayNum, 10);
  const isWeekend = [0, 6].includes(new Date(year, month - 1, d).getDay());
  let isH = false, isT = false;
  if (appState.system_dates) {
    isT = (appState.system_dates.transfer || []).some(date => date[0] === month && date[1] === d);
    isH = (appState.system_dates.holiday || []).some(date => date[0] === month && date[1] === d);
  }
  const cleanVal = String(val || '').trim().toUpperCase();

  // Сбрасываем предыдущие цветовые классы и inline-стили, сохраняя служебные (active-td, selected, excluded)
  td.classList.remove('bg-vacation', 'bg-trip', 'bg-ill', 'bg-absence', 'bg-work-weekend', 'bg-holiday', 'bg-weekend');
  td.style.removeProperty('background-color');
  el.style.removeProperty('color');

  if (cleanVal === 'О' || cleanVal === 'ДО' || cleanVal === 'ОВ') {
    td.classList.add('bg-vacation');
  } else if (cleanVal === 'К' || cleanVal === 'У') {
    td.classList.add('bg-trip');
  } else if (cleanVal === 'Б' || cleanVal === 'БН') {
    td.classList.add('bg-ill');
  } else if (cleanVal === 'А') {
    td.classList.add('bg-absence');
  } else if ((isWeekend || isH || isT) && cleanVal !== '' && cleanVal !== 'В' && cleanVal !== 'B') {
    td.classList.add('bg-work-weekend');
    td.style.setProperty('background-color', '#B3E5FC', 'important');
  } else if (isH) {
    td.classList.add('bg-holiday');
  } else if (isWeekend || isT || cleanVal === 'В' || cleanVal === 'B') {
    td.classList.add('bg-weekend');
  }

  if (cleanVal === 'В' || cleanVal === 'B') {
    el.style.setProperty('color', 'rgba(16, 32, 51, 0.2)', 'important');
  }
}

function cellEdited(tabNum, c, el) {
  if (!appState.timesheet[tabNum]) appState.timesheet[tabNum] = {};
  const raw = el.innerText.trim();
  const normalized = normalizeDayCellValue(raw);
  if (normalized !== raw) {
    replaceCellDecimalDotInDom(el, normalized);
  }
  appState.timesheet[tabNum][c] = normalized;
  updateTabelDayCellStyle(el, c, normalized);
  markDirty(true);
}

function cellBlurred(tabNum, c, el) {
  const raw = el.innerText.trim();
  const normalized = normalizeDayCellValue(raw);
  if (normalized !== raw) {
    el.innerText = normalized;
    if (!appState.timesheet[tabNum]) appState.timesheet[tabNum] = {};
    appState.timesheet[tabNum][c] = normalized;
    markDirty(true);
  }
  updateTabelDayCellStyle(el, c, normalized);
  // После завершения ввода в ячейку пересчитываем продление отпуска (на случай ввода или удаления 'Б'/'БН')
  applyVacations();
}

function dataEdited(r, c, el) {
  if (!appState.ts_norms_data) appState.ts_norms_data = {};
  if (!appState.ts_norms_data[r]) appState.ts_norms_data[r] = {};
  appState.ts_norms_data[r][c] = el.innerText.trim();
  markDirty(true);
}

function empEdited(r, field, el) {
  if (!appState.employees[r]) appState.employees[r] = {pos:"", name:"", full_name:"", tab_num:"", milk:0, milk_issue:0, milk_note:"", hire_date:"", exclude_date:""};
  if (field === 'milk' || field === 'milk_issue' || field === 'is_excluded') {
    appState.employees[r][field] = el.checked ? 1 : 0;
  } else if (field === 'exclude_date' || field === 'hire_date') {
    appState.employees[r][field] = el.value;
    renderTabelBody();
  } else {
    appState.employees[r][field] = el.innerText.trim();
  }
  markDirty(true);
}

function vacEdited(tabNum, c, el) {
  if (!appState.vacations) appState.vacations = {};
  if (!appState.vacations[tabNum]) appState.vacations[tabNum] = {};
  appState.vacations[tabNum][c] = el.innerText.trim();
  markDirty(true);
}

async function saveState(options = {}) {
  if (!CAN_EDIT) return;
  const btn = document.getElementById("saveBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Сохранение...";
  }

  const t0 = performance.now();
  
  try {
    const objTimesheet = {};
    appState.employees.forEach((emp, r) => {
      const tabNum = emp.tab_num || `empty_${r}`;
      objTimesheet[tabNum] = appState.timesheet[tabNum] || {};
    });
    
    const objVac = {};
    if (appState.vacations) {
      Object.assign(objVac, appState.vacations);
    }
    (appState.employees || []).forEach((emp, r) => {
      const tabNum = emp.tab_num || `empty_${r}`;
      if (!objVac[tabNum]) {
        objVac[tabNum] = (appState.vacations && appState.vacations[tabNum]) || {};
      }
    });
    const arrNorms = [];
    for (let r=0; r<12; r++) { arrNorms[r] = (appState.ts_norms_data && appState.ts_norms_data[r]) || {}; }

    // Очистка пустых строк в конце массива сотрудников для предотвращения раздувания БД
    let cleanEmployees = [...appState.employees];
    while(cleanEmployees.length > 0) {
      let last = cleanEmployees[cleanEmployees.length - 1];
      if (!last || (!last.name && !last.full_name && !last.tab_num && !last.pos)) {
        cleanEmployees.pop();
      } else {
        break;
      }
    }

    const payload = {
      year: appState.year,
      month: appState.month,
      employees: cleanEmployees,
      timesheet: objTimesheet,
      vacations: objVac,
      ts_norms_data: arrNorms,
      month_hint: appState.month_hint || ""
    };
    if (appState._state_version !== undefined) payload._expected_version = appState._state_version;
    if (options && options.forceSave) payload._force_save = true;
    
    const jsonPayload = JSON.stringify(payload);
    let bodyToSend = jsonPayload;
    const headers = { "Content-Type": "application/json; charset=utf-8" };

    // Сжатие gzip на клиенте (сжимает JSON в 15-25 раз и мгновенно обходит задержки сетевых экранов и антивирусов)
    if (typeof CompressionStream !== 'undefined') {
      try {
        const stream = new Blob([jsonPayload]).stream().pipeThrough(new CompressionStream('gzip'));
        bodyToSend = await new Response(stream).blob();
        headers['Content-Encoding'] = 'gzip';
      } catch (e) {
        console.warn('Gzip fallback:', e);
        bodyToSend = jsonPayload;
      }
    }

    const tPayload = performance.now();
    const res = await fetch(`${APP_PREFIX}/api/state`, {
      method: "POST",
      headers,
      body: bodyToSend
    });
    
    const tFetch = performance.now();
    const netElapsed = ((tFetch - tPayload) / 1000).toFixed(1);

    if (!res.ok) {
      // Обработка конфликта версий (HTTP 409): другой редактор уже сохранил табель
      if (res.status === 409 && !(options && options.forceSave)) {
        const conflict = await res.json().catch(() => ({}));
        const who = conflict.updated_by || 'другой пользователь';
        const when = conflict.updated_at ? ` (${conflict.updated_at} МСК)` : '';
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Сохранить";
        }
        const overwrite = confirm(
          `⚠️ Конфликт сохранения!\n\nТабель за этот месяц уже обновил ${who}${when}.\n\n` +
          `Нажмите «ОК», чтобы ПЕРЕЗАПИСАТЬ его правками из вашего окна, или «Отмена», чтобы не затирать (затем обновите страницу).`
        );
        if (overwrite) {
          return await saveState({ ...options, forceSave: true });
        }
        return;
      }
      let errMsg = `Save failed (HTTP ${res.status})`;
      try {
        const text = await res.text();
        try {
          const errData = JSON.parse(text);
          if (errData.error) errMsg = `Backend Error: ${errData.error}`;
          else if (errData.detail) errMsg = `FastAPI Error: ${errData.detail}`;
          else errMsg = `HTTP ${res.status}: ${text.substring(0, 100)}`;
        } catch (e) {
          errMsg = `HTTP ${res.status} HTML: ${text.substring(0, 100)}`;
        }
      } catch (e) {}

      if (btn) {
        btn.disabled = false;
        btn.textContent = `✗ Ошибка (${netElapsed}с)`;
        setTimeout(() => {
          if (btn) btn.textContent = "Сохранить";
        }, 3000);
      }
      throw new Error(errMsg);
    }

    const resData = await res.json().catch(() => null);
    if (resData && resData._state_version !== undefined) {
      appState._state_version = resData._state_version;
    }
    savedState = cloneState(appState);
    canceledState = null;
    markDirty(false);
    updateHistoryButtons();
    const totalElapsed = ((performance.now() - t0) / 1000).toFixed(1);
    const sizeKb = bodyToSend.size ? (bodyToSend.size / 1024).toFixed(1) + ' КБ (gzip)' : (jsonPayload.length / 1024).toFixed(1) + ' КБ';
    console.log(`[SAVE] Размер: ${sizeKb}, сеть: ${netElapsed}с, всего: ${totalElapsed}с`);

    if (btn) {
      btn.disabled = false;
      btn.textContent = `✓ Сохранено (${totalElapsed}с)`;
      setTimeout(() => {
        if (btn) {
          btn.textContent = "Сохранить";
        }
      }, 2500);
    }
  } catch (err) {
    console.error(err);
    alert("Ошибка сохранения: " + err.message);
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Сохранить";
    }
  }
}

/* ==========================================================================
 * Утилиты автоматической разанонимизации (расшифровки) отчетов Excel в браузере.
 * Комментарии к коду на русском языке.
 * ========================================================================== */

/**
 * Получает словарь замен из localStorage для автоподстановки реальных ФИО и табельных номеров.
 */
/**
 * Получает словарь замен из localStorage для автоподстановки реальных ФИО и табельных номеров.
 */
function getEmpReplacementPairs() {
  const raw = localStorage.getItem('rtps_emp_dict') || localStorage.getItem('rtps_employees_full_dict');
  if (!raw) return [];
  
  let map = null;
  try { map = JSON.parse(raw); } catch (e) { return []; }
  if (!map) return [];

  const flatMap = {};

  // Извлекает порядковый номер из строки вида ID_001, Работник №1 и т.д.
  function extractNum(idStr) {
    if (!idStr) return null;
    const clean = String(idStr)
      .replace(/ID_/g, '')
      .replace(/Работник\s*№?\s*/g, '')
      .replace(/СотрудникПолн\s*№?\s*/g, '')
      .replace(/Сотрудник\s*№?\s*/g, '')
      .replace(/Должность\s*№?\s*/g, '')
      .trim();
    const num = parseInt(clean, 10);
    return isNaN(num) ? null : num;
  }

  // Добавляет варианты написания текстового поля (Работник №1, Работник №001 и т.д.)
  function addFieldVariants(prefix, num, val) {
    const sNum = String(num);
    const pNum = (num < 10 ? '00' : (num < 100 ? '0' : '')) + num;
    const valStr = String(val);

    flatMap[prefix + " №" + num] = valStr;
    flatMap[prefix + " №" + sNum] = valStr;
    flatMap[prefix + " №" + pNum] = valStr;
    flatMap[prefix + " № " + sNum] = valStr;
    flatMap[prefix + " № " + pNum] = valStr;
  }

  // Добавляет варианты написания ID (ID_001, ID_1 и т.д.)
  function addIdVariants(num, val) {
    const sNum = String(num);
    const pNum = (num < 10 ? '00' : (num < 100 ? '0' : '')) + num;
    const valStr = String(val);

    flatMap["ID_" + pNum] = valStr;
    flatMap["ID_" + sNum] = valStr;
    flatMap["ID_" + num] = valStr;
  }

  if (Array.isArray(map)) {
    for (let i = 0; i < map.length; i++) {
      let rec = map[i];
      if (!rec) continue;

      let num = extractNum(rec.id || rec.tab || rec.tab_num);
      if (num === null) num = i + 1;

      let shortF = rec.shortFio || rec.fio || rec.name || rec.short_name || '';
      let fullF = rec.fullFio || rec.full_name || rec.fio || rec.name || '';
      let pos = rec.pos || rec.position || '';
      let tab = rec.tab || rec.tab_num || rec.id || '';

      if (shortF) addFieldVariants("Работник", num, shortF);
      if (fullF) {
        addFieldVariants("СотрудникПолн", num, fullF);
        addFieldVariants("Сотрудник", num, fullF);
      }
      if (pos) addFieldVariants("Должность", num, pos);
      if (tab) {
        addIdVariants(num, tab);
        if (rec.id) flatMap[String(rec.id)] = String(tab);
      }
    }
  } else if (typeof map === 'object') {
    for (let k in map) {
      if (map.hasOwnProperty(k) && k && map[k]) {
        const valStr = String(map[k]);
        flatMap[k] = valStr;
        let num = extractNum(k);
        if (num !== null) {
          if (k.startsWith("Работник")) {
            addFieldVariants("Работник", num, valStr);
          } else if (k.startsWith("СотрудникПолн")) {
            addFieldVariants("СотрудникПолн", num, valStr);
            addFieldVariants("Сотрудник", num, valStr);
          } else if (k.startsWith("Сотрудник")) {
            addFieldVariants("Сотрудник", num, valStr);
            addFieldVariants("СотрудникПолн", num, valStr);
          } else if (k.startsWith("Должность")) {
            addFieldVariants("Должность", num, valStr);
          } else if (k.startsWith("ID_") || /^\d+$/.test(k)) {
            addIdVariants(num, valStr);
          }
        }
      }
    }
  }

  const pairs = [];
  for (let k in flatMap) {
    if (flatMap.hasOwnProperty(k) && k && flatMap[k]) {
      pairs.push({ from: k, to: String(flatMap[k]) });
    }
  }

  pairs.sort((a, b) => b.from.length - a.from.length);
  return pairs;
}

/**
 * Перехватывает скачивание файла Excel, подставляет реальные данные работников и отдает файл пользователю.
 * Использует гибрид JSZip (100% сохранение форматирования openpyxl) и SheetJS.
 */
async function downloadAndUnAnonymizeExcel(url, defaultFilename) {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      alert("Ошибка скачивания файла: " + response.statusText);
      return;
    }
    const arrayBuffer = await response.arrayBuffer();

    let filename = defaultFilename || "Отчет.xlsx";
    const disposition = response.headers.get('Content-Disposition');
    if (disposition) {
      const matchUtf = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      if (matchUtf && matchUtf[1]) {
        filename = decodeURIComponent(matchUtf[1]);
      } else {
        const matchNorm = disposition.match(/filename="?([^";]+)"?/i);
        if (matchNorm && matchNorm[1]) {
          filename = matchNorm[1];
        }
      }
    }

    const pairs = getEmpReplacementPairs();
    let finalBuffer = arrayBuffer;

    if (pairs.length > 0) {
      // 1. Быстрая замена через JSZip в XML контейнере Excel
      if (window.JSZip) {
        try {
          const zip = await JSZip.loadAsync(arrayBuffer);
          let modified = false;

          const xmlFiles = Object.keys(zip.files).filter(name => name.endsWith('.xml') || name.endsWith('.rels'));
          
          for (let i = 0; i < xmlFiles.length; i++) {
            const fileName = xmlFiles[i];
            let content = await zip.files[fileName].async('string');
            let fileChanged = false;

            for (let p = 0; p < pairs.length; p++) {
              const item = pairs[p];
              if (content.includes(item.from)) {
                content = content.split(item.from).join(item.to);
                fileChanged = true;
                modified = true;
              }
            }

            if (fileChanged) {
              zip.file(fileName, content);
            }
          }

          if (modified) {
            finalBuffer = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
          }
        } catch (zipErr) {
          console.error("Ошибка при ZIP разанонимизации:", zipErr);
        }
      }

      // 2. Резервная замена через SheetJS ячейки
      if (finalBuffer === arrayBuffer && window.XLSX) {
        try {
          const workbook = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array', cellFormulas: true, cellDates: true });
          let modified = false;

          workbook.SheetNames.forEach(sheetName => {
            const sheet = workbook.Sheets[sheetName];
            if (!sheet) return;

            for (let cellRef in sheet) {
              if (cellRef.startsWith('!')) continue;
              const cell = sheet[cellRef];
              if (!cell) continue;

              if (cell.v !== undefined && cell.v !== null) {
                let valStr = String(cell.v);
                let changed = false;

                for (let i = 0; i < pairs.length; i++) {
                  const item = pairs[i];
                  if (valStr.includes(item.from)) {
                    valStr = valStr.split(item.from).join(item.to);
                    changed = true;
                  }
                }

                if (changed) {
                  cell.v = valStr;
                  delete cell.w;
                  delete cell.r;
                  delete cell.h;
                  modified = true;
                }
              }
            }
          });

          if (modified) {
            finalBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
          }
        } catch (err) {
          console.error("Ошибка при расшифровке ячеек Excel:", err);
        }
      }
    }

    const blob = new Blob([finalBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  } catch (err) {
    console.error("Ошибка при загрузке отчета:", err);
    alert("Не удалось скачать отчет: " + err.message);
  }
}

function exportMilk(type) {
  const year = document.getElementById("yearInput").value;
  const month = document.getElementById("monthInput").value;
  downloadAndUnAnonymizeExcel(`${APP_PREFIX}/api/export-milk?year=${year}&month=${month}&type=${encodeURIComponent(type)}`, `Отчет_Молоко_${type}.xlsx`);
}

function exportMilkMissed() {
  const year = document.getElementById("yearInput").value;
  const month = document.getElementById("monthInput").value;
  window.open(`${APP_PREFIX}/api/export-milk-details?year=${year}&month=${month}&type=план`, "_blank");
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str).replace(/[&<>"']/g, function(m) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
  });
}

window.addEventListener('beforeunload', (e) => {
  if (isDirty && CAN_EDIT) {
    e.preventDefault();
    e.returnValue = '';
  }
});

let draggedRowIndex = -1;

function rowDragStart(event, rIndex) {
  if (!CAN_EDIT) return;
  draggedRowIndex = rIndex;
  event.dataTransfer.effectAllowed = 'move';
}

function rowDragOver(event, rIndex) {
  if (!CAN_EDIT) return;
  if (draggedRowIndex < 0 || draggedRowIndex === rIndex) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
}

function rowDrop(event, rIndex) {
  if (!CAN_EDIT) return;
  event.preventDefault();
  if (draggedRowIndex < 0 || draggedRowIndex === rIndex) return;
  
  const moved = appState.employees.splice(draggedRowIndex, 1)[0];
  appState.employees.splice(rIndex, 0, moved);
  
  draggedRowIndex = -1;
  markDirty(true);
  renderTable();
}

function closeReportModal() {
  document.getElementById("reportModal").style.display = "none";
  document.getElementById("reportIframe").src = "";
}

function exportSummary(type) {
  const year = document.getElementById("yearInput").value;
  const month = document.getElementById("monthInput").value;
  const url = `${APP_PREFIX}/api/export-summary?year=${year}&month=${month}&type=${encodeURIComponent(type)}`;
  document.getElementById("reportIframe").src = url;
  document.getElementById("reportModal").style.display = "block";
}

function updateExportMenu() {
  const panel = document.getElementById("exportMenuPanel");
  if (!panel) return;
  const hintText = appState.month_hint || "";
  const lines = hintText.split("\n");
  let optionsHTML = "";
  
  lines.forEach(line => {
    line = line.trim();
    if (!line) return;
    const match = line.match(/^([a-zA-Zа-яА-ЯёЁ]+)\s*[-—]\s*(.+)$/);
    if (match) {
      const code = match[1].trim().toUpperCase();
      let desc = match[2].trim();
      if (code !== "М" && code !== "M") { 
        const title = desc.charAt(0).toUpperCase() + desc.slice(1);
        optionsHTML += `<button onclick="exportSummary('${code}:${title.replace(/'/g, "\\'")}')">${escapeHtml(title)}</button>`;
      }
    }
  });

  if (!optionsHTML) {
    optionsHTML = `
      <button onclick="exportSummary('О:Отпуска')">Отпуска</button>
      <button onclick="exportSummary('ОВ:Отпуска внеплановые')">Отпуска внеплановые</button>
      <button onclick="exportSummary('ДО:Отпуск б/с')">Отпуск б/с</button>
      <button onclick="exportSummary('У:Учебный отпуск')">Учебный отпуск</button>
      <button onclick="exportSummary('Б:Больничный')">Больничный</button>
    `;
  }
  
  optionsHTML += `<hr style="margin: 4px 0; border: 0; border-top: 1px solid var(--line);"/>`;
  optionsHTML += `<button onclick="exportSummary('WORK_WEEKEND:Работа в выходные')">Работа в выходные</button>`;
  
  panel.innerHTML = optionsHTML;
}

function openSickModal() {
  const sel = document.getElementById("sickEmp");
  sel.innerHTML = "";
  appState.employees.forEach(emp => {
    if (emp && emp.name) {
      const opt = document.createElement("option");
      opt.value = emp.name;
      opt.textContent = emp.name;
      sel.appendChild(opt);
    }
  });
  const d = new Date();
  document.getElementById("sickStart").valueAsDate = d;
  document.getElementById("sickEnd").valueAsDate = d;
  document.getElementById("sickModal").style.display = "block";
}

function closeSickModal() {
  document.getElementById("sickModal").style.display = "none";
}

function generateSickEmail() {
  const emp = encodeURIComponent(document.getElementById("sickEmp").value);
  const type = encodeURIComponent(document.getElementById("sickType").value);
  const start = document.getElementById("sickStart").value;
  const end = document.getElementById("sickEnd").value;
  const email = encodeURIComponent(document.getElementById("sickEmail").value);
  
  window.open(`${APP_PREFIX}/api/export-sick-email?emp=${emp}&type=${type}&start=${start}&end=${end}&email=${email}`, "_blank");
  closeSickModal();
}


function formatIsoToRu(isoStr) {
  if (!isoStr) return "";
  const m = String(isoStr).trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return String(isoStr);
  return `${m[3].padStart(2, '0')}.${m[2].padStart(2, '0')}.${m[1]}`;
}

function parseVacationDate(str, defaultYear) {
  if (!str) return null;
  const s = String(str).trim();
  // Поддержка ISO-формата YYYY-MM-DD (из Графика отпусков)
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return new Date(parseInt(isoMatch[1], 10), parseInt(isoMatch[2], 10) - 1, parseInt(isoMatch[3], 10));
  }
  const parts = s.split('.');
  if (parts.length < 2) return null;
  const d = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  let y = defaultYear;
  if (parts.length >= 3) {
    if (parts[2].length === 2) y = 2000 + parseInt(parts[2], 10);
    else y = parseInt(parts[2], 10);
  }
  if (isNaN(d) || isNaN(m) || isNaN(y)) return null;
  return new Date(y, m - 1, d);
}

function applyVacations() {
  if (!appState || !appState.employees) return;
  const year = parseInt(appState.year);
  const month = parseInt(appState.month);
  const days = daysInMonth(year, month);

  if (!appState._autoExtendedDays) appState._autoExtendedDays = {};
  let changed = false;

  const isHolidayDate = (m, d) => {
    return Boolean(appState.system_dates && appState.system_dates.holiday && appState.system_dates.holiday.some(h => h[0] === m && h[1] === d));
  };

  appState.employees.forEach((emp, r) => {
    const empId = emp.id || emp.tab_num || `empty_${r}`;
    const tabNum = emp.tab_num || empId;
    const vacData = appState.vacations && (appState.vacations[empId] || appState.vacations[tabNum]);
    // Сопоставляем отпуска из Графика отпусков строго по ID сотрудника (ID_XXX)
    const schedVacs = (appState.schedule_vacations && appState.schedule_vacations[empId]) || [];

    if (!appState.timesheet[tabNum]) appState.timesheet[tabNum] = {};

    // Собираем больничные дни ('Б', 'БН') сотрудника за весь год:
    // для других месяцев — из загруженного с сервера sick_days, для текущего месяца — из актуального табеля
    const empSickSet = new Set();
    if (appState.sick_days && Array.isArray(appState.sick_days[tabNum])) {
      appState.sick_days[tabNum].forEach(key => {
        const mPart = parseInt(String(key).split('-')[0], 10);
        if (mPart !== month) empSickSet.add(key);
      });
    }
    for (let d = 1; d <= days; d++) {
      const valUp = String(appState.timesheet[tabNum][d] || "").trim().toUpperCase();
      if (valUp === "Б" || valUp === "БН") {
        empSickSet.add(`${month}-${d}`);
      }
    }

    // Определяем базовые периоды отпуска (приоритет у Графика отпусков; если пусто — берем вкладку Отпуска)
    const periods = [];
    const seenPeriodKeys = new Set();
    const pushPeriod = (sDate, eDate) => {
      if (!sDate || !eDate || eDate < sDate) return;
      const pKey = `${sDate.getFullYear()}-${sDate.getMonth()}-${sDate.getDate()}_${eDate.getFullYear()}-${eDate.getMonth()}-${eDate.getDate()}`;
      if (seenPeriodKeys.has(pKey)) return;
      seenPeriodKeys.add(pKey);
      periods.push({ sDate, eDate });
    };

    // Переходящие отпуска с прошлого года (например, декабрь 2026 -> январь 2027) добавляем всегда
    const carryoverVacs = (appState.carryover_vacations && (appState.carryover_vacations[empId] || appState.carryover_vacations[tabNum])) || [];
    carryoverVacs.forEach(vac => {
      if (!vac || !vac.start || !vac.end) return;
      pushPeriod(parseVacationDate(vac.start, year - 1), parseVacationDate(vac.end, year));
    });

    const yearStr = String(year);
    const prevYearStr = String(year - 1);
    const currentYearSched = schedVacs.filter(v => v && v.start && (String(v.start).startsWith(yearStr) || String(v.end).startsWith(yearStr) || String(v.start).startsWith(prevYearStr)));
    if (currentYearSched.length > 0) {
      currentYearSched.forEach(vac => {
        pushPeriod(parseVacationDate(vac.start, year), parseVacationDate(vac.end, year));
      });
    } else if (vacData) {
      const cols = [[1,2,3], [5,6,7], [9,10,11]];
      cols.forEach(pair => {
        pushPeriod(parseVacationDate(vacData[pair[0]], year), parseVacationDate(vacData[pair[1]], year));
      });
    }

    const vacDays = new Set();
    const newExtendedDays = new Set();

    // 1. Заносим базовые отпускные дни по периодам (без праздников)
    periods.forEach(p => {
      let curr = new Date(p.sDate);
      while (curr <= p.eDate) {
        if (curr.getFullYear() === year) {
          const m = curr.getMonth() + 1;
          const d = curr.getDate();
          if (!isHolidayDate(m, d)) {
            vacDays.add(`${m}-${d}`);
          }
        }
        curr.setDate(curr.getDate() + 1);
      }
    });

    // 2. Считаем больничные внутри каждого отпуска и продлеваем отпуск на это количество дней (только в табеле)
    periods.forEach(p => {
      let sickCount = 0;
      let curr = new Date(p.sDate);
      while (curr <= p.eDate) {
        if (curr.getFullYear() === year) {
          const m = curr.getMonth() + 1;
          const d = curr.getDate();
          const key = `${m}-${d}`;
          if (!isHolidayDate(m, d) && empSickSet.has(key)) {
            sickCount++;
          }
        }
        curr.setDate(curr.getDate() + 1);
      }

      if (sickCount > 0) {
        let extCurr = new Date(p.eDate);
        extCurr.setDate(extCurr.getDate() + 1);
        let extended = 0;
        let safety = 0;
        while (extended < sickCount && safety < 366) {
          safety++;
          if (extCurr.getFullYear() === year) {
            const m = extCurr.getMonth() + 1;
            const d = extCurr.getDate();
            const key = `${m}-${d}`;
            if (!isHolidayDate(m, d) && !vacDays.has(key)) {
              vacDays.add(key);
              newExtendedDays.add(key);
              if (!empSickSet.has(key)) {
                extended++;
              }
            }
          } else if (extCurr.getFullYear() > year) {
            break;
          }
          extCurr.setDate(extCurr.getDate() + 1);
        }
      }
    });

    const prevExtendedDays = appState._autoExtendedDays[tabNum] || new Set();
    appState._autoExtendedDays[tabNum] = newExtendedDays;

    for (let d = 1; d <= days; d++) {
      const key = `${month}-${d}`;
      const isVac = vacDays.has(key);
      const currVal = String(appState.timesheet[tabNum][d] || "").trim();
      const upperVal = currVal.toUpperCase();
      
      const date = new Date(year, month - 1, d);
      const isWeekend = date.getDay() === 0 || date.getDay() === 6;
      let isH = false, isT = false;
      if (appState.system_dates) {
        isT = appState.system_dates.transfer.some(dt => dt[0] === month && dt[1] === d);
        isH = appState.system_dates.holiday.some(dt => dt[0] === month && dt[1] === d);
      }
      const isRestDay = isWeekend || isH || isT;
      
      if (isVac) {
        // Ставим 'О' только в пустые ячейки или авто-выходные 'В', чтобы не затирать ручные правки ('Б', 'БН', 'ДО' и др.)
        if (currVal === "" || upperVal === "В") {
          appState.timesheet[tabNum][d] = "О";
          changed = true;
        }
      } else {
        // Если больничный убрали и день перестал быть продлением — снимаем ранее выставленное 'О'
        if (prevExtendedDays.has(key) && upperVal === "О") {
          appState.timesheet[tabNum][d] = isRestDay ? "В" : "";
          changed = true;
        } else if (isRestDay && currVal === "") {
          // Auto-fill "В" for empty rest days
          appState.timesheet[tabNum][d] = "В";
          changed = true;
        } else if (!isRestDay && upperVal === "В") {
          // Auto-clear "В" if it's no longer a rest day (e.g. system_dates changed)
          appState.timesheet[tabNum][d] = "";
          changed = true;
        }
      }
    }
  });
  
  if (changed) {
    markDirty(true);
    renderTable();
  }
}

// --- Выделение нескольких ячеек ---
let isSelecting = false;
let startCell = null;
let currentSelectedCells = new Set();
let lastHoveredCell = null;

document.addEventListener('mousedown', function(e) {
  // Управление HTML5 drag-and-drop: строка перетаскивается только за номер
  const tr = e.target.closest('tr');
  if (tr && tr.hasAttribute('ondragstart')) {
    if (e.target.closest('.col-idx')) {
      tr.setAttribute('draggable', 'true');
    } else {
      tr.removeAttribute('draggable');
    }
  }

  const cell = e.target.closest('.day-cell');
  if (!cell || !CAN_EDIT) {
    if (!e.target.closest('.json-menu')) {
       clearSelection();
    }
    return;
  }
  if (e.button !== 0) return; 
  
  isSelecting = true;
  startCell = cell;
  lastHoveredCell = cell;
  selectRange(startCell, startCell);
});

document.addEventListener('mousemove', function(e) {
  if (!isSelecting || !startCell) return;
  
  // Используем elementFromPoint для обхода захвата мыши
  const el = document.elementFromPoint(e.clientX, e.clientY);
  if (!el) return;
  
  const cell = el.closest('.day-cell');
  if (!cell || !CAN_EDIT) return;
  
  if (cell !== lastHoveredCell) {
    selectRange(startCell, cell);
    lastHoveredCell = cell;
    
    // Снимаем стандартное выделение текста, чтобы не мешало
    window.getSelection().removeAllRanges();
  }
});

document.addEventListener('mouseup', function(e) {
  if (isSelecting && currentSelectedCells.size > 1) {
    if (startCell) {
      startCell.focus();
      const range = document.createRange();
      range.selectNodeContents(startCell);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }
  isSelecting = false;
  lastHoveredCell = null;
});

function clearSelection() {
  currentSelectedCells.forEach(c => {
    c.classList.remove('multi-selected');
    c.style.removeProperty('box-shadow');
  });
  currentSelectedCells.clear();
}

function selectRange(start, end) {
  clearSelection();
  if (!start || !end) return;
  
  const tbody = start.closest('tbody');
  if (!tbody) return;
  const allRows = Array.from(tbody.querySelectorAll('tr'));
  
  const startTr = start.closest('tr');
  const startTd = start.closest('td');
  const endTr = end.closest('tr');
  const endTd = end.closest('td');
  
  const startRowIdx = allRows.indexOf(startTr);
  const endRowIdx = allRows.indexOf(endTr);
  
  const startTds = Array.from(startTr.querySelectorAll('td'));
  const endTds = Array.from(endTr.querySelectorAll('td'));
  
  const startColIdx = startTds.indexOf(startTd);
  const endColIdx = endTds.indexOf(endTd);
  
  const minRow = Math.min(startRowIdx, endRowIdx);
  const maxRow = Math.max(startRowIdx, endRowIdx);
  const minCol = Math.min(startColIdx, endColIdx);
  const maxCol = Math.max(startColIdx, endColIdx);
  
  for (let r = minRow; r <= maxRow; r++) {
    const rowTds = Array.from(allRows[r].querySelectorAll('td'));
    for (let c = minCol; c <= maxCol; c++) {
      const tdElement = rowTds[c];
      const cell = tdElement?.querySelector('.day-cell');
      if (cell && tdElement) {
        tdElement.classList.add('multi-selected');
        currentSelectedCells.add(tdElement);
        
        const shadows = [];
        if (r === minRow) shadows.push('inset 0 1.5px 0 0 #276ef1');
        if (r === maxRow) shadows.push('inset 0 -1.5px 0 0 #276ef1');
        if (c === minCol) shadows.push('inset 1.5px 0 0 0 #276ef1');
        if (c === maxCol) shadows.push('inset -1.5px 0 0 0 #276ef1');
        
        if (shadows.length > 0) {
          tdElement.style.setProperty('box-shadow', shadows.join(', '), 'important');
        } else {
          tdElement.style.boxShadow = '';
        }
      }
    }
  }
}

// Навигация по ячейкам как в Excel и копипаст
document.addEventListener('keydown', function(e) {
  const cell = e.target.closest('.cell');
  if (!cell || !CAN_EDIT) return;

  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (currentSelectedCells.size > 1) {
      e.preventDefault();
      currentSelectedCells.forEach(td => {
        const c = td.querySelector('.cell');
        if (c) {
          c.innerText = "";
          c.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
      return;
    }
  }

  const td = cell.closest('td');
  const tr = cell.closest('tr');
  if (!td || !tr) return;

  const tbody = tr.closest('tbody');
  const allRows = Array.from(tbody.querySelectorAll('tr'));
  const rowIndex = allRows.indexOf(tr);
  const allCellsInRow = Array.from(tr.querySelectorAll('td'));
  const colIndex = allCellsInRow.indexOf(td);

  let targetCell = null;

  if (e.key === 'ArrowUp') {
    e.preventDefault();
    const targetRow = allRows[rowIndex - 1];
    if (targetRow) targetCell = targetRow.querySelectorAll('td')[colIndex]?.querySelector('.cell');
  } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
    e.preventDefault();
    const targetRow = allRows[rowIndex + 1];
    if (targetRow) targetCell = targetRow.querySelectorAll('td')[colIndex]?.querySelector('.cell');
  } else if (e.key === 'ArrowRight') {
    const sel = window.getSelection();
    let isAtEnd = cell.innerText.length === 0;
    if (sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      const preCaretRange = range.cloneRange();
      preCaretRange.selectNodeContents(cell);
      preCaretRange.setEnd(range.endContainer, range.endOffset);
      if (preCaretRange.toString().length === cell.textContent.length) isAtEnd = true;
    }
    if (isAtEnd) {
      e.preventDefault();
      targetCell = allCellsInRow[colIndex + 1]?.querySelector('.cell');
    }
  } else if (e.key === 'ArrowLeft') {
    const sel = window.getSelection();
    let isAtStart = cell.innerText.length === 0;
    if (sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      const preCaretRange = range.cloneRange();
      preCaretRange.selectNodeContents(cell);
      preCaretRange.setEnd(range.startContainer, range.startOffset);
      if (preCaretRange.toString().length === 0) isAtStart = true;
    }
    if (isAtStart) {
      e.preventDefault();
      targetCell = allCellsInRow[colIndex - 1]?.querySelector('.cell');
    }
  }

  if (targetCell) {
    clearSelection();
    targetCell.focus();
    const range = document.createRange();
    range.selectNodeContents(targetCell);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
    if (currentSelectedCells.size > 1) clearSelection();
  }
});

document.addEventListener('paste', function(e) {
  const cell = e.target.closest('.cell');
  if (!cell || !CAN_EDIT) return;

  e.preventDefault();
  const pasteData = (e.clipboardData || window.clipboardData).getData('text');
  
  const rows = pasteData.split(/\r?\n/);
  // Удаляем последнюю пустую строку, которую часто добавляет Excel
  if (rows.length > 0 && rows[rows.length - 1] === "") {
    rows.pop();
  }
  
  if (rows.length === 0) return;

  if (rows.length === 1 && rows[0].split('\t').length === 1) {
    const rawText = rows[0];
    if (currentSelectedCells.size > 1) {
      currentSelectedCells.forEach(td => {
        const c = td.querySelector('.cell');
        if (c) {
          c.innerText = c.classList.contains('day-cell') ? normalizeDayCellValue(rawText) : normalizeDecimalDots(rawText);
          c.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    } else {
      const text = cell.classList.contains('day-cell') ? normalizeDayCellValue(rawText) : normalizeDecimalDots(rawText);
      document.execCommand('insertText', false, text);
    }
    return;
  }

  // Если это несколько ячеек (сетка)
  const td = cell.closest('td');
  const tr = cell.closest('tr');
  if (!td || !tr) return;
  
  const tbody = tr.closest('tbody');
  const allRows = Array.from(tbody.querySelectorAll('tr'));
  const startRowIndex = allRows.indexOf(tr);
  const allCellsInRow = Array.from(tr.querySelectorAll('td'));
  const startColIndex = allCellsInRow.indexOf(td);

  for (let i = 0; i < rows.length; i++) {
    const rowData = rows[i].split('\t');
    const targetRow = allRows[startRowIndex + i];
    if (!targetRow) break;
    
    const rowTds = Array.from(targetRow.querySelectorAll('td'));
    
    for (let j = 0; j < rowData.length; j++) {
      const targetTd = rowTds[startColIndex + j];
      if (!targetTd) break;
      
      const targetCell = targetTd.querySelector('.cell[contenteditable="true"]');
      if (targetCell) {
        const trimmed = rowData[j].trim();
        targetCell.innerText = targetCell.classList.contains('day-cell') ? normalizeDayCellValue(trimmed) : normalizeDecimalDots(trimmed);
        targetCell.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  }
});

document.addEventListener('focusin', function(e) {
  if (e.target && e.target.classList && e.target.classList.contains('cell')) {
    const td = e.target.closest('td');
    if (td) td.classList.add('active-td');
  }
});

document.addEventListener('focusout', function(e) {
  if (e.target && e.target.classList && e.target.classList.contains('cell')) {
    const td = e.target.closest('td');
    if (td) td.classList.remove('active-td');
  }
});

/* Автоматическая инициализация пользовательских меток строк таблицы */
(function initTableCustomLabels() {
  function applyCustomLabels() {
    try {
      const pairs = typeof getEmpReplacementPairs === 'function' ? getEmpReplacementPairs() : [];
      if (!pairs || !pairs.length) return;

      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
      let node;
      while ((node = walker.nextNode())) {
        let val = node.nodeValue;
        if (!val || !val.trim()) continue;
        let newVal = val;
        for (let p = 0; p < pairs.length; p++) {
          if (newVal.indexOf(pairs[p].from) !== -1) {
            newVal = newVal.split(pairs[p].from).join(pairs[p].to);
          }
        }
        if (newVal !== val) node.nodeValue = newVal;
      }

      const inputs = document.querySelectorAll('input, select, option, textarea');
      for (let i = 0; i < inputs.length; i++) {
        let el = inputs[i];
        if (el.tagName === 'OPTION' || el.tagName === 'option') {
          if (el.textContent) {
            let val = el.textContent, newVal = val;
            for (let p = 0; p < pairs.length; p++) {
              if (newVal.indexOf(pairs[p].from) !== -1) {
                newVal = newVal.split(pairs[p].from).join(pairs[p].to);
              }
            }
            if (newVal !== val) el.textContent = newVal;
          }
        }
        if (el.value) {
          let val = el.value, newVal = val;
          for (let p = 0; p < pairs.length; p++) {
            if (newVal.indexOf(pairs[p].from) !== -1) {
              newVal = newVal.split(pairs[p].from).join(pairs[p].to);
            }
          }
          if (newVal !== val) el.value = newVal;
        }
        if (el.title) {
          let val = el.title, newVal = val;
          for (let p = 0; p < pairs.length; p++) {
            if (newVal.indexOf(pairs[p].from) !== -1) {
              newVal = newVal.split(pairs[p].from).join(pairs[p].to);
            }
          }
          if (newVal !== val) el.title = newVal;
        }
        if (el.placeholder) {
          let val = el.placeholder, newVal = val;
          for (let p = 0; p < pairs.length; p++) {
            if (newVal.indexOf(pairs[p].from) !== -1) {
              newVal = newVal.split(pairs[p].from).join(pairs[p].to);
            }
          }
          if (newVal !== val) el.placeholder = newVal;
        }
      }
    } catch (e) {}
  }

  window.applyCustomLabels = applyCustomLabels;

  document.addEventListener("DOMContentLoaded", function () {
    applyCustomLabels();
    let timer = null;
    const observer = new MutationObserver(function () {
      if (timer) clearTimeout(timer);
      timer = setTimeout(applyCustomLabels, 10);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
})();

// ─── Модальное окно «Итоги месяца» ────────────────────────────────────────────
function _parseTabelNum(raw) {
  const s = String(raw || "").trim().replace(",", ".");
  if (!s) return null;
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : null;
}

function _fmtTabelNum(val) {
  if (!Number.isFinite(val)) return "0";
  if (Math.abs(val - Math.round(val)) < 1e-6) return String(Math.round(val));
  return val.toFixed(2).replace(/\.?0+$/, "").replace(".", ",");
}

function openMonthSummaryModal() {
  const modal = document.getElementById("monthSummaryModal");
  const titleEl = document.getElementById("monthSummaryTitle");
  const subEl = document.getElementById("monthSummarySub");
  const bodyEl = document.getElementById("monthSummaryBody");
  if (!modal || !bodyEl || !appState) return;

  const year = parseInt(appState.year, 10);
  const month = parseInt(appState.month, 10);
  const days = daysInMonth(year, month);
  const monthNames = ["", "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
  const mName = monthNames[month] || String(month);

  // Читаем норму рабочих часов из таблицы норм месяца
  const normRow = (appState.ts_norms_data && appState.ts_norms_data[month - 1]) ? appState.ts_norms_data[month - 1] : null;
  const norm40 = normRow ? _parseTabelNum(normRow[4]) : null;
  const norm36 = normRow ? _parseTabelNum(normRow[5]) : null;
  const workDays = normRow && normRow[2] ? String(normRow[2]).trim() : "";

  if (titleEl) titleEl.textContent = `Итоги месяца — ${mName} ${year}`;
  if (subEl) {
    const parts = [];
    if (workDays) parts.push(`Раб. дней: ${workDays}`);
    if (norm40 !== null) parts.push(`Норма 40-ч: ${_fmtTabelNum(norm40)} ч`);
    if (norm36 !== null) parts.push(`Норма 36-ч: ${_fmtTabelNum(norm36)} ч`);
    subEl.textContent = parts.length ? parts.join(" · ") : "Нормы часов для месяца не заданы";
  }

  let totShifts = 0, totHours = 0, totMilk = 0, totVac = 0, totSick = 0, totTrip = 0, totUnpaid = 0;
  let rowNo = 1;
  const rowsHtml = [];

  (appState.employees || []).forEach((emp, rIndex) => {
    const tabNum = emp.tab_num || `empty_${rIndex}`;

    // Пропускаем сотрудников, исключённых до начала месяца или принятых после окончания месяца
    if (emp.exclude_date) {
      const p = emp.exclude_date.split("-");
      if (p.length === 3) {
        const exY = parseInt(p[0], 10), exM = parseInt(p[1], 10);
        if (year > exY || (year === exY && month > exM)) return;
      }
    }
    if (emp.hire_date) {
      const p = emp.hire_date.split("-");
      if (p.length === 3) {
        const hY = parseInt(p[0], 10), hM = parseInt(p[1], 10);
        if (year < hY || (year === hY && month < hM)) return;
      }
    }

    const rowData = (appState.timesheet && appState.timesheet[tabNum]) || {};
    let shifts = 0, hours = 0, milk = 0, vac = 0, sick = 0, trip = 0, unpaid = 0;

    for (let d = 1; d <= days; d++) {
      const raw = String(rowData[d] || "").trim().toUpperCase();
      if (!raw) continue;
      const m = raw.match(/^(\d+(?:[.,]\d+)?)\s*([МM])?$/);
      if (m) {
        const hrs = parseFloat(m[1].replace(",", "."));
        if (hrs > 0) {
          shifts += 1;
          hours += hrs;
        }
        if (m[2]) milk += 1;
      } else if (raw === "О" || raw === "ОВ" || raw === "ОТ") {
        vac += 1;
      } else if (raw === "Б" || raw === "БН") {
        sick += 1;
      } else if (raw === "К" || raw === "У") {
        trip += 1;
      } else if (raw === "ДО" || raw === "А") {
        unpaid += 1;
      }
    }

    totShifts += shifts;
    totHours += hours;
    totMilk += milk;
    totVac += vac;
    totSick += sick;
    totTrip += trip;
    totUnpaid += unpaid;

    let deltaHtml = "—";
    if (norm40 !== null) {
      const diff = hours - norm40;
      const sign = diff > 0 ? "+" : "";
      const color = Math.abs(diff) < 1e-6 ? "#15803d" : (diff > 0 ? "#1d4ed8" : "#b45309");
      deltaHtml = `<span style="font-weight:700; color:${color};">${sign}${_fmtTabelNum(diff)}</span>`;
    }

    rowsHtml.push(`
      <tr>
        <td style="text-align:center; color:#64748b;">${rowNo++}</td>
        <td style="font-weight:600; color:#0f172a;">${escapeHtml(emp.name || emp.full_name || "")}</td>
        <td style="color:#475569; font-size:12px;">${escapeHtml(emp.pos || "")}</td>
        <td style="text-align:center;">${shifts || "—"}</td>
        <td style="text-align:center; font-weight:700;">${hours ? _fmtTabelNum(hours) : "—"}</td>
        <td style="text-align:center;">${deltaHtml}</td>
        <td style="text-align:center; ${milk ? "font-weight:700; color:#0369a1;" : "color:#94a3b8;"}">${milk || "—"}</td>
        <td style="text-align:center; ${vac ? "font-weight:700; color:#15803d;" : "color:#94a3b8;"}">${vac || "—"}</td>
        <td style="text-align:center; ${sick ? "font-weight:700; color:#b91c1c;" : "color:#94a3b8;"}">${sick || "—"}</td>
        <td style="text-align:center; ${trip ? "font-weight:700; color:#6d28d9;" : "color:#94a3b8;"}">${trip || "—"}</td>
        <td style="text-align:center; ${unpaid ? "font-weight:700; color:#b45309;" : "color:#94a3b8;"}">${unpaid || "—"}</td>
      </tr>
    `);
  });

  bodyEl.innerHTML = `
    <table style="width:100%; border-collapse:collapse; font-size:13px;">
      <thead>
        <tr style="background:#f1f5f9; color:#334155; border-bottom:2px solid #cbd5e1;">
          <th style="padding:8px 6px; text-align:center; width:36px;">№</th>
          <th style="padding:8px 10px; text-align:left;">ФИО</th>
          <th style="padding:8px 10px; text-align:left;">Должность</th>
          <th style="padding:8px 8px; text-align:center;">Смен</th>
          <th style="padding:8px 8px; text-align:center;">Часов</th>
          <th style="padding:8px 8px; text-align:center;" title="Отклонение от нормы 40-ч">Δ 40ч</th>
          <th style="padding:8px 8px; text-align:center;" title="Смен с отметкой М (молоко)">М</th>
          <th style="padding:8px 8px; text-align:center;" title="Отпуск (О, ОВ)">О/ОВ</th>
          <th style="padding:8px 8px; text-align:center;" title="Больничный (Б, БН)">Б/БН</th>
          <th style="padding:8px 8px; text-align:center;" title="Командировка / учеба (К, У)">К/У</th>
          <th style="padding:8px 8px; text-align:center;" title="Без сохранения (ДО, А)">ДО</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml.join("") || '<tr><td colspan="11" style="padding:20px; text-align:center; color:#64748b;">Нет сотрудников за выбранный месяц</td></tr>'}
      </tbody>
      <tfoot>
        <tr style="background:#eff6ff; font-weight:700; border-top:2px solid #93c5fd; color:#0f172a;">
          <td colspan="3" style="padding:9px 10px; text-align:right;">Итого по участку:</td>
          <td style="padding:9px 8px; text-align:center;">${totShifts}</td>
          <td style="padding:9px 8px; text-align:center;">${_fmtTabelNum(totHours)}</td>
          <td style="padding:9px 8px; text-align:center;">—</td>
          <td style="padding:9px 8px; text-align:center; color:#0369a1;">${totMilk}</td>
          <td style="padding:9px 8px; text-align:center; color:#15803d;">${totVac}</td>
          <td style="padding:9px 8px; text-align:center; color:#b91c1c;">${totSick}</td>
          <td style="padding:9px 8px; text-align:center; color:#6d28d9;">${totTrip}</td>
          <td style="padding:9px 8px; text-align:center; color:#b45309;">${totUnpaid}</td>
        </tr>
      </tfoot>
    </table>
  `;

  modal.style.display = "block";
  if (typeof window.applyCustomLabels === "function") {
    setTimeout(window.applyCustomLabels, 0);
  }
}

function closeMonthSummaryModal() {
  const modal = document.getElementById("monthSummaryModal");
  if (modal) modal.style.display = "none";
}

// Выгрузка таблицы «Итоги месяца» в Excel (.xlsx) с уже расшифрованными ФИО из DOM
function exportMonthSummaryExcel() {
  if (typeof XLSX === "undefined") {
    alert("Библиотека Excel не загружена");
    return;
  }
  const table = document.querySelector("#monthSummaryBody table");
  if (!table) return;

  const year = appState ? appState.year : "";
  const month = appState ? parseInt(appState.month, 10) : 0;
  const monthNames = ["", "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
  const mName = monthNames[month] || String(month || "");

  const rows = [];
  table.querySelectorAll("tr").forEach((tr) => {
    const cells = [];
    tr.querySelectorAll("th, td").forEach((td) => {
      const colspan = parseInt(td.getAttribute("colspan") || "1", 10);
      const txt = (td.innerText || "").trim();
      const numVal = /^-?\d+(?:,\d+)?$/.test(txt) ? parseFloat(txt.replace(",", ".")) : null;
      cells.push(numVal !== null ? numVal : txt);
      for (let i = 1; i < colspan; i++) cells.push("");
    });
    if (cells.length) rows.push(cells);
  });

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [
    { wch: 5 },
    { wch: 24 },
    { wch: 30 },
    { wch: 8 },
    { wch: 9 },
    { wch: 9 },
    { wch: 6 },
    { wch: 8 },
    { wch: 8 },
    { wch: 7 },
    { wch: 7 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `${mName}_${year}`.slice(0, 31));
  XLSX.writeFile(wb, `Итоги_табеля_${mName}_${year}.xlsx`);
}

document.addEventListener("keydown", function (ev) {
  if (ev.key === "Escape") {
    const m = document.getElementById("monthSummaryModal");
    if (m && m.style.display !== "none") closeMonthSummaryModal();
  }
});



