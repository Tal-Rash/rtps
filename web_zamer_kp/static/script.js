// Global variables injected from index.html
const INPUT_ROWS = 12;
let state = null;
let dirty = false;
let currentRepairType = '';
let savedState = null;
let canceledState = null;
let savedRepairType = '';
let canceledRepairType = '';
let kpRows = [];
let kpSelectedLoco = '';
let kpAllMode = false;
let kpSearchText = '';
let kpLoading = false;
let kpSelectedStatus = null;
let kpVersions = [];
let kpSelectedVersion = null;
// Режим редактирования КП данных (по умолчанию таблица защищена от случайной перезаписи)
let kpEditMode = false;
let kpDirty = false;
let kpEditBannerText = '';
let kpSnapshotBeforeEdit = null;
let kpSelectionAnchor = null;
let kpSelectionFocus = null;
let kpSuppressFocusSelection = false;
let wearRows = [];
let wearSelectedLoco = '';
let wearDateFrom = '';
let wearDateTo = '';
let wearLoading = false;
let wearChartPairs = [];
let wearChartMetrics = [];
let wearChartMode = 'pair';
let wearChartPairChoice = '';
let wearChartMetricChoice = '';
let wearPageView = 'charts';
let archiveRows = [];
let archiveSortDesc = true;
let archiveSelectedMeasurementKey = null;
let selectionAnchor = null;
let selectionFocus = null;
let selectionDragging = false;
let clipboardCache = '';
let archiveSelectionAnchor = null;
let archiveSelectionFocus = null;
let archiveSelectionDragging = false;
let initialLoadPromise = null;
let locomotiveSwitchPromise = null;
let normsRows = [];

function esc(value){
  return String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}
function fmt(value){
  if (value === null || value === undefined || value === '') return '';
  let s = String(value).trim();
  if (/^-?\d+\.\d+$/.test(s) || /^-?\d+$/.test(s)) return s.replace('.', ',');
  return s;
}
function normalizeRepairType(value){
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/-/g, '');
}
function parse_float(value){
  if (value === null || value === undefined || value === '') return null;
  const x = parseFloat(String(value ?? '').replace(',', '.'));
  return Number.isFinite(x) ? x : null;
}
function n(value){
  return parse_float(value);
}
function clampCell(row, col){
  return {
    row: Math.max(0, row),
    col: Math.max(0, Math.min(9, col)),
  };
}
function wearPageViewValue(){
  return wearPageView === 'table' ? 'table' : 'charts';
}
function applyWearPageView(){
  const chartsView = document.getElementById('wearChartsView');
  const tableView = document.getElementById('wearTableView');
  const toggleBtn = document.getElementById('wearViewToggleBtn');
  const exportBtn = document.getElementById('wearChartExportBtn');
  const view = wearPageViewValue();
  if (chartsView) chartsView.classList.toggle('wear-view-hidden', view !== 'charts');
  if (tableView) tableView.classList.toggle('wear-view-hidden', view !== 'table');
  if (toggleBtn) toggleBtn.textContent = view === 'charts' ? 'Таблица' : 'График';
  if (exportBtn) exportBtn.style.display = view === 'charts' ? '' : 'none';
}
function setWearPageView(view){
  wearPageView = String(view).trim() === 'table' ? 'table' : 'charts';
  applyWearPageView();
  writeWearPageState();
}
function toggleWearView(){
  setWearPageView(wearPageViewValue() === 'charts' ? 'table' : 'charts');
  renderWearChartsGrid();
  renderWearAnalysisTable();
}
function readWearPageState(){
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem('wear_charts_page_state');
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    return data;
  } catch {
    return null;
  }
}
function writeWearPageState(extra = {}){
  try {
    if (typeof sessionStorage === 'undefined') return;
    const payload = {
      locomotive: String(wearSelectedLoco || '').trim(),
      dateFrom: String(wearDateFrom || '').trim(),
      dateTo: String(wearDateTo || '').trim(),
      mode: wearChartModeValue(),
      pair: String(wearChartPairChoice || document.getElementById('wearChartPair')?.value || '').trim(),
      metric: String(wearChartMetricChoice || document.getElementById('wearChartMetric')?.value || '').trim(),
      view: wearPageViewValue(),
      ...extra,
    };
    sessionStorage.setItem('wear_charts_page_state', JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}
function getVisibleAxisCount(){
  return getAxisCount(getCurrentLoco());
}
function isCellInBounds(row, col){
  return row >= 0 && col >= 0 && col < 10 && row < getVisibleAxisCount();
}
function clearSelection(){
  selectionAnchor = null;
  selectionFocus = null;
  renderSelectionHighlight();
}
function selectionRect(){
  if (!selectionAnchor || !selectionFocus) return null;
  const top = Math.min(selectionAnchor.row, selectionFocus.row);
  const bottom = Math.max(selectionAnchor.row, selectionFocus.row);
  const left = Math.min(selectionAnchor.col, selectionFocus.col);
  const right = Math.max(selectionAnchor.col, selectionFocus.col);
  return { top, bottom, left, right };
}
function renderSelectionHighlight(){
  document.querySelectorAll('#inputBody td.measure-cell.selected').forEach(td => {
    td.classList.remove('selected');
    td.style.boxShadow = '';
    const input = td.querySelector('input');
    if (input) input.style.boxShadow = '';
  });
  const rect = selectionRect();
  if (!rect) return;
  for (let r = rect.top; r <= rect.bottom; r += 1) {
    for (let c = rect.left; c <= rect.right; c += 1) {
      const td = document.querySelector(`#inputBody tr[data-row="${r}"] td.measure-cell[data-col="${c}"]`);
      if (td) {
        td.classList.add('selected');
        const shadows = [];
        if (r === rect.top) shadows.push('inset 0 1.5px 0 0 #2f6fed');
        if (r === rect.bottom) shadows.push('inset 0 -1.5px 0 0 #2f6fed');
        if (c === rect.left) shadows.push('inset 1.5px 0 0 0 #2f6fed');
        if (c === rect.right) shadows.push('inset -1.5px 0 0 0 #2f6fed');
        if (shadows.length > 0) td.style.setProperty('box-shadow', shadows.join(', '), 'important');
        else td.style.boxShadow = '';
      }
    }
  }
}
function selectCell(row, col, extend = false){
  const cell = clampCell(row, col);
  if (!extend || !selectionAnchor) {
    selectionAnchor = cell;
  }
  selectionFocus = cell;
  renderSelectionHighlight();
}
function focusCell(row, col, extend = false){
  const cell = clampCell(row, col);
  if (!isCellInBounds(cell.row, cell.col)) return;
  selectCell(cell.row, cell.col, extend);
  const target = document.querySelector(`input[data-row="${cell.row}"][data-col="${cell.col}"]`);
  if (target) target.focus();
}
function cellValue(row, col){
  return state?.measurements?.[row]?.[col] ?? '';
}
function setCellValue(row, col, value){
  if (!state?.measurements?.[row]) return;
  state.measurements[row][col] = value;
  const input = document.querySelector(`input[data-row="${row}"][data-col="${col}"]`);
  if (input && input.value !== value) input.value = value;
}
function readClipboardText(){
  if (navigator.clipboard?.readText) {
    return navigator.clipboard.readText().catch(() => clipboardCache || '');
  }
  return Promise.resolve(clipboardCache || '');
}
function writeClipboardText(text){
  clipboardCache = String(text ?? '');
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(clipboardCache).catch(() => undefined);
  }
  const ta = document.createElement('textarea');
  ta.value = clipboardCache;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } finally {
    ta.remove();
  }
  return Promise.resolve();
}
function renderNormsTable(){
  const body = document.getElementById('normsBody');
  if (!body) return;
  body.innerHTML = normsRows.map((row, index) => `
    <tr 
      data-index="${index}"
      draggable="${CAN_EDIT ? 'true' : 'false'}"
      ondragstart="handleNormsDragStart(event, ${index})"
      ondragover="handleNormsDragOver(event)"
      ondragleave="handleNormsDragLeave(event)"
      ondrop="handleNormsDrop(event, ${index})"
      ondragend="handleNormsDragEnd(event)"
    >
      <td>
        <input
          value="${esc(row.label)}"
          data-field="label"
          data-index="${index}"
          ${row.is_default || !CAN_EDIT ? 'readonly' : ''}
        >
      </td>
      <td>
        <select data-field="condition" data-index="${index}" ${CAN_EDIT ? '' : 'disabled'}>
          <option value="меньше или равно" ${row.condition === 'меньше или равно' ? 'selected' : ''}>меньше или равно</option>
          <option value="больше или равно" ${row.condition === 'больше или равно' ? 'selected' : ''}>больше или равно</option>
        </select>
      </td>
      <td><input value="${esc(fmt(row.yellow_value))}" data-field="yellow_value" data-index="${index}" ${CAN_EDIT ? '' : 'readonly'}></td>
      <td><input value="${esc(fmt(row.red_value))}" data-field="red_value" data-index="${index}" ${CAN_EDIT ? '' : 'readonly'}></td>
    </tr>
  `).join('');
}

let normsDragIndex = null;
function handleNormsDragStart(e, index) {
  if (!CAN_EDIT) return;
  normsDragIndex = index;
  e.dataTransfer.effectAllowed = 'move';
  e.target.classList.add('dragging');
}
function handleNormsDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const tr = e.target.closest('tr');
  if (tr) tr.classList.add('drag-over');
}
function handleNormsDragLeave(e) {
  const tr = e.target.closest('tr');
  if (tr) tr.classList.remove('drag-over');
}
function handleNormsDragEnd(e) {
  e.target.classList.remove('dragging');
  document.querySelectorAll('#normsBody tr').forEach(tr => tr.classList.remove('drag-over'));
}
function handleNormsDrop(e, index) {
  e.preventDefault();
  handleNormsDragEnd(e);
  if (normsDragIndex === null || normsDragIndex === index || !CAN_EDIT) return;
  const moved = normsRows.splice(normsDragIndex, 1)[0];
  normsRows.splice(index, 0, moved);
  renderNormsTable();
}
async function openNormsDialog(){
  const modal = document.getElementById('normsModal');
  const status = document.getElementById('normsStatus');
  const saveBtn = document.getElementById('saveNormsBtn');
  const addBtn = document.getElementById('addNormBtn');
  if (saveBtn) saveBtn.disabled = !CAN_EDIT;
  if (addBtn) addBtn.disabled = !CAN_EDIT;
  if (status) status.textContent = 'Загрузка...';
  if (modal) modal.classList.add('open');
  try {
    const res = await fetch(`${API}/api/norms`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Не удалось загрузить нормы');
    const payload = await res.json();
    normsRows = payload.rows || [];
    renderNormsTable();
    if (status) status.textContent = CAN_EDIT ? '' : 'Режим просмотра';
  } catch (error) {
    normsRows = [];
    renderNormsTable();
    if (status) status.textContent = error.message || 'Не удалось загрузить нормы';
  }
}
function closeNormsDialog(){
  const modal = document.getElementById('normsModal');
  if (modal) modal.classList.remove('open');
}
function addNormRow(){
  if (!CAN_EDIT) return;
  const suffix = Math.random().toString(16).slice(2, 10);
  normsRows.push({
    metric_key: `custom_${suffix}`,
    label: 'Новый показатель',
    condition: 'меньше или равно',
    yellow_value: '',
    red_value: '',
    is_default: false,
  });
  renderNormsTable();
  const index = normsRows.length - 1;
  const input = document.querySelector(`#normsBody input[data-index="${index}"][data-field="label"]`);
  if (input) input.focus();
}
function collectNormsRows(){
  const rows = normsRows.map(row => ({ ...row }));
  document.querySelectorAll('#normsBody [data-index][data-field]').forEach(input => {
    const index = Number(input.dataset.index);
    const field = input.dataset.field;
    if (!rows[index] || !field) return;
    rows[index][field] = input.value;
  });
  return rows;
}
function applyNormRows(rows){
  if (!state) return;
  const map = {};
  (rows || []).forEach(row => {
    map[row.metric_key] = {
      label: row.label || '',
      condition: row.condition || '',
      yellow_value: row.yellow_value || '',
      red_value: row.red_value || '',
    };
  });
  state.norms = map;
  renderTable();
}
async function saveNormsDialog(){
  if (!CAN_EDIT) return;
  const status = document.getElementById('normsStatus');
  const saveBtn = document.getElementById('saveNormsBtn');
  const rows = collectNormsRows();
  if (status) status.textContent = 'Сохранение...';
  if (saveBtn) saveBtn.disabled = true;
  try {
    const res = await fetch(`${API}/api/norms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows }),
    });
    const payload = await res.json();
    if (!res.ok || payload.error) throw new Error(payload.error || 'Не удалось сохранить нормы');
    normsRows = payload.rows || [];
    applyNormRows(normsRows);
    renderNormsTable();
    if (status) status.textContent = 'Сохранено';
    closeNormsDialog();
  } catch (error) {
    if (status) status.textContent = error.message || 'Не удалось сохранить нормы';
  } finally {
    if (saveBtn) saveBtn.disabled = !CAN_EDIT;
  }
}
async function downloadBlob(url, fallbackName, statusElement){
  if (fallbackName && fallbackName.endsWith('.xlsx')) {
    await downloadAndUnAnonymizeExcel(url, fallbackName);
    if (statusElement) statusElement.textContent = 'Файл скачан';
    return;
  }
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error(payload.error || 'Не удалось скачать файл');
  }
  const blob = await res.blob();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = fallbackName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  if (statusElement) statusElement.textContent = 'Файл скачан';
}
async function downloadArchiveTemplate(){
  const status = document.getElementById('archiveStatus');
  try {
    if (status) status.textContent = 'Файл готовится...';
    await downloadBlob(`${API}/api/archive-excel-template`, 'Шаблон_импорта_архива.xlsx', status);
  } catch (error) {
    if (status) status.textContent = error.message || 'Не удалось скачать шаблон';
  }
}
function toggleArchiveActionsMenu(event){
  if (event) event.stopPropagation();
  const menu = document.getElementById('archiveActionsMenu');
  if (!menu) return;
  menu.classList.toggle('open');
}
function closeArchiveActionsMenu(){
  const menu = document.getElementById('archiveActionsMenu');
  if (menu) menu.classList.remove('open');
}
document.addEventListener('click', (event) => {
  const menu = document.getElementById('archiveActionsMenu');
  if (!menu || !menu.classList.contains('open')) return;
  if (menu.contains(event.target)) return;
  closeArchiveActionsMenu();
});
function renderArchiveExportLocomotives(){
  const select = document.getElementById('archiveExportLocomotives');
  if (!select) return;
  const numbers = [];
  const seen = new Set();
  archiveRows.forEach(row => {
    const number = String(row.locomotive || '').trim();
    if (number && !seen.has(number)) {
      seen.add(number);
      numbers.push(number);
    }
  });
  (state?.locomotives || LOCOMOTIVE_CHOICES || []).forEach(item => {
    const number = String(item.number || '').trim();
    if (number && !seen.has(number)) {
      seen.add(number);
      numbers.push(number);
    }
  });
  select.innerHTML = numbers.map(number => {
    const item = (state?.locomotives || LOCOMOTIVE_CHOICES || []).find(x => String(x.number).trim() === number);
    const label = String(item?.label || item?.number || number).trim();
    return `<option value="${esc(number)}">${esc(label)}</option>`;
  }).join('');
}
function openArchiveExportDialog(){
  const modal = document.getElementById('archiveExportModal');
  const status = document.getElementById('archiveExportStatus');
  renderArchiveExportLocomotives();
  if (status) status.textContent = 'Если локомотивы не выбраны, экспортируются все.';
  if (modal) modal.classList.add('open');
  closeArchiveActionsMenu();
}
function closeArchiveExportDialog(){
  const modal = document.getElementById('archiveExportModal');
  if (modal) modal.classList.remove('open');
}
function selectedArchiveExportLocomotives(){
  const select = document.getElementById('archiveExportLocomotives');
  if (!select) return [];
  return Array.from(select.selectedOptions || []).map(option => option.value).filter(Boolean);
}
function downloadArchiveExport(){
  const status = document.getElementById('archiveExportStatus');
  const params = new URLSearchParams();
  selectedArchiveExportLocomotives().forEach(loco => params.append('locomotive', loco));
  const dateFrom = document.getElementById('archiveExportDateFrom')?.value || '';
  const dateTo = document.getElementById('archiveExportDateTo')?.value || '';
  if (dateFrom) params.set('date_from', dateFrom);
  if (dateTo) params.set('date_to', dateTo);
  if (status) status.textContent = 'Файл готовится...';
  downloadBlob(`${API}/api/archive-excel-export?${params.toString()}`, 'Экспорт_архива.xlsx', status)
    .then(() => closeArchiveExportDialog())
    .catch(error => {
      if (status) status.textContent = error.message || 'Не удалось скачать экспорт';
    });
}
function chooseArchiveExcelFile(){
  if (!CAN_EDIT) return;
  const input = document.getElementById('archiveExcelFile');
  if (!input) return;
  input.value = '';
  input.click();
}
function readFileAsBase64(file){
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || '');
      resolve(value.includes(',') ? value.split(',').pop() : value);
    };
    reader.onerror = () => reject(reader.error || new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}
async function importArchiveExcelFile(file){
  if (!CAN_EDIT || !file) return;
  const status = document.getElementById('archiveStatus');
  if (status) status.textContent = 'Импорт Excel...';
  try {
    const data = await readFileAsBase64(file);
    const res = await fetch(`${API}/api/archive-excel-import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ filename: file.name, data }),
    });
    const payload = await res.json();
    if (!res.ok || payload.error) throw new Error(payload.error || 'Не удалось импортировать Excel');
    await loadState(getCurrentLoco());
    await loadArchive();
    const skipped = payload.errors?.length ? ` Пропущено строк: ${payload.errors.length}.` : '';
    if (status) status.textContent = `Импортировано замеров: ${payload.imported_measurements}; ячеек: ${payload.imported_cells}.${skipped}`;
  } catch (error) {
    if (status) status.textContent = error.message || 'Не удалось импортировать Excel';
  }
}
async function copySelectionToClipboard(){
  const rect = selectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : (selectionFocus || selectionAnchor);
  if (!start || !isCellInBounds(start.row, start.col)) return;
  const end = rect ? { row: rect.bottom, col: rect.right } : start;
  const lines = [];
  for (let r = start.row; r <= end.row; r += 1) {
    const rowValues = [];
    for (let c = start.col; c <= end.col; c += 1) {
      rowValues.push(cellValue(r, c));
    }
    lines.push(rowValues.join('\t'));
  }
  await writeClipboardText(lines.join('\n'));
  setStatus('Скопировано');
}
function selectionClipboardText(){
  const rect = selectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : (selectionFocus || selectionAnchor);
  if (!start || !isCellInBounds(start.row, start.col)) return '';
  const end = rect ? { row: rect.bottom, col: rect.right } : start;
  const lines = [];
  for (let r = start.row; r <= end.row; r += 1) {
    const rowValues = [];
    for (let c = start.col; c <= end.col; c += 1) {
      rowValues.push(cellValue(r, c));
    }
    lines.push(rowValues.join('\t'));
  }
  return lines.join('\n');
}
function handleCellCopy(event){
  const text = selectionClipboardText();
  if (!text) return;
  event.preventDefault();
  event.clipboardData?.setData('text/plain', text);
  clipboardCache = text;
  setStatus('Скопировано');
}
function handleCellPaste(event, row, col){
  if (!CAN_EDIT) return;
  const text = event.clipboardData?.getData('text/plain') || '';
  if (!text) return;
  event.preventDefault();
  const rect = selectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : clampCell(row, col);
  applyPastedBlock(text, start.row, start.col);
  focusCell(start.row, start.col);
  setStatus('Вставлено');
}
function applyPastedBlock(text, startRow, startCol){
  if (!CAN_EDIT || !state) return;
  const rows = String(text ?? '').replace(/\r/g, '').split('\n');
  if (rows.length && rows[rows.length - 1] === '') rows.pop();
  if (!rows.length) return;
  let touched = false;
  const axisCount = getVisibleAxisCount();
  for (let i = 0; i < rows.length; i += 1) {
    const cells = rows[i].split('\t');
    for (let j = 0; j < cells.length; j += 1) {
      const tr = startRow + i;
      const tc = startCol + j;
      if (tr >= axisCount || tc >= 10) continue;
      const value = String(cells[j] ?? '').trim().replace('.', ',');
      setCellValue(tr, tc, value);
      touched = true;
    }
  }
  if (!touched) return;
  setDirty(true);
  for (let r = startRow; r < Math.min(axisCount, startRow + rows.length); r += 1) {
    refreshRowClasses(r);
  }
  recalcDiameters();
}
async function pasteClipboardIntoSelection(row, col){
  const text = await readClipboardText();
  if (!text) return;
  const rect = selectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : clampCell(row, col);
  applyPastedBlock(text, start.row, start.col);
  focusCell(start.row, start.col);
  setStatus('Вставлено');
}
function clearSelectedCells(){
  if (!CAN_EDIT || !state) return;
  const rect = selectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : (selectionFocus || selectionAnchor);
  if (!start || !isCellInBounds(start.row, start.col)) return;
  const end = rect ? { row: rect.bottom, col: rect.right } : start;
  const axisCount = getVisibleAxisCount();
  let touched = false;
  for (let r = start.row; r <= end.row; r += 1) {
    if (r >= axisCount) continue;
    for (let c = start.col; c <= end.col; c += 1) {
      if (c >= 10) continue;
      setCellValue(r, c, '');
      touched = true;
      refreshRowClasses(r);
    }
  }
  if (!touched) return;
  setDirty(true);
  recalcDiameters();
  setStatus('Очищено');
}
function archiveRowMeta(row){
  return archiveRows[row] || null;
}
function archiveMeasurementKey(meta){
  if (!meta) return '';
  return [meta.year, meta.measurement_date, meta.locomotive, meta.repair_type].map(value => String(value ?? '')).join('|');
}
function setArchiveSelectedMeasurement(rowIndex){
  const meta = archiveRowMeta(rowIndex);
  archiveSelectedMeasurementKey = archiveMeasurementKey(meta) || null;
  renderArchiveMeasurementSelection();
}
function renderArchiveMeasurementSelection(){
  document.querySelectorAll('#archiveBody tr').forEach(tr => {
    tr.classList.remove('selected-measurement', 'selected-measurement-start', 'selected-measurement-end');
  });
  if (!archiveSelectedMeasurementKey) return;
  document.querySelectorAll('#archiveBody tr').forEach(tr => {
    const rowIndex = Number(tr.dataset.row || -1);
    const row = archiveRows[rowIndex];
    if (!row) return;
    const key = archiveMeasurementKey(row);
    if (key !== archiveSelectedMeasurementKey) return;
    const prev = archiveRows[rowIndex - 1];
    const next = archiveRows[rowIndex + 1];
    const prevKey = prev ? archiveMeasurementKey(prev) : '';
    const nextKey = next ? archiveMeasurementKey(next) : '';
    tr.classList.add('selected-measurement');
    if (prevKey !== archiveSelectedMeasurementKey) tr.classList.add('selected-measurement-start');
    if (nextKey !== archiveSelectedMeasurementKey) tr.classList.add('selected-measurement-end');
  });
}
function archiveCellElement(row, col){
  return document.querySelector(`#archiveBody input[data-row="${row}"][data-col="${col}"]`);
}
function archiveCellValue(row, col){
  const input = archiveCellElement(row, col);
  if (input) return input.value ?? '';
  return archiveRowMeta(row)?.values?.[col] ?? '';
}
function archiveCellInBounds(row, col){
  return row >= 0 && row < archiveRows.length && col >= 10 && col <= 19;
}
function clearArchiveSelection(){
  archiveSelectionAnchor = null;
  archiveSelectionFocus = null;
  archiveSelectedMeasurementKey = null;
  renderArchiveSelectionHighlight();
  renderArchiveMeasurementSelection();
}
function archiveSelectionRect(){
  if (!archiveSelectionAnchor || !archiveSelectionFocus) return null;
  return {
    top: Math.min(archiveSelectionAnchor.row, archiveSelectionFocus.row),
    bottom: Math.max(archiveSelectionAnchor.row, archiveSelectionFocus.row),
    left: Math.min(archiveSelectionAnchor.col, archiveSelectionFocus.col),
    right: Math.max(archiveSelectionAnchor.col, archiveSelectionFocus.col),
  };
}
function renderArchiveSelectionHighlight(){
  document.querySelectorAll('#archiveBody td.selected').forEach(td => {
    td.classList.remove('selected');
    td.style.boxShadow = '';
    const input = td.querySelector('input');
    if (input) input.style.boxShadow = '';
  });
  const rect = archiveSelectionRect();
  if (!rect) return;
  for (let r = rect.top; r <= rect.bottom; r += 1) {
    for (let c = rect.left; c <= rect.right; c += 1) {
      const td = document.querySelector(`#archiveBody tr[data-row="${r}"] td[data-col="${c}"]`);
      if (td) {
        td.classList.add('selected');
        const shadows = [];
        if (r === rect.top) shadows.push('inset 0 1.5px 0 0 #2f6fed');
        if (r === rect.bottom) shadows.push('inset 0 -1.5px 0 0 #2f6fed');
        if (c === rect.left) shadows.push('inset 1.5px 0 0 0 #2f6fed');
        if (c === rect.right) shadows.push('inset -1.5px 0 0 0 #2f6fed');
        if (shadows.length > 0) td.style.setProperty('box-shadow', shadows.join(', '), 'important');
        else td.style.boxShadow = '';
      }
    }
  }
}
function selectArchiveCell(row, col, extend = false){
  const cell = { row, col };
  if (!extend || !archiveSelectionAnchor) {
    archiveSelectionAnchor = cell;
  }
  archiveSelectionFocus = cell;
  renderArchiveSelectionHighlight();
}
function focusArchiveCell(row, col, extend = false){
  if (!archiveCellInBounds(row, col)) return;
  selectArchiveCell(row, col, extend);
  const target = archiveCellElement(row, col);
  if (target) target.focus();
}
function archiveCellChangePayload(row, col, value){
  const meta = archiveRowMeta(row);
  if (!meta) return null;
  return {
    year: meta.year,
    measurement_date: meta.measurement_date,
    locomotive: meta.locomotive,
    repair_type: meta.repair_type,
    source_r: meta.source_r,
    display_col: col,
    value,
  };
}
async function saveArchiveChanges(changes, statusText){
  if (!CAN_EDIT) return false;
  if (!changes.length) return true;
  const status = document.getElementById('archiveStatus');
  if (status) status.textContent = statusText || 'Сохранение архива...';
  const res = await fetch(`${API}/api/archive`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ changes }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    await loadArchive();
    if (status) status.textContent = err.error || err.message || 'Ошибка сохранения архива';
    return false;
  }
  await loadArchive();
  clearArchiveSelection();
  if (status) status.textContent = 'Архив обновлен';
  return true;
}
async function copyArchiveSelectionToClipboard(){
  const rect = archiveSelectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : (archiveSelectionFocus || archiveSelectionAnchor);
  if (!start || !archiveCellInBounds(start.row, start.col)) return;
  const end = rect ? { row: rect.bottom, col: rect.right } : start;
  const lines = [];
  for (let r = start.row; r <= end.row; r += 1) {
    const rowValues = [];
    for (let c = start.col; c <= end.col; c += 1) {
      rowValues.push(archiveCellValue(r, c));
    }
    lines.push(rowValues.join('\t'));
  }
  await writeClipboardText(lines.join('\n'));
  const status = document.getElementById('archiveStatus');
  if (status) status.textContent = 'Скопировано';
}
function archiveSelectionClipboardText(){
  const rect = archiveSelectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : (archiveSelectionFocus || archiveSelectionAnchor);
  if (!start || !archiveCellInBounds(start.row, start.col)) return '';
  const end = rect ? { row: rect.bottom, col: rect.right } : start;
  const lines = [];
  for (let r = start.row; r <= end.row; r += 1) {
    const rowValues = [];
    for (let c = start.col; c <= end.col; c += 1) {
      rowValues.push(archiveCellValue(r, c));
    }
    lines.push(rowValues.join('\t'));
  }
  return lines.join('\n');
}
function handleArchiveCellCopy(event){
  const text = archiveSelectionClipboardText();
  if (!text) return;
  event.preventDefault();
  event.clipboardData?.setData('text/plain', text);
  clipboardCache = text;
  const status = document.getElementById('archiveStatus');
  if (status) status.textContent = 'Скопировано';
}
async function handleArchiveCellPaste(event, row, col){
  if (!CAN_EDIT) return;
  const text = event.clipboardData?.getData('text/plain') || '';
  if (!text) return;
  event.preventDefault();
  const ok = confirm('Вы уверены, что хотите вставить данные в архив?');
  if (!ok) return;
  const rect = archiveSelectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : { row, col };
  await applyArchivePastedBlock(text, start.row, start.col);
}
async function applyArchivePastedBlock(text, startRow, startCol){
  if (!CAN_EDIT) return false;
  const rows = String(text ?? '').replace(/\r/g, '').split('\n');
  if (rows.length && rows[rows.length - 1] === '') rows.pop();
  if (!rows.length) return false;
  const changes = [];
  for (let i = 0; i < rows.length; i += 1) {
    const cells = rows[i].split('\t');
    for (let j = 0; j < cells.length; j += 1) {
      const tr = startRow + i;
      const tc = startCol + j;
      if (!archiveCellInBounds(tr, tc)) continue;
      const input = archiveCellElement(tr, tc);
      if (!input) continue;
      const value = String(cells[j] ?? '').trim().replace('.', ',');
      input.value = value;
      input.dataset.original = value;
      const payload = archiveCellChangePayload(tr, tc, value);
      if (payload) changes.push(payload);
    }
  }
  if (!changes.length) return false;
  return saveArchiveChanges(changes, 'Сохранение архива...');
}
async function clearArchiveSelectedCells(){
  if (!CAN_EDIT) return false;
  const rect = archiveSelectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : (archiveSelectionFocus || archiveSelectionAnchor);
  if (!start || !archiveCellInBounds(start.row, start.col)) return false;
  const end = rect ? { row: rect.bottom, col: rect.right } : start;
  const changes = [];
  for (let r = start.row; r <= end.row; r += 1) {
    for (let c = start.col; c <= end.col; c += 1) {
      if (!archiveCellInBounds(r, c)) continue;
      const input = archiveCellElement(r, c);
      if (!input) continue;
      input.value = '';
      input.dataset.original = '';
      const payload = archiveCellChangePayload(r, c, '');
      if (payload) changes.push(payload);
    }
  }
  if (!changes.length) return false;
  return saveArchiveChanges(changes, 'Очистка архива...');
}
function handleArchiveCellMouseDown(event, row, col){
  if (!CAN_EDIT) return true;
  if (event.button !== 0) return true;
  setArchiveSelectedMeasurement(row);
  if (event.shiftKey && archiveSelectionAnchor) {
    selectArchiveCell(archiveSelectionAnchor.row, archiveSelectionAnchor.col, true);
    selectArchiveCell(row, col, true);
  } else {
    selectArchiveCell(row, col, false);
  }
  archiveSelectionDragging = true;
  const target = event.currentTarget;
  if (target) target.focus();
  event.preventDefault();
  return false;
}
function handleArchiveCellMouseEnter(event, row, col){
  if (!CAN_EDIT || !archiveSelectionDragging || !(event.buttons & 1)) return;
  setArchiveSelectedMeasurement(row);
  selectArchiveCell(row, col, true);
}
function handleArchiveCellFocus(row, col){
  setArchiveSelectedMeasurement(row);
  if (!archiveSelectionAnchor || !archiveSelectionFocus || archiveSelectionAnchor.row !== row || archiveSelectionAnchor.col !== col || archiveSelectionFocus.row !== row || archiveSelectionFocus.col !== col) {
    selectArchiveCell(row, col, false);
  }
}
async function handleArchiveCellChange(row, col, value, input){
  if (!CAN_EDIT) return;
  const meta = archiveRowMeta(row);
  if (!meta) return;
  const current = String(input?.dataset?.original ?? '');
  const next = String(value ?? '').trim().replace('.', ',');
  if (input) input.value = next;
  if (current === next) return;
  const ok = confirm('Вы уверены, что хотите изменить данные в архиве?');
  if (!ok) {
    if (input) input.value = current;
    return;
  }
  const saved = await saveArchiveChanges([archiveCellChangePayload(row, col, next)], 'Сохранение архива...');
  if (!saved && input) {
    input.value = current;
  }
}
async function handleArchiveKeydown(event, row, col){
  const key = event.key;
  const ctrlOrMeta = event.ctrlKey || event.metaKey;
  if (ctrlOrMeta && key.toLowerCase() === 'c') {
    return;
  }
  if (ctrlOrMeta && key.toLowerCase() === 'v') {
    return;
  }
  if (key === 'Delete' || key === 'Backspace') {
    event.preventDefault();
    const ok = confirm('Вы уверены, что хотите очистить выбранные ячейки в архиве?');
    if (!ok) return;
    await clearArchiveSelectedCells();
    return;
  }
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
  event.preventDefault();
  if (event.shiftKey) {
    if (!archiveSelectionAnchor) archiveSelectionAnchor = { row, col };
    let nextRow = row;
    let nextCol = col;
    if (key === 'ArrowLeft' && col > 10) nextCol = col - 1;
    if (key === 'ArrowRight' && col < 19) nextCol = col + 1;
    if (key === 'ArrowUp' && row > 0) nextRow = row - 1;
    if (key === 'ArrowDown' && row < (archiveRows.length - 1)) nextRow = row + 1;
    focusArchiveCell(nextRow, nextCol, true);
    return;
  }
  if (key === 'ArrowLeft' && col > 10) focusArchiveCell(row, col - 1, false);
  if (key === 'ArrowRight' && col < 19) focusArchiveCell(row, col + 1, false);
  if (key === 'ArrowUp' && row > 0) focusArchiveCell(row - 1, col, false);
  if (key === 'ArrowDown' && row < (archiveRows.length - 1)) focusArchiveCell(row + 1, col, false);
}
function setStatus(text){
  document.getElementById('status').textContent = text || '';
}
function setDirty(flag){
  if (flag === false) {
    dirty = false;
  } else if (savedState && state) {
    dirty = !!(CAN_EDIT && JSON.stringify(state) !== JSON.stringify(savedState));
  } else {
    dirty = !!flag;
  }
  updateHistoryButtons();
  const saveBtn = document.getElementById('saveBtn');
  if (saveBtn) {
    saveBtn.classList.toggle('primary', dirty && CAN_EDIT);
  }
}
function cloneState(value){
  return value ? JSON.parse(JSON.stringify(value)) : null;
}
function updateHistoryButtons(){
  const cancelBtn = document.getElementById('cancelBtn');
  const restoreBtn = document.getElementById('restoreBtn');
  if (cancelBtn) cancelBtn.style.display = '';
  if (restoreBtn) restoreBtn.style.display = '';
  if (cancelBtn) cancelBtn.disabled = !CAN_EDIT || !dirty;
  if (restoreBtn) restoreBtn.disabled = !CAN_EDIT || !canceledState;
}
function setActiveTab(tab){
  const inputTab = document.getElementById('tabInput');
  const kpTab = document.getElementById('tabKp');
  const archiveTab = document.getElementById('tabArchive');
  const wearTab = document.getElementById('tabWear');
  const scheduleTab = document.getElementById('tabSchedule');
  const panelInput = document.getElementById('panelInput');
  const panelKp = document.getElementById('panelKp');
  const panelArchive = document.getElementById('panelArchive');
  const panelWear = document.getElementById('panelWear');
  const panelSchedule = document.getElementById('panelSchedule');
  if (inputTab) inputTab.classList.toggle('active', tab === 'input');
  if (kpTab) kpTab.classList.toggle('active', tab === 'kp');
  if (archiveTab) archiveTab.classList.toggle('active', tab === 'archive');
  if (wearTab) wearTab.classList.toggle('active', tab === 'wear');
  if (scheduleTab) scheduleTab.classList.toggle('active', tab === 'schedule');
  if (panelInput) panelInput.classList.toggle('active', tab === 'input');
  if (panelKp) panelKp.classList.toggle('active', tab === 'kp');
  if (panelArchive) panelArchive.classList.toggle('active', tab === 'archive');
  if (panelWear) panelWear.classList.toggle('active', tab === 'wear');
  if (panelSchedule) panelSchedule.classList.toggle('active', tab === 'schedule');
}
async function switchTab(tab){
  if (typeof clearArchiveSelection === 'function') clearArchiveSelection();
  if (typeof clearKpSelection === 'function') clearKpSelection();
  if (typeof clearSelection === 'function') clearSelection();
  setActiveTab(tab);
  if (tab === 'kp') {
    renderKpLocomotiveOptions();
    await loadKpData(document.getElementById('kpLocomotive')?.value || kpSelectedLoco || state?.locomotive || '').catch(error => {
      console.error(error);
    });
  }
  if (tab === 'archive') {
    await loadArchive().catch(error => {
      console.error(error);
    });
  }
  if (tab === 'wear') {
    renderWearLocomotiveOptions();
    await loadWearAnalysis(document.getElementById('wearLocomotive')?.value || wearSelectedLoco || state?.locomotive || kpSelectedLoco || '').catch(error => {
      console.error(error);
    });
  }
  if (tab === 'schedule') {
    await loadSchedule().catch(error => console.error(error));
  }
}
function getCurrentLoco(){
  return document.getElementById('locomotive').value.trim();
}
function isKnownLocomotive(number){
  return (LOCOMOTIVE_CHOICES || []).some(item => item.number === String(number || '').trim());
}
function getInventoryItem(number){
  const target = String(number || '').trim();
  if (!target) return null;
  const items = state?.locomotives || LOCOMOTIVE_CHOICES || [];
  return items.find(item => String(item.number || '').trim() === target) || null;
}
function currentWheelPairCount(number){
  if (state && String(number || '').trim() === String(state.locomotive || '').trim() && Number.isFinite(Number(state.wheel_pair_count))) {
    return Number(state.wheel_pair_count) || 12;
  }
  const item = getInventoryItem(number);
  if (item && Number.isFinite(Number(item.wheelPairCount)) && Number(item.wheelPairCount) > 0) {
    return Math.max(1, Number(item.wheelPairCount) || 12);
  }
  return 12;
}
function currentSectionCount(number){
  if (state && String(number || '').trim() === String(state.locomotive || '').trim() && Number.isFinite(Number(state.section_count))) {
    return Math.max(1, Number(state.section_count) || 1);
  }
  const item = getInventoryItem(number);
  if (item && Number.isFinite(Number(item.sectionCount)) && Number(item.sectionCount) > 0) {
    return Math.max(1, Number(item.sectionCount) || 1);
  }
  return 0;
}
function getSeries(number){
  const item = (state?.locomotives || []).find(x => x.number === number);
  return item ? (item.series || '') : '';
}
function getAxisCount(number){
  if (state && String(number || '').trim() === String(state.locomotive || '').trim() && Number.isFinite(Number(state.wheel_pair_count))) {
    return Math.max(1, Number(state.wheel_pair_count) || 12);
  }
  const item = getInventoryItem(number);
  if (item && Number.isFinite(Number(item.wheelPairCount)) && Number(item.wheelPairCount) > 0) {
    return Math.max(1, Number(item.wheelPairCount) || 12);
  }
  const series = getSeries(number);
  const text = (series + ' ' + number).toLowerCase().replaceAll('ё','е');
  if (text.includes('пэ-2м') || text.includes('пэ2м') || text.includes('пэ 2м') || text.includes('pe-2m') || text.includes('pe2m')) return 12;
  if (text.includes('тэм') || text.includes('tem')) return 6;
  return 12;
}
function defaultSectionCount(axisCount){
  return Number(axisCount) <= 6 ? 1 : 3;
}
function allowedRepairs(number){
  const series = getSeries(number);
  const text = (series + ' ' + number).toLowerCase().replaceAll('ё','е');
  if (text.includes('пэ-2м') || text.includes('пэ2м') || text.includes('пэ 2м') || text.includes('pe-2m') || text.includes('pe2m')) {
    return ['', 'ТО', 'ТР', 'СР', 'КР'];
  }
  return ['', 'ТО2', 'ТО3', 'ТО4', 'ТР1', 'ТР2', 'ТР3', 'СР', 'КР'];
}
function sectionSpec(axisCount, sectionCount){
  const total = Math.max(1, Number(axisCount) || 1);
  const sections = Math.max(1, Math.min(Number(sectionCount) || defaultSectionCount(total), total));
  const base = Math.floor(total / sections);
  const remainder = total % sections;
  const result = [];
  let start = 0;
  for (let i = 0; i < sections; i += 1) {
    const span = base + (i < remainder ? 1 : 0);
    result.push({ start, span, value: String(i + 1) });
    start += span;
  }
  return result;
}
function measurementClass(col, value){
  const val = n(value);
  if (val === null) return '';
  const norm = state?.norms || {};
  const pair = (left, right) => col === left || col === right;
  let item = null;
  if (pair(0,1)) item = norm.max_prokat;
  if (pair(2,3)) item = norm.min_greben;
  if (pair(4,5)) item = norm.min_krut;
  if (pair(6,7)) item = norm.min_bandage_thickness;
  if (!item) return '';
  const yellow = n(item.yellow_value), red = n(item.red_value);
  const less = String(item.condition || '').toLowerCase().includes('меньше');
  if (red !== null && (less ? val <= red : val >= red)) return 'bad';
  if (yellow !== null && (less ? val <= yellow : val >= yellow)) return 'warn';
  return '';
}
function summaryClass(col, value){
  const val = n(value);
  if (val === null) return '';
  const norm = state?.norms || {};
  let item = null;
  if (col === 2) item = norm.max_prokat;
  if (col === 3) item = norm.min_greben;
  if (col === 4) item = norm.min_krut;
  if (col === 5) item = norm.min_bandage_thickness;
  if (col === 6) item = norm.max_diameter_diff;
  if (col === 8) item = norm.prokat_6_count;
  if (!item) return '';
  const yellow = n(item.yellow_value), red = n(item.red_value);
  const less = String(item.condition || '').toLowerCase().includes('меньш');
  if (red !== null && (less ? val <= red : val >= red)) return 'bad';
  if (yellow !== null && (less ? val <= yellow : val >= yellow)) return 'warn';
  return '';
}

function renderLocoOptions(){
  const select = document.getElementById('locomotive');
  const items = (LOCOMOTIVE_CHOICES && LOCOMOTIVE_CHOICES.length ? LOCOMOTIVE_CHOICES : (state?.locomotives || []));
  if (!select) return;
  const current = select.value || state?.locomotive || '';
  select.innerHTML = items.length
    ? items.map(x => {
        const number = String(x.number || '').trim();
        const label = String(x.label || number || '').trim();
        return `<option value="${esc(number)}">${esc(label)}</option>`;
      }).join('')
    : '<option value="">Нет локомотивов</option>';
  if (current && items.some(x => x.number === current)) {
    select.value = current;
  } else if (items.length) {
    select.value = items[0].number;
  }
  renderMeta();
}
function parsePositiveInt(value){
  const n = parseInt(String(value ?? '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}
// Количество замеров в архиве по номеру локомотива (для выпадающего списка)
let archiveLocomotiveCounts = null;

function renderArchiveLocomotives(){
  const select = document.getElementById('archiveLocomotive');
  const items = LOCOMOTIVE_CHOICES || [];
  const current = select?.value || '';
  if (!select) return;
  const hasCounts = archiveLocomotiveCounts && typeof archiveLocomotiveCounts === 'object';
  const totalCount = hasCounts
    ? Object.values(archiveLocomotiveCounts).reduce((sum, n) => sum + (Number(n) || 0), 0)
    : null;
  const allLabel = hasCounts ? `Все локомотивы (${totalCount})` : 'Все локомотивы';
  select.innerHTML = items.length
    ? [`<option value="">${esc(allLabel)}</option>`]
        .concat(items.map(x => {
          const number = String(x.number || '').trim();
          const label = String(x.label || number || '').trim();
          const countText = hasCounts ? ` (${Number(archiveLocomotiveCounts[number] || 0)})` : '';
          return `<option value="${esc(number)}">${esc(label)}${esc(countText)}</option>`;
        }))
        .join('')
    : '<option value="">Нет локомотивов в справочнике</option>';
  if (current && items.some(x => x.number === current)) {
    select.value = current;
  } else if (state?.locomotive && items.some(x => x.number === state.locomotive)) {
    select.value = state.locomotive;
  }
}
function kpStatusLabel(status, allMode, rowCount){
  if (allMode) {
    return rowCount ? `Показано строк: ${rowCount}` : 'Нет данных по КП';
  }
  if (status === 'green') return 'Диаметры заполнены полностью';
  if (status === 'yellow') return 'Есть неполные данные по диаметрам';
  return 'Данных по диаметрам нет';
}
function renderKpLocomotiveOptions(){
  const select = document.getElementById('kpLocomotive');
  const items = LOCOMOTIVE_CHOICES || [];
  if (!select) return;
  const current = select.value || kpSelectedLoco || state?.locomotive || '';
  select.innerHTML = items.length
    ? ['<option value="">Выберите локомотив</option>', '<option value="Все локомотивы">Все локомотивы</option>']
        .concat(items.map(x => {
          const number = String(x.number || '').trim();
          const label = String(x.label || number || '').trim();
          return `<option value="${esc(number)}">${esc(label)}</option>`;
        }))
        .join('')
    : '<option value="">Нет локомотивов в справочнике</option>';
  if (current && (current === 'Все локомотивы' || items.some(x => x.number === current))) {
    select.value = current;
  } else if (state?.locomotive && items.some(x => x.number === state.locomotive)) {
    select.value = state.locomotive;
  } else if (items.length) {
    select.value = items[0].number;
  }
  kpSelectedLoco = select.value || '';
}
function renderKpStatus(textValue){
  const status = document.getElementById('kpStatus');
  if (status) status.textContent = textValue || '';
}
function renderKpVersionControls(){
  const select = document.getElementById('kpVersion');
  const validToWrap = document.getElementById('kpValidToWrap');
  const dateInput = document.getElementById('kpValidTo');
  const editBtn = document.getElementById('kpEditBtn');
  const newBtn = document.getElementById('kpNewVersionBtn');
  const saveBtn = document.getElementById('kpSaveBtn');
  const cancelBtn = document.getElementById('kpCancelBtn');
  const saveDateBtn = document.getElementById('kpSaveVersionDateBtn');
  const banner = document.getElementById('kpEditBanner');
  const disabled = kpAllMode || !kpSelectedLoco;
  const isCurrent = !kpSelectedVersion;
  const isEditing = isCurrent && kpEditMode && CAN_EDIT && !disabled;

  if (select) {
    select.innerHTML = [
      '<option value="">Текущие данные</option>',
      ...kpVersions.map((version) => {
        const label = version.valid_to ? `До ${formatWearDate(version.valid_to)}` : `Версия ${version.id}`;
        return `<option value="${version.id}">${esc(label)}</option>`;
      }),
    ].join('');
    select.value = kpSelectedVersion ? String(kpSelectedVersion.id) : '';
    select.disabled = disabled || isEditing;
  }
  // Поле «Действовали до» показываем только при просмотре сохранённой версии в истории
  if (validToWrap) {
    validToWrap.style.display = kpSelectedVersion ? '' : 'none';
  }
  if (dateInput) {
    dateInput.value = kpSelectedVersion?.valid_to || '';
    dateInput.disabled = disabled || !CAN_EDIT;
  }
  if (editBtn) {
    editBtn.style.display = (isCurrent && !isEditing && CAN_EDIT) ? '' : 'none';
    editBtn.disabled = disabled;
  }
  if (newBtn) {
    newBtn.style.display = (isCurrent && !isEditing && CAN_EDIT) ? '' : 'none';
    newBtn.disabled = disabled;
  }
  if (saveBtn) {
    saveBtn.style.display = isEditing ? '' : 'none';
    saveBtn.disabled = kpLoading;
  }
  if (cancelBtn) {
    cancelBtn.style.display = isEditing ? '' : 'none';
    cancelBtn.disabled = kpLoading;
  }
  if (saveDateBtn) {
    saveDateBtn.style.display = (kpSelectedVersion && CAN_EDIT) ? '' : 'none';
    saveDateBtn.disabled = disabled;
  }
  if (banner) {
    if (isEditing) {
      banner.textContent = kpEditBannerText || 'Режим редактирования текущих данных — внесите изменения и нажмите «Сохранить»';
      banner.style.display = '';
    } else {
      banner.style.display = 'none';
    }
  }
}
function renderKpTable(){
  const head = document.getElementById('kpHead');
  const body = document.getElementById('kpBody');
  const colgroup = document.getElementById('kpColgroup');
  if (!head || !body || !colgroup) return;

  const allMode = kpAllMode;
  if (allMode) clearKpSelection();
  const headers = allMode
    ? ['Локомотив', '№ КП', '№ оси', 'Диаметр КЦ<br>лев', 'Диаметр КЦ<br>прав']
    : ['№ КП', '№ оси', 'Диаметр КЦ<br>лев', 'Диаметр КЦ<br>прав'];
  const widths = allMode ? [120, 120, 160, 160, 160] : [160, 160, 160, 160];
  colgroup.innerHTML = widths.map(w => `<col style="width:${w}px">`).join('');
  head.innerHTML = `<tr>${headers.map(value => `<th>${value}</th>`).join('')}</tr>`;

  if (!kpRows.length) {
    clearKpSelection();
    body.innerHTML = `<tr><td colspan="${headers.length}" style="padding:14px;color:var(--muted);">Нет данных</td></tr>`;
    renderKpStatus(kpStatusLabel(null, allMode, 0));
    renderKpVersionControls();
    return;
  }

  const tableEl = document.getElementById('kpTable');
  const isEditingNow = !allMode && CAN_EDIT && !kpSelectedVersion && kpEditMode;
  if (tableEl) tableEl.classList.toggle('kp-table-editing', isEditingNow);

  body.innerHTML = kpRows.map((row, rowIndex) => {
    const values = row.values || [];
    const search = row.search || values.map(value => String(value ?? '').trim().toLowerCase()).join(' ');
    const editable = !!row.editable && isEditingNow;
    if (allMode) {
      return `
        <tr data-row="${rowIndex}" data-search="${esc(search)}">
          ${values.map((value, colIndex) => {
            const cls = colIndex === 0 ? 'readonly' : '';
            return `<td class="${cls}">${esc(value)}</td>`;
          }).join('')}
        </tr>`;
    }
    return `
      <tr data-row="${rowIndex}" data-search="${esc(search)}">
        ${[0, 1, 2, 3].map(colIndex => `
          <td data-col="${colIndex}"><input
              value="${esc(fmt(values[colIndex]))}"
              ${editable ? '' : 'readonly'}
              data-row="${rowIndex}"
              data-col="${colIndex}"
              onfocus="handleKpCellFocus(${rowIndex}, ${colIndex}, this)"
              onmousedown="return handleKpCellMouseDown(event, ${rowIndex}, ${colIndex})"
              onchange="handleKpCellChange(${rowIndex}, ${colIndex}, this.value, this)"
              onkeydown="handleKpKeydown(event, ${rowIndex}, ${colIndex})"
              onpaste="handleKpCellPaste(event, ${rowIndex}, ${colIndex})"
            >
          </td>`).join('')}
      </tr>`;
  }).join('');
  applyKpSearchFilter();
  renderKpSelectionHighlight();
  renderKpStatus(kpStatusLabel(kpSelectedStatus, allMode, kpRows.length));
  renderKpVersionControls();
}
function renderWearLocomotiveOptions(){
  const select = document.getElementById('wearLocomotive');
  if (!select) return;
  const current = String(wearSelectedLoco || state?.locomotive || kpSelectedLoco || '').trim();
  const options = (LOCOMOTIVE_CHOICES || []).map(item => {
    const number = String(item.number || '').trim();
    const label = String(item.label || number || '').trim();
    return `<option value="${esc(number)}">${esc(label)}</option>`;
  }).join('');
  select.innerHTML = options || '<option value="">Нет локомотивов</option>';
  if (current && [...select.options].some(option => option.value === current)) {
    select.value = current;
  } else if (select.options.length) {
    select.value = select.options[0].value;
  }
  wearSelectedLoco = select.value || current || '';
}
function formatWearDate(value){
  const textValue = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(textValue)) {
    const [year, month, day] = textValue.split('-');
    return `${day}.${month}.${year}`;
  }
  return textValue;
}
function wearNumber(value){
  if (value === null || value === undefined || value === '') return '';
  const parsed = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(parsed)) return String(value);
  if (Math.abs(parsed - Math.round(parsed)) < 1e-9) return String(Math.round(parsed));
  return parsed.toFixed(2).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',');
}
function wearDeltaClass(metric){
  if (!metric) return 'trend-none';
  if (metric.trend === 'worse') return 'trend-worse';
  if (metric.trend === 'better') return 'trend-better';
  if (metric.trend === 'stable') return 'trend-stable';
  return 'trend-none';
}
function wearDeltaText(metric){
  if (!metric) return '';
  if (metric.latest === null || metric.latest === undefined || metric.latest === '') return 'нет данных';
  if (metric.previous === null || metric.previous === undefined || metric.previous === '') return 'нет сравнения';
  const delta = Number(metric.delta);
  if (!Number.isFinite(delta)) return 'нет сравнения';
  const sign = delta > 0 ? '+' : '';
  return `Δ ${sign}${wearNumber(delta)}`;
}
// Нормы предельного износа для оценки запаса и статуса в сводной таблице
let wearNorms = {};

// Соответствие ключей показателей анализа износа ключам таблицы норм
const WEAR_NORM_KEY_MAP = {
  prokat: { normKey: 'max_prokat', mode: 'max', label: 'Прокат' },
  greben: { normKey: 'min_greben', mode: 'min', label: 'Гребень' },
  krut: { normKey: 'min_krut', mode: 'min', label: 'Крутизна' },
  bandage_thickness: { normKey: 'min_bandage_thickness', mode: 'min', label: 'Бандаж' },
};

// Оценивает показатель (Л и П) относительно норм: ok / warn / danger / none + запас до браковки
function evaluateWearMetricNorm(metricKey, leftMetric, rightMetric){
  const cfg = WEAR_NORM_KEY_MAP[metricKey];
  const leftVal = wearChartNumber(leftMetric?.latest);
  const rightVal = wearChartNumber(rightMetric?.latest);
  const vals = [leftVal, rightVal].filter(v => Number.isFinite(v));
  if (!vals.length) return { level: 'none', marginText: '' };
  if (!cfg) return { level: 'ok', marginText: '' };

  const norm = wearNorms?.[cfg.normKey];
  const yellow = wearChartNumber(norm?.yellow);
  const red = wearChartNumber(norm?.red);
  const worst = cfg.mode === 'max' ? Math.max(...vals) : Math.min(...vals);

  let level = 'ok';
  if (Number.isFinite(red)) {
    if ((cfg.mode === 'max' && worst >= red) || (cfg.mode === 'min' && worst <= red)) {
      level = 'danger';
    }
  }
  if (level === 'ok' && Number.isFinite(yellow)) {
    if ((cfg.mode === 'max' && worst >= yellow) || (cfg.mode === 'min' && worst <= yellow)) {
      level = 'warn';
    }
  }

  let marginText = '';
  if (Number.isFinite(red)) {
    const margin = cfg.mode === 'max' ? (red - worst) : (worst - red);
    if (margin <= 0) {
      marginText = margin === 0 ? `предел ${wearNumber(red)}` : `превыш. ${wearNumber(Math.abs(margin))} мм`;
    } else {
      marginText = `запас ${wearNumber(margin)} мм`;
    }
  }
  return { level, marginText, label: cfg.label };
}

// Возвращает пороги норм (жёлтый/красный) для показателя анализа износа
function getWearNormLimits(metricKey){
  const cfg = WEAR_NORM_KEY_MAP[metricKey];
  if (!cfg) return null;
  const norm = wearNorms?.[cfg.normKey];
  const yellow = wearChartNumber(norm?.yellow);
  const red = wearChartNumber(norm?.red);
  if (!Number.isFinite(yellow) && !Number.isFinite(red)) return null;
  return { mode: cfg.mode, label: cfg.label, yellow, red };
}

// Рассчитывает прогноз срока до браковочного предела по скорости износа (после последней обточки)
function estimateWearForecast(pairStr, metricKey){
  const limits = getWearNormLimits(metricKey);
  if (!limits || !Number.isFinite(limits.red)) return null;
  const pairObj = (wearChartPairs || []).find(p => String(p?.wheel_pair || '').trim() === String(pairStr || '').trim());
  const points = Array.isArray(pairObj?.points) ? pairObj.points : [];
  if (points.length < 2) return null;

  const parseIso = (s) => {
    const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };

  let bestMonths = null;
  let bestRate = null;
  let bestTargetDate = null;

  ['left', 'right'].forEach((side) => {
    // Собираем валидные точки (дата + значение) для данной стороны
    const series = [];
    points.forEach((pt) => {
      const dtObj = parseIso(pt?.measurement_date);
      const val = wearChartNumber(pt?.metrics?.[metricKey]?.[side]);
      if (dtObj && Number.isFinite(val)) series.push({ dt: dtObj, val });
    });
    if (series.length < 2) return;

    // Отсекаем историю до последней обточки (резкого скачка в сторону «улучшения» >= 1,5 мм)
    let startIdx = 0;
    for (let i = 1; i < series.length; i += 1) {
      const stepDelta = series[i].val - series[i - 1].val;
      if (limits.mode === 'max' && stepDelta <= -1.5) startIdx = i;
      if (limits.mode === 'min' && stepDelta >= 1.5) startIdx = i;
    }
    const seg = series.slice(startIdx);
    if (seg.length < 2) return;

    const first = seg[0];
    const last = seg[seg.length - 1];
    const spanDays = (last.dt.getTime() - first.dt.getTime()) / 86400000;
    if (spanDays < 14) return;

    const ratePerMonth = (last.val - first.val) / (spanDays / 30.4375);
    const isWearing = limits.mode === 'max' ? (ratePerMonth > 0.03) : (ratePerMonth < -0.03);
    if (!isWearing) return;

    const margin = limits.mode === 'max' ? (limits.red - last.val) : (last.val - limits.red);
    if (margin <= 0) return;

    const monthsLeft = margin / Math.abs(ratePerMonth);
    if (!Number.isFinite(monthsLeft) || monthsLeft <= 0 || monthsLeft > 36) return;

    if (bestMonths === null || monthsLeft < bestMonths) {
      bestMonths = monthsLeft;
      bestRate = Math.abs(ratePerMonth);
      const target = new Date(last.dt.getTime() + monthsLeft * 30.4375 * 86400000);
      bestTargetDate = target;
    }
  });

  if (bestMonths === null || !bestTargetDate) return null;
  const mm = String(bestTargetDate.getMonth() + 1).padStart(2, '0');
  const yyyy = bestTargetDate.getFullYear();
  const shortText = bestMonths < 1.5 ? `~${Math.max(1, Math.round(bestMonths * 30))} дн.` : `~${Math.round(bestMonths)} мес.`;
  return {
    months: bestMonths,
    shortText,
    dateText: `${mm}.${yyyy}`,
    tooltip: `Темп износа: ~${wearNumber(bestRate)} мм/мес · ориентировочно до предела (${wearNumber(limits.red)} мм): ${mm}.${yyyy}`,
  };
}

// Формирует компактную строку для одной стороны (Л или П): значение + краткая дельта
function renderWearSideMetric(metric, sideLabel){
  if (!metric || metric.latest === null || metric.latest === undefined || metric.latest === '') {
    return `<div class="wear-side-row wear-side-empty"><span class="wear-side-tag">${esc(sideLabel)}</span><span class="wear-side-num">—</span></div>`;
  }
  const latest = wearNumber(metric.latest);
  const previous = wearNumber(metric.previous);
  const deltaNum = Number(metric.delta);
  const hasDelta = metric.previous !== null && metric.previous !== undefined && metric.previous !== '' && Number.isFinite(deltaNum);
  const sign = hasDelta && deltaNum > 0 ? '+' : '';
  const deltaShort = hasDelta ? `${sign}${wearNumber(deltaNum)}` : '';
  const deltaCls = hasDelta ? wearDeltaClass(metric) : 'trend-none';
  const tooltip = hasDelta
    ? `${sideLabel}: нач. ${previous} → тек. ${latest} (Δ ${deltaShort} мм)`
    : `${sideLabel}: ${latest} мм`;
  return `
    <div class="wear-side-row" title="${esc(tooltip)}">
      <span class="wear-side-tag">${esc(sideLabel)}</span>
      <span class="wear-side-num">${esc(latest)}</span>
      ${deltaShort ? `<span class="wear-side-delta ${deltaCls}">(${esc(deltaShort)})</span>` : ''}
    </div>
  `;
}

// Переключает график выше на выбранную КП при клике по строке таблицы
function selectWearPairFromTable(pairValue){
  const clean = String(pairValue || '').trim();
  if (!clean) return;
  wearChartMode = 'pair';
  wearChartPairChoice = clean;
  const modeSelect = document.getElementById('wearChartMode');
  const pairSelect = document.getElementById('wearChartPair');
  if (modeSelect) modeSelect.value = 'pair';
  if (pairSelect) pairSelect.value = clean;
  refreshWearChart();
}

function renderWearAnalysisTable(){
  const tbody = document.getElementById('wearBody');
  const summary = document.getElementById('wearSummary');
  if (!tbody) return;
  if (!wearRows.length) {
    tbody.innerHTML = '<tr><td colspan="8" style="padding:14px;color:var(--muted);">Нет данных для анализа</td></tr>';
    if (summary) summary.textContent = '';
    return;
  }

  let okCount = 0;
  let warnCount = 0;
  let dangerCount = 0;
  const activePair = wearChartModeValue() === 'pair' ? wearChartSelectedPair() : '';

  const htmlRows = wearRows.map(row => {
    const pairStr = String(row.wheel_pair || '').trim();
    const metricKeys = ['prokat', 'greben', 'krut', 'bandage_thickness', 'diameter'];
    const evals = {};
    const dangerLabels = [];
    const warnLabels = [];
    let hasAnyData = false;

    metricKeys.forEach(key => {
      const m = row.metrics?.[key] || null;
      const ev = evaluateWearMetricNorm(key, m?.left, m?.right);
      evals[key] = ev;
      if (ev.level !== 'none') hasAnyData = true;
      if (ev.level === 'danger' && ev.label) dangerLabels.push(ev.label);
      if (ev.level === 'warn' && ev.label) warnLabels.push(ev.label);
    });

    let statusCls = 'wear-st-none';
    let statusTitle = 'Нет данных';
    let statusSub = '';
    if (dangerLabels.length) {
      statusCls = 'wear-st-danger';
      statusTitle = 'Брак';
      statusSub = dangerLabels.join(', ');
      dangerCount += 1;
    } else if (warnLabels.length) {
      statusCls = 'wear-st-warn';
      statusTitle = 'Внимание';
      statusSub = warnLabels.join(', ');
      warnCount += 1;
    } else if (hasAnyData) {
      statusCls = 'wear-st-ok';
      statusTitle = 'В норме';
      okCount += 1;
    }

    const metricCell = (key) => {
      const metric = row.metrics?.[key] || null;
      const ev = evals[key];
      const cellCls = ev.level === 'danger' ? 'wear-cell-danger' : ev.level === 'warn' ? 'wear-cell-warn' : '';
      const forecast = ev.level !== 'danger' ? estimateWearForecast(pairStr, key) : null;
      const forecastHtml = forecast
        ? `<div class="wear-cell-forecast" title="${esc(forecast.tooltip)}">до предела ${esc(forecast.shortText)} (${esc(forecast.dateText)})</div>`
        : '';
      const marginHtml = ev.marginText ? `<div class="wear-cell-margin ${cellCls}">${esc(ev.marginText)}</div>` : '';
      return `
        <td class="wear-metric-cell ${cellCls}">
          ${renderWearSideMetric(metric?.left, 'Л')}
          ${renderWearSideMetric(metric?.right, 'П')}
          ${marginHtml}
          ${forecastHtml}
        </td>
      `;
    };

    const lastInfo = [formatWearDate(row.last_measurement_date), row.last_repair_type].filter(Boolean).join(' · ');
    const isSelected = activePair && activePair === pairStr;
    return `
      <tr class="wear-row-clickable${isSelected ? ' wear-row-active' : ''}" onclick="selectWearPairFromTable('${esc(pairStr)}')" title="Нажмите, чтобы открыть график КП ${esc(pairStr)}">
        <td class="wear-pair">${esc(pairStr)}</td>
        <td class="wear-last">${esc(lastInfo || '—')}</td>
        <td class="wear-status-cell">
          <span class="wear-badge ${statusCls}">${esc(statusTitle)}</span>
          ${statusSub ? `<div class="wear-status-sub">${esc(statusSub)}</div>` : ''}
        </td>
        ${metricCell('prokat')}
        ${metricCell('greben')}
        ${metricCell('krut')}
        ${metricCell('bandage_thickness')}
        ${metricCell('diameter')}
      </tr>
    `;
  }).join('');

  tbody.innerHTML = htmlRows;

  if (summary) {
    const parts = [`КП: ${wearRows.length}`];
    if (okCount) parts.push(`в норме: ${okCount}`);
    if (warnCount) parts.push(`внимание: ${warnCount}`);
    if (dangerCount) parts.push(`брак: ${dangerCount}`);
    summary.textContent = parts.join(' · ');
  }
}
function wearChartNumber(value){
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(String(value).replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}
function wearChartMetricLabel(metricKey){
  const metric = wearChartMetrics.find(item => item && item.key === metricKey);
  return metric?.label || metricKey || '';
}
function wearChartSelectedPair(){
  const select = document.getElementById('wearChartPair');
  const current = String(select?.value || '').trim();
  if (current) return current;
  if (wearChartPairChoice) return String(wearChartPairChoice).trim();
  if (wearChartPairs.length) return String(wearChartPairs[0].wheel_pair || '').trim();
  return '';
}
function wearChartSelectedMetric(){
  const select = document.getElementById('wearChartMetric');
  const current = String(select?.value || '').trim();
  if (current) return current;
  if (wearChartMetricChoice) return String(wearChartMetricChoice).trim();
  if (wearChartMetrics.length) return String(wearChartMetrics[0].key || '').trim();
  return 'prokat';
}
function wearChartModeValue(){
  const select = document.getElementById('wearChartMode');
  const current = String(select?.value || '').trim();
  return current === 'all' ? 'all' : 'pair';
}
function wearChartMetricWorseWhen(metricKey){
  return metricKey === 'prokat' ? 'higher' : 'lower';
}
function wearChartRepresentativeValue(metricKey, left, right){
  const hasLeft = Number.isFinite(left);
  const hasRight = Number.isFinite(right);
  if (!hasLeft && !hasRight) return null;
  if (hasLeft && !hasRight) return left;
  if (!hasLeft && hasRight) return right;
  return wearChartMetricWorseWhen(metricKey) === 'higher' ? Math.max(left, right) : Math.min(left, right);
}
// Экземпляры графиков Chart.js для корректного пересоздания без утечек памяти
let wearMainChartInstance = null;
let wearCardChartInstances = [];
const WEAR_CHART_PALETTE = [
  '#2563eb', '#e05a47', '#16a34a', '#9333ea', '#ea580c', '#0891b2',
  '#db2777', '#4f46e5', '#65a30d', '#ca8a04', '#0d9488', '#64748b',
];

// Преобразует HEX-цвет в rgba с заданной прозрачностью
function wearHexToRgba(hex, alpha){
  const clean = String(hex || '#2563eb').replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Форматирует разницу между левой и правой стороной для всплывающей подсказки
function wearFormatDiff(left, right){
  if (!Number.isFinite(left) || !Number.isFinite(right)) return '';
  const diff = left - right;
  const sign = diff > 0.0001 ? '+' : '';
  return `${sign}${wearNumber(diff)} мм`;
}

// Освобождает основной график Chart.js перед повторной отрисовкой
function destroyWearMainChart(){
  if (wearMainChartInstance) {
    wearMainChartInstance.destroy();
    wearMainChartInstance = null;
  }
}

// Освобождает графики карточек на странице «Графики»
function destroyWearCardCharts(){
  wearCardChartInstances.forEach(inst => {
    try { inst.destroy(); } catch (_) {}
  });
  wearCardChartInstances = [];
}

// Вычисляет расширенные целочисленные границы оси Y с шагом сетки 1 (с учётом линии нормы)
function computeWearYBounds(datasets, metricKey = ''){
  const nums = [];
  (datasets || []).forEach(ds => {
    (ds.data || []).forEach(v => {
      if (Number.isFinite(v)) nums.push(v);
    });
  });
  if (!nums.length) return {};
  let rawMin = Math.min(...nums);
  let rawMax = Math.max(...nums);

  // Если браковочный предел находится рядом с данными (в пределах 6 мм), включаем его в видимую область
  const limits = metricKey ? getWearNormLimits(metricKey) : null;
  if (limits) {
    [limits.yellow, limits.red].forEach((lim) => {
      if (!Number.isFinite(lim)) return;
      if (lim >= rawMin - 6 && lim <= rawMax + 6) {
        rawMin = Math.min(rawMin, lim);
        rawMax = Math.max(rawMax, lim);
      }
    });
  }

  // Добавляем запас по 2 единицы сверху и снизу (для неотрицательных показателей не уходим ниже 0)
  const paddedMin = Math.floor(rawMin) - 2;
  const min = rawMin >= 0 ? Math.max(0, paddedMin) : paddedMin;
  const max = Math.ceil(rawMax) + 2;
  return { min, max, span: max - min };
}

// Плагин Chart.js для отрисовки пунктирных линий норм (жёлтый порог и красный браковочный предел)
const wearLimitLinesPlugin = {
  id: 'wearLimitLines',
  afterDatasetsDraw(chart){
    const limits = chart?.options?.plugins?.wearLimitLines;
    if (!limits) return;
    const { ctx, chartArea, scales } = chart;
    const yScale = scales?.y;
    if (!ctx || !chartArea || !yScale) return;

    const drawLine = (val, color, bgColor, textLabel) => {
      if (!Number.isFinite(val)) return;
      const y = yScale.getPixelForValue(val);
      if (y < chartArea.top - 2 || y > chartArea.bottom + 2) return;

      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = color;
      ctx.moveTo(chartArea.left, y);
      ctx.lineTo(chartArea.right, y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Небольшой бейдж с подписью предела у правого края графика
      ctx.font = '600 11px system-ui, -apple-system, Segoe UI, sans-serif';
      const padX = 6;
      const textW = ctx.measureText(textLabel).width;
      const boxW = textW + padX * 2;
      const boxH = 18;
      const boxX = chartArea.right - boxW - 4;
      const boxY = Math.max(chartArea.top + 2, Math.min(chartArea.bottom - boxH - 2, y - boxH - 3));
      ctx.fillStyle = bgColor;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(boxX, boxY, boxW, boxH, 5);
      else ctx.rect(boxX, boxY, boxW, boxH);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.textBaseline = 'middle';
      ctx.fillText(textLabel, boxX + padX, boxY + boxH / 2);
      ctx.restore();
    };

    if (Number.isFinite(limits.yellow) && limits.yellow !== limits.red) {
      drawLine(limits.yellow, '#b45309', 'rgba(255, 251, 235, 0.92)', `Внимание: ${wearNumber(limits.yellow)}`);
    }
    if (Number.isFinite(limits.red)) {
      drawLine(limits.red, '#dc2626', 'rgba(254, 242, 242, 0.94)', `Предел: ${wearNumber(limits.red)}`);
    }
  },
};

// Создаёт единую конфигурацию Chart.js для графиков анализа износа КП
function buildWearChartConfig({ labels, repairTypes = [], datasets, titleText = '', isPairMode = true, pairDetails = null, metricKey = '' }){
  const yBounds = computeWearYBounds(datasets, metricKey);
  const normLimits = metricKey ? getWearNormLimits(metricKey) : null;
  const yScale = {
    grid: {
      color: '#e5edf7',
      drawTicks: false,
    },
    border: { display: false },
    ticks: {
      stepSize: 1,
      autoSkip: Boolean(yBounds.span && yBounds.span > 24),
      color: '#64748b',
      font: { size: 11, family: 'system-ui, -apple-system, Segoe UI, sans-serif' },
      padding: 8,
      callback(value){
        return wearNumber(value);
      },
    },
  };
  if (Number.isFinite(yBounds.min)) yScale.min = yBounds.min;
  if (Number.isFinite(yBounds.max)) yScale.max = yBounds.max;

  return {
    type: 'line',
    data: { labels, datasets },
    plugins: [wearLimitLinesPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 220 },
      interaction: {
        mode: 'index',
        intersect: false,
      },
      layout: {
        padding: { top: 4, right: 10, bottom: 2, left: 2 },
      },
      plugins: {
        wearLimitLines: normLimits,
        title: {
          display: Boolean(titleText),
          text: titleText,
          align: 'start',
          color: '#102033',
          font: { size: 13, weight: '700', family: 'system-ui, -apple-system, Segoe UI, sans-serif' },
          padding: { top: 0, bottom: 8 },
        },
        legend: {
          display: true,
          position: 'top',
          align: 'end',
          labels: {
            usePointStyle: true,
            pointStyle: 'circle',
            boxWidth: 8,
            boxHeight: 8,
            padding: 14,
            color: '#475569',
            font: { size: 12, weight: '500', family: 'system-ui, -apple-system, Segoe UI, sans-serif' },
          },
        },
        tooltip: {
          enabled: true,
          backgroundColor: 'rgba(15, 23, 42, 0.94)',
          titleColor: '#f8fafc',
          bodyColor: '#e2e8f0',
          footerColor: '#93c5fd',
          borderColor: 'rgba(148, 163, 184, 0.25)',
          borderWidth: 1,
          padding: 10,
          cornerRadius: 8,
          displayColors: true,
          boxPadding: 5,
          titleFont: { size: 12, weight: '700', family: 'system-ui, -apple-system, Segoe UI, sans-serif' },
          bodyFont: { size: 12, family: 'system-ui, -apple-system, Segoe UI, sans-serif' },
          footerFont: { size: 12, weight: '600', family: 'system-ui, -apple-system, Segoe UI, sans-serif' },
          callbacks: {
            title(items){
              if (!items.length) return '';
              const idx = items[0].dataIndex;
              const dateText = labels[idx] || '';
              const repair = repairTypes[idx] ? ` · ${repairTypes[idx]}` : '';
              return `${dateText}${repair}`;
            },
            label(ctx){
              const val = ctx.parsed?.y;
              if (!Number.isFinite(val)) return `${ctx.dataset.label}: —`;
              // В режиме «Все КП» дополнительно показываем значения левой и правой стороны
              if (!isPairMode && pairDetails && pairDetails[ctx.datasetIndex]) {
                const detail = pairDetails[ctx.datasetIndex][ctx.dataIndex];
                if (detail && (Number.isFinite(detail.left) || Number.isFinite(detail.right))) {
                  const lTxt = Number.isFinite(detail.left) ? wearNumber(detail.left) : '—';
                  const rTxt = Number.isFinite(detail.right) ? wearNumber(detail.right) : '—';
                  return `${ctx.dataset.label}: ${wearNumber(val)} мм (Л: ${lTxt} / П: ${rTxt})`;
                }
              }
              return `${ctx.dataset.label}: ${wearNumber(val)} мм`;
            },
            footer(items){
              if (!isPairMode || items.length < 2) return '';
              const idx = items[0].dataIndex;
              const leftVal = datasets[0]?.data?.[idx];
              const rightVal = datasets[1]?.data?.[idx];
              const diffText = wearFormatDiff(leftVal, rightVal);
              return diffText ? `Разница (Л − П): ${diffText}` : '';
            },
          },
        },
      },
      scales: {
        x: {
          grid: {
            color: 'rgba(226, 232, 240, 0.55)',
            drawTicks: false,
          },
          border: { color: '#cbd5e1' },
          ticks: {
            color: '#64748b',
            font: { size: 11, family: 'system-ui, -apple-system, Segoe UI, sans-serif' },
            maxRotation: 0,
            autoSkip: true,
            autoSkipPadding: 18,
            padding: 6,
          },
        },
        y: yScale,
      },
    },
  };
}

// Формирует наборы данных (Левая / Правая сторона) для графика одной КП
function buildPairDatasets(points, metricKey, ctx){
  const leftVals = points.map(point => {
    const v = wearChartNumber(point?.metrics?.[metricKey]?.left);
    return Number.isFinite(v) ? v : null;
  });
  const rightVals = points.map(point => {
    const v = wearChartNumber(point?.metrics?.[metricKey]?.right);
    return Number.isFinite(v) ? v : null;
  });

  const makeGradient = (color) => {
    if (!ctx) return wearHexToRgba(color, 0.1);
    const grad = ctx.createLinearGradient(0, 0, 0, 240);
    grad.addColorStop(0, wearHexToRgba(color, 0.16));
    grad.addColorStop(1, wearHexToRgba(color, 0.0));
    return grad;
  };

  return [
    {
      label: 'Левая сторона',
      data: leftVals,
      borderColor: '#2563eb',
      backgroundColor: makeGradient('#2563eb'),
      fill: true,
      tension: 0.25,
      spanGaps: true,
      borderWidth: 2.5,
      pointRadius: 4,
      pointHoverRadius: 6.5,
      pointBackgroundColor: '#ffffff',
      pointBorderColor: '#2563eb',
      pointBorderWidth: 2.2,
    },
    {
      label: 'Правая сторона',
      data: rightVals,
      borderColor: '#e05a47',
      backgroundColor: makeGradient('#e05a47'),
      fill: true,
      tension: 0.25,
      spanGaps: true,
      borderWidth: 2.5,
      pointRadius: 4,
      pointHoverRadius: 6.5,
      pointBackgroundColor: '#ffffff',
      pointBorderColor: '#e05a47',
      pointBorderWidth: 2.2,
    },
  ];
}

function renderWearChartsGrid(){
  const grid = document.getElementById('wearChartsGrid');
  const empty = document.getElementById('wearChartsEmpty');
  if (!grid || !empty) return;
  destroyWearCardCharts();
  const metricKey = wearChartSelectedMetric();
  const metricLabel = wearChartMetricLabel(metricKey);
  if (!wearChartPairs.length) {
    grid.innerHTML = '';
    empty.textContent = 'Нет данных для графиков.';
    return;
  }
  empty.textContent = '';

  const prepared = wearChartPairs.map((pair, idx) => {
    const pairValue = String(pair.wheel_pair || '').trim();
    const points = Array.isArray(pair.points) ? pair.points : [];
    const axisDates = points.map(point => String(point?.measurement_date || '').trim()).filter(Boolean);
    const firstDate = axisDates[0] ? formatWearDate(axisDates[0]) : '';
    const lastDate = axisDates[axisDates.length - 1] ? formatWearDate(axisDates[axisDates.length - 1]) : '';
    const subtitle = firstDate
      ? `${metricLabel} · ${firstDate}${lastDate && lastDate !== firstDate ? ` — ${lastDate}` : ''}`
      : metricLabel;
    const hasData = points.some(point =>
      Number.isFinite(wearChartNumber(point?.metrics?.[metricKey]?.left)) ||
      Number.isFinite(wearChartNumber(point?.metrics?.[metricKey]?.right))
    );
    const emptyText = !axisDates.length || !hasData
      ? 'Для выбранной КП и показателя пока нет данных.'
      : (axisDates.length < 2 ? 'Показан один замер — для линии нужен хотя бы ещё один.' : '');
    return { idx, pairValue, points, subtitle, hasData, emptyText };
  });

  grid.innerHTML = prepared.map(item => `
    <article class="wear-chart-card">
      <div class="wear-chart-card-head">
        <div>
          <div class="wear-chart-card-title">КП ${esc(item.pairValue || '—')}</div>
          <div class="wear-chart-card-subtitle">${esc(item.subtitle)}</div>
        </div>
        <div class="wear-chart-card-count">${item.points.length ? `${item.points.length} зам.` : 'нет данных'}</div>
      </div>
      <div class="wear-chart-shell wear-chart-shell--card">
        <canvas id="wearCardChart_${item.idx}" class="wear-chart-canvas" aria-label="График КП ${esc(item.pairValue || '')}"></canvas>
        <div class="wear-chart-empty">${esc(item.emptyText)}</div>
      </div>
    </article>
  `).join('');

  if (typeof Chart === 'undefined') return;

  prepared.forEach(item => {
    if (!item.hasData) return;
    const canvas = document.getElementById(`wearCardChart_${item.idx}`);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const labels = item.points.map(p => formatWearDate(p?.measurement_date) || String(p?.measurement_date || ''));
    const repairTypes = item.points.map(p => String(p?.repair_type || '').trim());
    const datasets = buildPairDatasets(item.points, metricKey, ctx);
    const cfg = buildWearChartConfig({
      labels,
      repairTypes,
      datasets,
      titleText: '',
      isPairMode: true,
      metricKey,
    });
    wearCardChartInstances.push(new Chart(ctx, cfg));
  });
}

function renderWearChartControls(){
  const modeSelect = document.getElementById('wearChartMode');
  const pairSelect = document.getElementById('wearChartPair');
  const metricSelect = document.getElementById('wearChartMetric');
  const pairLabel = pairSelect?.closest('label');
  if (modeSelect) {
    const previous = String(wearChartMode || modeSelect.value || 'pair').trim();
    modeSelect.value = previous === 'all' ? 'all' : 'pair';
    wearChartMode = modeSelect.value;
  }
  if (pairLabel) pairLabel.style.display = wearChartMode === 'all' ? 'none' : '';
  if (pairSelect) {
    const previous = String(pairSelect.value || wearChartPairChoice || '').trim();
    pairSelect.innerHTML = wearChartPairs.map(item => {
      const value = String(item.wheel_pair || '').trim();
      return `<option value="${esc(value)}">КП ${esc(value)}</option>`;
    }).join('');
    if (previous && [...pairSelect.options].some(option => option.value === previous)) {
      pairSelect.value = previous;
    } else if (pairSelect.options.length) {
      pairSelect.value = pairSelect.options[0].value;
    }
    wearChartPairChoice = String(pairSelect.value || previous || '').trim();
  }
  if (metricSelect) {
    const previous = String(metricSelect.value || wearChartMetricChoice || '').trim();
    metricSelect.innerHTML = wearChartMetrics.map(item => {
      const value = String(item.key || '').trim();
      return `<option value="${esc(value)}">${esc(item.label || value)}</option>`;
    }).join('');
    if (previous && [...metricSelect.options].some(option => option.value === previous)) {
      metricSelect.value = previous;
    } else if (metricSelect.options.length) {
      metricSelect.value = metricSelect.options[0].value;
    }
    wearChartMetricChoice = String(metricSelect.value || previous || '').trim();
  }
}

function renderWearChart(){
  const canvas = document.getElementById('wearChartCanvas');
  const empty = document.getElementById('wearChartEmpty');
  if (!canvas || !empty) return;
  destroyWearMainChart();
  if (typeof Chart === 'undefined') {
    empty.textContent = 'Библиотека графиков не загружена.';
    return;
  }

  const metricKey = wearChartSelectedMetric();
  const metricLabel = wearChartMetricLabel(metricKey);
  const mode = wearChartModeValue();
  const ctx = canvas.getContext('2d');

  if (mode === 'all') {
    const dateSet = new Set();
    const repairByDate = new Map();
    wearChartPairs.forEach(pair => {
      (pair.points || []).forEach(point => {
        const date = String(point?.measurement_date || '').trim();
        if (date) {
          dateSet.add(date);
          if (!repairByDate.has(date) && point?.repair_type) {
            repairByDate.set(date, String(point.repair_type).trim());
          }
        }
      });
    });
    const rawDates = [...dateSet].sort();
    const labels = rawDates.map(d => formatWearDate(d) || d);
    const repairTypes = rawDates.map(d => repairByDate.get(d) || '');
    const pairDetails = [];

    const datasets = wearChartPairs.map((pair, index) => {
      const pointMap = new Map();
      (pair.points || []).forEach(point => {
        const date = String(point?.measurement_date || '').trim();
        if (!date) return;
        pointMap.set(date, {
          left: wearChartNumber(point?.metrics?.[metricKey]?.left),
          right: wearChartNumber(point?.metrics?.[metricKey]?.right),
        });
      });
      const color = WEAR_CHART_PALETTE[index % WEAR_CHART_PALETTE.length];
      const details = rawDates.map(date => pointMap.get(date) || { left: NaN, right: NaN });
      pairDetails.push(details);
      return {
        label: `КП ${String(pair.wheel_pair || '').trim()}`,
        data: details.map(item => {
          const val = wearChartRepresentativeValue(metricKey, item.left, item.right);
          return Number.isFinite(val) ? val : null;
        }),
        borderColor: color,
        backgroundColor: color,
        fill: false,
        tension: 0.22,
        spanGaps: true,
        borderWidth: 2.3,
        pointRadius: 3.6,
        pointHoverRadius: 6,
        pointBackgroundColor: '#ffffff',
        pointBorderColor: color,
        pointBorderWidth: 2,
      };
    });

    const hasAnyValue = datasets.some(ds => ds.data.some(v => Number.isFinite(v)));
    if (!rawDates.length || !hasAnyValue) {
      empty.textContent = 'Для общего графика пока недостаточно данных.';
      return;
    }

    const firstDate = labels[0] || '';
    const lastDate = labels[labels.length - 1] || '';
    const dateRange = firstDate ? `${firstDate}${lastDate && lastDate !== firstDate ? ` — ${lastDate}` : ''}` : '';
    const cfg = buildWearChartConfig({
      labels,
      repairTypes,
      datasets,
      titleText: [metricLabel, 'Все КП', dateRange].filter(Boolean).join(' · '),
      isPairMode: false,
      pairDetails,
      metricKey,
    });
    wearMainChartInstance = new Chart(ctx, cfg);
    empty.textContent = rawDates.length < 2 ? 'Показан один замер — для линии нужен хотя бы ещё один.' : '';
    return;
  }

  // Режим «Одна КП»
  const pairValue = wearChartSelectedPair();
  const pairData = wearChartPairs.find(item => String(item.wheel_pair || '').trim() === pairValue) || wearChartPairs[0] || null;
  const points = Array.isArray(pairData?.points) ? pairData.points : [];
  const rawDates = points.map(point => String(point?.measurement_date || '').trim()).filter(Boolean);
  const datasets = buildPairDatasets(points, metricKey, ctx);
  const hasAnyValue = datasets.some(ds => ds.data.some(v => Number.isFinite(v)));

  if (!pairData || !rawDates.length || !hasAnyValue) {
    empty.textContent = 'Для выбранной КП и показателя пока нет достаточных данных для графика.';
    return;
  }

  const labels = points.map(point => formatWearDate(point?.measurement_date) || String(point?.measurement_date || ''));
  const repairTypes = points.map(point => String(point?.repair_type || '').trim());
  const firstDate = labels[0] || '';
  const lastDate = labels[labels.length - 1] || '';
  const dateRange = firstDate ? `${firstDate}${lastDate && lastDate !== firstDate ? ` — ${lastDate}` : ''}` : '';
  const cfg = buildWearChartConfig({
    labels,
    repairTypes,
    datasets,
    titleText: [metricLabel, `КП ${pairValue || '—'}`, dateRange].filter(Boolean).join(' · '),
    isPairMode: true,
    metricKey,
  });
  wearMainChartInstance = new Chart(ctx, cfg);
  empty.textContent = rawDates.length < 2 ? 'Показан один замер — для линии нужен хотя бы ещё один.' : '';
}

function refreshWearChart(){
  renderWearChartControls();
  if (document.getElementById('wearChartsGrid')) renderWearChartsGrid();
  if (document.getElementById('wearChartCanvas')) renderWearChart();
  if (document.getElementById('wearBody')) renderWearAnalysisTable();
  applyWearPageView();
  writeWearPageState();
}
function openWearChartsPage(){
  const loco = String(document.getElementById('wearLocomotive')?.value || wearSelectedLoco || '').trim();
  const dateFromInput = document.getElementById('wearDateFrom');
  const dateToInput = document.getElementById('wearDateTo');
  // Берём актуальное значение поля даты (включая пустое при очистке)
  const dateFrom = dateFromInput ? String(dateFromInput.value ?? '').trim() : String(wearDateFrom || '').trim();
  const dateTo = dateToInput ? String(dateToInput.value ?? '').trim() : String(wearDateTo || '').trim();
  const mode = wearChartModeValue();
  wearSelectedLoco = loco;
  wearDateFrom = dateFrom;
  wearDateTo = dateTo;
  wearChartMode = mode;
  wearChartPairChoice = String(document.getElementById('wearChartPair')?.value || wearChartPairChoice || '').trim();
  wearChartMetricChoice = String(document.getElementById('wearChartMetric')?.value || wearChartMetricChoice || '').trim();
  writeWearPageState();
  const params = new URLSearchParams();
  if (loco) params.set('locomotive', loco);
  if (dateFrom) params.set('date_from', dateFrom);
  if (dateTo) params.set('date_to', dateTo);
  if (mode) params.set('mode', mode);
  window.location.href = `${API}/wear-charts${params.toString() ? `?${params.toString()}` : ''}`;
}
async function exportWearChartPng(){
  const status = document.getElementById('wearStatus');
  const mainCanvas = document.getElementById('wearChartCanvas');
  const downloadCanvas = (canvasEl) => {
    canvasEl.toBlob((pngBlob) => {
      if (!pngBlob) {
        if (status) status.textContent = 'Не удалось создать PNG';
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(pngBlob);
      a.download = `wear-analysis-${wearSelectedLoco || 'chart'}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      if (status) status.textContent = 'График сохранён в PNG';
    }, 'image/png');
  };

  try {
    // Экспорт основного графика на вкладке «Анализ износа»
    if (mainCanvas && wearMainChartInstance) {
      const out = document.createElement('canvas');
      out.width = mainCanvas.width;
      out.height = mainCanvas.height;
      const ctx = out.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(mainCanvas, 0, 0);
      downloadCanvas(out);
      return;
    }

    // Экспорт сетки карточек на странице «Графики» в единое изображение PNG
    if (wearCardChartInstances.length) {
      const cards = wearCardChartInstances
        .map(inst => ({
          canvas: inst.canvas,
          title: inst.canvas?.closest('.wear-chart-card')?.querySelector('.wear-chart-card-title')?.textContent?.trim() || '',
        }))
        .filter(item => item.canvas && item.canvas.width > 0 && item.canvas.height > 0);
      if (!cards.length) return;
      const cols = Math.min(2, cards.length);
      const rows = Math.ceil(cards.length / cols);
      const pad = 24;
      const titleH = 30;
      const cellW = Math.max(...cards.map(c => c.canvas.width));
      const cellH = Math.max(...cards.map(c => c.canvas.height));
      const out = document.createElement('canvas');
      out.width = cols * cellW + (cols + 1) * pad;
      out.height = rows * (cellH + titleH) + (rows + 1) * pad;
      const ctx = out.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.font = 'bold 20px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.fillStyle = '#102033';
      cards.forEach((item, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = pad + col * (cellW + pad);
        const y = pad + row * (cellH + titleH + pad);
        if (item.title) ctx.fillText(item.title, x + 4, y + 20);
        ctx.drawImage(item.canvas, x, y + titleH);
      });
      downloadCanvas(out);
    }
  } catch (error) {
    if (status) status.textContent = error.message || 'Не удалось создать PNG';
  }
}
async function loadWearAnalysis(nextLoco = ''){
  const status = document.getElementById('wearStatus');
  const select = document.getElementById('wearLocomotive');
  const dateFromInput = document.getElementById('wearDateFrom');
  const dateToInput = document.getElementById('wearDateTo');
  const refreshBtn = document.getElementById('wearRefreshBtn');
  const loco = String(nextLoco || select?.value || wearSelectedLoco || state?.locomotive || kpSelectedLoco || '').trim();
  // Если поле даты есть в DOM, используем именно его значение (чтобы очистка даты не восстанавливала старое значение)
  const dateFrom = dateFromInput ? String(dateFromInput.value ?? '').trim() : String(wearDateFrom || '').trim();
  const dateTo = dateToInput ? String(dateToInput.value ?? '').trim() : String(wearDateTo || '').trim();
  if (select && loco) select.value = loco;
  if (dateFromInput) dateFromInput.value = dateFrom;
  if (dateToInput) dateToInput.value = dateTo;
  wearSelectedLoco = loco;
  wearDateFrom = dateFrom;
  wearDateTo = dateTo;
  if (status) status.textContent = 'Загрузка анализа...';
  if (refreshBtn) refreshBtn.disabled = true;
  wearLoading = true;
  try {
    const params = new URLSearchParams();
    if (loco) params.set('locomotive', loco);
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    const res = await fetch(`${API}/api/wear-analysis?${params.toString()}`, { cache: 'no-store' });
    if (!res.ok) {
      wearRows = [];
      renderWearAnalysisTable();
      if (status) status.textContent = 'Не удалось загрузить анализ';
      return;
    }
    const payload = await res.json();
    wearSelectedLoco = payload.locomotive || loco;
    wearDateFrom = payload.date_from !== undefined && payload.date_from !== null ? String(payload.date_from).trim() : dateFrom;
    wearDateTo = payload.date_to !== undefined && payload.date_to !== null ? String(payload.date_to).trim() : dateTo;
    if (dateFromInput) dateFromInput.value = wearDateFrom;
    if (dateToInput) dateToInput.value = wearDateTo;
    wearRows = payload.rows || [];
    wearNorms = payload.norms || {};
    wearChartPairs = Array.isArray(payload.chart?.pairs) ? payload.chart.pairs : [];
    wearChartMetrics = Array.isArray(payload.chart?.metrics) ? payload.chart.metrics : [];
    renderWearLocomotiveOptions();
    refreshWearChart();
    renderWearAnalysisTable();
    writeWearPageState();
    if (status) {
      const countText = payload.series ? `${payload.series} ${payload.locomotive}` : payload.locomotive;
      const periodText = (wearDateFrom || wearDateTo) ? ` · период ${wearDateFrom || '...'} — ${wearDateTo || '...'}` : '';
      status.textContent = payload.rows?.length ? `Загружен анализ для ${countText}${periodText}` : 'Нет данных для анализа';
    }
  } catch (error) {
    wearRows = [];
    wearChartPairs = [];
    wearChartMetrics = [];
    renderWearAnalysisTable();
    refreshWearChart();
    if (status) status.textContent = error.message || 'Не удалось загрузить анализ';
  } finally {
    wearLoading = false;
    if (refreshBtn) refreshBtn.disabled = false;
  }
}
function applyKpSearchFilter(){
  const textValue = (document.getElementById('kpSearch')?.value || kpSearchText || '').trim().toLowerCase();
  kpSearchText = textValue;
  document.querySelectorAll('#kpBody tr').forEach(tr => {
    const haystack = (tr.dataset.search || tr.textContent || '').toLowerCase();
    tr.style.display = !textValue || haystack.includes(textValue) ? '' : 'none';
  });
}
function kpCellElement(row, col){
  return document.querySelector(`#kpBody input[data-row="${row}"][data-col="${col}"]`);
}
function kpCellInBounds(row, col){
  return row >= 0 && row < kpRows.length && col >= 0 && col <= 3 && !kpAllMode;
}
function clearKpSelection(){
  kpSelectionAnchor = null;
  kpSelectionFocus = null;
  renderKpSelectionHighlight();
}
function kpSelectionRect(){
  if (!kpSelectionAnchor || !kpSelectionFocus) return null;
  return {
    top: Math.min(kpSelectionAnchor.row, kpSelectionFocus.row),
    bottom: Math.max(kpSelectionAnchor.row, kpSelectionFocus.row),
    left: Math.min(kpSelectionAnchor.col, kpSelectionFocus.col),
    right: Math.max(kpSelectionAnchor.col, kpSelectionFocus.col),
  };
}
function renderKpSelectionHighlight(){
  document.querySelectorAll('#kpBody td.selected').forEach(td => {
    td.classList.remove('selected');
    td.style.boxShadow = '';
    const input = td.querySelector('input');
    if (input) input.style.boxShadow = '';
  });
  const rect = kpSelectionRect();
  if (!rect) return;
  for (let r = rect.top; r <= rect.bottom; r += 1) {
    for (let c = rect.left; c <= rect.right; c += 1) {
      const td = document.querySelector(`#kpBody tr[data-row="${r}"] td[data-col="${c}"]`);
      if (td) {
        td.classList.add('selected');
        const shadows = [];
        if (r === rect.top) shadows.push('inset 0 1.5px 0 0 #2f6fed');
        if (r === rect.bottom) shadows.push('inset 0 -1.5px 0 0 #2f6fed');
        if (c === rect.left) shadows.push('inset 1.5px 0 0 0 #2f6fed');
        if (c === rect.right) shadows.push('inset -1.5px 0 0 0 #2f6fed');
        if (shadows.length > 0) td.style.setProperty('box-shadow', shadows.join(', '), 'important');
        else td.style.boxShadow = '';
      }
    }
  }
}
function selectKpCell(row, col, extend = false){
  if (!kpCellInBounds(row, col)) return;
  const cell = { row, col };
  if (!extend || !kpSelectionAnchor) {
    kpSelectionAnchor = cell;
  }
  kpSelectionFocus = cell;
  renderKpSelectionHighlight();
}
function focusKpCell(row, col, extend = false){
  if (!kpCellInBounds(row, col)) return;
  selectKpCell(row, col, extend);
  const input = kpCellElement(row, col);
  if (input) {
    kpSuppressFocusSelection = true;
    input.focus();
    kpSuppressFocusSelection = false;
  }
}
function kpCellValue(row, col){
  const input = kpCellElement(row, col);
  if (input) return input.value || '';
  return kpRows[row]?.values?.[col] ?? '';
}
function setKpCellValue(row, col, value){
  if (!kpRows[row] || !kpCellInBounds(row, col)) return false;
  const next = String(value ?? '').trim().replace('.', ',');
  kpRows[row].values[col] = next;
  const input = kpCellElement(row, col);
  if (input && input.value !== next) input.value = next;
  return true;
}
async function copyKpSelectionToClipboard(){
  const rect = kpSelectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : (kpSelectionFocus || kpSelectionAnchor);
  if (!start || !kpCellInBounds(start.row, start.col)) return;
  const end = rect ? { row: rect.bottom, col: rect.right } : start;
  const lines = [];
  for (let r = start.row; r <= end.row; r += 1) {
    const rowValues = [];
    for (let c = start.col; c <= end.col; c += 1) {
      rowValues.push(kpCellValue(r, c));
    }
    lines.push(rowValues.join('\t'));
  }
  await writeClipboardText(lines.join('\n'));
  renderKpStatus('Скопировано');
}
async function pasteKpClipboard(row, col){
  if (!CAN_EDIT || kpAllMode || kpLoading) return;
  const text = await readClipboardText();
  if (!text) return;
  await pasteKpMatrix(text, row, col);
}
function parseKpClipboardMatrix(text){
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.map(line => line.split('\t'));
}
// Помечает КП данные как изменённые без автоматической перезаписи БД
function markKpDirty(){
  kpDirty = true;
  renderKpStatus('Есть несохранённые изменения — нажмите «Сохранить»');
}

async function pasteKpMatrix(text, row, col){
  if (!CAN_EDIT || kpAllMode || kpLoading || !kpEditMode || kpSelectedVersion) return false;
  const rect = kpSelectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : { row, col };
  const rows = parseKpClipboardMatrix(text);
  if (!rows.length) return false;
  let touched = false;
  for (let r = 0; r < rows.length; r += 1) {
    for (let c = 0; c < rows[r].length; c += 1) {
      const targetRow = start.row + r;
      const targetCol = start.col + c;
      if (!kpCellInBounds(targetRow, targetCol)) continue;
      touched = setKpCellValue(targetRow, targetCol, rows[r][c]) || touched;
    }
  }
  if (!touched) return false;
  focusKpCell(start.row, start.col);
  markKpDirty();
  return true;
}
async function handleKpCellPaste(event, row, col){
  if (!CAN_EDIT || kpAllMode || kpLoading || !kpEditMode || kpSelectedVersion) return;
  const text = event.clipboardData?.getData('text/plain') || await readClipboardText();
  if (!text) return;
  event.preventDefault();
  await pasteKpMatrix(text, row, col);
}
async function clearKpSelectedCells(row, col){
  if (!CAN_EDIT || kpAllMode || kpLoading || !kpEditMode || kpSelectedVersion) return;
  const rect = kpSelectionRect();
  const start = rect ? { row: rect.top, col: rect.left } : (kpSelectionFocus || kpSelectionAnchor || { row, col });
  if (!kpCellInBounds(start.row, start.col)) return;
  const end = rect ? { row: rect.bottom, col: rect.right } : start;
  let touched = false;
  for (let r = start.row; r <= end.row; r += 1) {
    for (let c = start.col; c <= end.col; c += 1) {
      touched = setKpCellValue(r, c, '') || touched;
    }
  }
  if (!touched) return;
  focusKpCell(start.row, start.col);
  markKpDirty();
}
function kpRowValues(rowIndex){
  const row = kpRows[rowIndex];
  if (!row) return [];
  return row.values || [];
}
function handleKpCellFocus(row, col, input){
  if (!kpAllMode && !kpSuppressFocusSelection) selectKpCell(row, col, false);
  if (!input) return;
  input.select?.();
}
function handleKpCellMouseDown(event, row, col){
  if (!CAN_EDIT || kpAllMode) return true;
  if (event.button !== 0) return true;
  const input = event.currentTarget;
  if (input) {
    kpSuppressFocusSelection = true;
    input.focus();
    kpSuppressFocusSelection = false;
  }
  if (event.shiftKey && kpSelectionAnchor) {
    selectKpCell(kpSelectionAnchor.row, kpSelectionAnchor.col, true);
    selectKpCell(row, col, true);
  } else {
    selectKpCell(row, col, false);
  }
  if (input) input.select?.();
  event.preventDefault();
  return false;
}
function handleKpCellChange(row, col, value, input){
  if (!CAN_EDIT || kpAllMode || kpLoading || !kpEditMode || kpSelectedVersion) return;
  const next = String(value ?? '').trim().replace('.', ',');
  if (!kpRows[row]) return;
  kpRows[row].values[col] = next;
  if (input) input.value = next;
  markKpDirty();
}
function handleKpKeydown(event, row, col){
  if (kpAllMode) return;
  const key = event.key;
  const ctrlOrMeta = event.ctrlKey || event.metaKey;
  if (ctrlOrMeta && key.toLowerCase() === 'c') {
    event.preventDefault();
    copyKpSelectionToClipboard();
    return;
  }
  if ((key === 'Delete' || key === 'Backspace') && kpEditMode && !kpSelectedVersion) {
    event.preventDefault();
    clearKpSelectedCells(row, col);
    return;
  }
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) {
    event.preventDefault();
    let nextRow = row;
    let nextCol = col;
    if (key === 'ArrowLeft' && col > 0) nextCol = col - 1;
    if (key === 'ArrowRight' && col < 3) nextCol = col + 1;
    if (key === 'ArrowUp' && row > 0) nextRow = row - 1;
    if (key === 'ArrowDown' && row < kpRows.length - 1) nextRow = row + 1;
    focusKpCell(nextRow, nextCol, event.shiftKey);
  }
}
function collectKpRowsFromView(){
  return kpRows.map((row, rowIndex) => {
    if (kpAllMode) return row.values || [];
    const values = ['', '', '', ''];
    values[0] = kpCellElement(rowIndex, 0)?.value ?? row.values?.[0] ?? `${rowIndex + 1}`;
    values[1] = kpCellElement(rowIndex, 1)?.value ?? row.values?.[1] ?? '';
    values[2] = kpCellElement(rowIndex, 2)?.value ?? row.values?.[2] ?? '';
    values[3] = kpCellElement(rowIndex, 3)?.value ?? row.values?.[3] ?? '';
    return values.map(value => String(value ?? '').trim());
  });
}
async function saveKpDataChanges(){
  if (!CAN_EDIT || kpAllMode || kpLoading || kpSelectedVersion) return false;
  const loco = (kpSelectedLoco || '').trim();
  if (!loco || loco === 'Все локомотивы') return false;
  const rows = collectKpRowsFromView();
  kpLoading = true;
  renderKpStatus('Сохранение КП данных...');
    try {
      const res = await fetch(`${API}/api/kp-data`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ locomotive: loco, rows }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        kpLoading = false;
        await loadKpData(loco);
        renderKpStatus(err.error || 'Не удалось сохранить КП данные');
        return false;
      }
    const payload = await res.json();
    kpSelectedLoco = payload.selected_locomotive || loco;
    kpAllMode = !!payload.all_mode;
    kpSelectedStatus = payload.status || null;
    kpRows = payload.rows || [];
    kpVersions = payload.versions || [];
    kpSelectedVersion = payload.selected_version || null;
    if (state && kpSelectedLoco && kpSelectedLoco === state.locomotive) {
      state.kp = payload.kp_map || {};
      recalcDiameters();
    }
    renderKpLocomotiveOptions();
    renderKpTable();
    renderKpStatus(kpStatusLabel(kpSelectedStatus, kpAllMode, kpRows.length));
    return true;
  } finally {
    kpLoading = false;
  }
}
function applyKpPayload(payload, fallbackLoco){
  kpSelectedLoco = payload.selected_locomotive || fallbackLoco || kpSelectedLoco;
  kpAllMode = !!payload.all_mode;
  kpSelectedStatus = payload.status || null;
  kpRows = payload.rows || [];
  kpVersions = payload.versions || [];
  kpSelectedVersion = payload.selected_version || null;
  renderKpLocomotiveOptions();
  renderKpTable();
}
async function loadKpData(nextValue, versionId = null){
  if (kpEditMode && kpDirty) {
    if (!confirm('Есть несохранённые изменения в КП данных. Продолжить без сохранения?')) {
      const select = document.getElementById('kpLocomotive');
      if (select && kpSelectedLoco) select.value = kpSelectedLoco;
      const verSelect = document.getElementById('kpVersion');
      if (verSelect) verSelect.value = kpSelectedVersion ? String(kpSelectedVersion.id) : '';
      return;
    }
  }
  kpEditMode = false;
  kpDirty = false;
  kpEditBannerText = '';
  kpSnapshotBeforeEdit = null;
  const select = document.getElementById('kpLocomotive');
  const value = String(nextValue ?? select?.value ?? kpSelectedLoco ?? state?.locomotive ?? '').trim();
  if (select && value && select.value !== value) {
    select.value = value;
  }
  kpSelectedLoco = value || (state?.locomotive || '');
  kpSelectedVersion = versionId ? { id: Number(versionId) } : null;
  clearKpSelection();
  kpLoading = true;
  renderKpStatus('Загрузка КП данных...');
  try {
    const params = new URLSearchParams({ locomotive: kpSelectedLoco });
    if (versionId) params.set('version_id', String(versionId));
    const res = await fetch(`${API}/api/kp-data?${params.toString()}`, { cache: 'no-store' });
    if (!res.ok) {
      kpRows = [];
      kpAllMode = false;
      renderKpTable();
      renderKpStatus('Не удалось загрузить КП данные');
      return;
    }
    const payload = await res.json();
    applyKpPayload(payload, kpSelectedLoco);
    renderKpStatus(kpStatusLabel(kpSelectedStatus, kpAllMode, kpRows.length));
  } finally {
    kpLoading = false;
  }
}
function renderRepairOptions(){
  const select = document.getElementById('repairType');
  const current = normalizeRepairType(currentRepairType || '');
  const options = allowedRepairs(getCurrentLoco());
  select.innerHTML = options.map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join('');
  select.value = options.includes(current) ? current : '';
  currentRepairType = select.value || '';
}
function updateArchiveSortButton(){
  const btn = document.getElementById('archiveSortBtn');
  if (!btn) return;
  if (archiveSortDesc) {
    btn.textContent = '⬇ НОВЫЕ → СТАРЫЕ';
    btn.title = 'Показать замеры от новых к старым';
  } else {
    btn.textContent = '⬆ СТАРЫЕ → НОВЫЕ';
    btn.title = 'Показать замеры от старых к новым';
  }
}
function renderMeta(){
  const meta = document.getElementById('inputMeta');
  if (!meta) return;
  meta.textContent = '';
}
function renderArchiveTable(){
  const tbody = document.getElementById('archiveBody');
  if (!tbody) return;
  if (!archiveRows.length) {
    archiveSelectedMeasurementKey = null;
    tbody.innerHTML = '<tr><td colspan="20" style="padding:14px;color:var(--muted);">Архив пуст</td></tr>';
    return;
  }
  const measurementSpans = new Map();
  const sectionSpans = new Map();
  let start = 0;
  while (start < archiveRows.length) {
    const base = archiveRows[start];
    const key = `${base.year}|${base.measurement_date}|${base.locomotive}|${base.repair_type}`;
    let end = start + 1;
    while (end < archiveRows.length) {
      const row = archiveRows[end];
      const rowKey = `${row.year}|${row.measurement_date}|${row.locomotive}|${row.repair_type}`;
      if (rowKey !== key) break;
      end += 1;
    }
    measurementSpans.set(start, end - start);
    start = end;
  }
  start = 0;
  while (start < archiveRows.length) {
    const base = archiveRows[start];
    const key = `${base.year}|${base.measurement_date}|${base.locomotive}|${base.repair_type}`;
    const section = String(base.section || base.values?.[0] || '1').trim() || '1';
    let end = start + 1;
    while (end < archiveRows.length) {
      const row = archiveRows[end];
      const rowKey = `${row.year}|${row.measurement_date}|${row.locomotive}|${row.repair_type}`;
      const rowSection = String(row.section || row.values?.[0] || '1').trim() || '1';
      if (rowKey !== key || rowSection !== section) break;
      end += 1;
    }
    sectionSpans.set(start, end - start);
    start = end;
  }
  // Определяем секции, которые являются последними в своём замере
  // (нужно для нижней синей рамки rowspan-ячеек статистики)
  const lastSectionStarts = new Set();
  for (const [startIdx, sSpan] of sectionSpans.entries()) {
    const lastRowOfSection = startIdx + sSpan - 1;
    const rowKey = archiveMeasurementKey(archiveRows[startIdx]);
    const nextIdx = lastRowOfSection + 1;
    if (nextIdx >= archiveRows.length || archiveMeasurementKey(archiveRows[nextIdx]) !== rowKey) {
      lastSectionStarts.add(startIdx);
    }
  }
  tbody.innerHTML = archiveRows.map((row, rowIndex) => {
    const values = row.values || [];
    const rowMeta = archiveRows[rowIndex];
    const rowKey = archiveMeasurementKey(rowMeta);
    const prevKey = rowIndex > 0 ? archiveMeasurementKey(archiveRows[rowIndex - 1]) : '';
    const nextKey = rowIndex < archiveRows.length - 1 ? archiveMeasurementKey(archiveRows[rowIndex + 1]) : '';
    const rowClasses = ['measurement-row'];
    if (rowKey && rowKey !== prevKey) rowClasses.push('measurement-start');
    if (rowKey && rowKey !== nextKey) rowClasses.push('measurement-end');
    const rowSection = String(row.section || row.values?.[0] || '1').trim() || '1';
    const prevRow = rowIndex > 0 ? archiveRows[rowIndex - 1] : null;
    const prevRowKey = prevRow ? archiveMeasurementKey(prevRow) : '';
    const prevRowSection = prevRow ? (String(prevRow.section || prevRow.values?.[0] || '1').trim() || '1') : '';
    if (rowKey !== prevRowKey || rowSection !== prevRowSection) rowClasses.push('section-start');
    const cells = values.map((value, index) => {
      if (index === 0) {
        const span = measurementSpans.get(rowIndex);
        if (!span) return '';
        return `<td class="first-col archive-sticky-col measurement-span" data-col="${index}" rowspan="${span}">${esc(value)}</td>`;
      }
      if (index === 1) {
        const span = sectionSpans.get(rowIndex);
        if (!span) return '';
        const isLast = lastSectionStarts.has(rowIndex);
        return `<td class="section-merged archive-sticky-col${isLast ? ' section-last' : ''}" data-col="${index}" rowspan="${span}">${esc(value)}</td>`;
      }
      if (index >= 2 && index <= 8) {
        const span = sectionSpans.get(rowIndex);
        if (!span) return '';
        const isLast = lastSectionStarts.has(rowIndex);
        const cls = summaryClass(index, value);
        return `<td class="summary-merged archive-sticky-col${isLast ? ' section-last' : ''} ${cls}" data-col="${index}" rowspan="${span}">${esc(value)}</td>`;
      }
      if (index >= 10) {
      const cls = index <= 17 ? measurementClass(index - 10, value) : '';
      return `
      <td class="measure-cell archive-raw ${cls}" data-col="${index}"><input
              value="${esc(fmt(value))}"
              data-row="${rowIndex}"
              data-col="${index}"
              data-original="${esc(value)}"
              ${CAN_EDIT ? '' : 'readonly'}
              onmousedown="return handleArchiveCellMouseDown(event, ${rowIndex}, ${index})"
              onmouseenter="handleArchiveCellMouseEnter(event, ${rowIndex}, ${index})"
              onfocus="handleArchiveCellFocus(${rowIndex}, ${index})"
              onchange="handleArchiveCellChange(${rowIndex}, ${index}, this.value, this)"
              onkeydown="handleArchiveKeydown(event, ${rowIndex}, ${index})"
              oncopy="handleArchiveCellCopy(event)"
              onpaste="handleArchiveCellPaste(event, ${rowIndex}, ${index})"
            >
          </td>`;
      }
      const cls = index === 9 ? 'axis-col archive-sticky-col' : 'summary archive-sticky-col';
      return `<td class="${cls}" data-col="${index}">${esc(value)}</td>`;
    }).filter(Boolean).join('');
    return `<tr class="${rowClasses.join(' ')}" data-row="${rowIndex}" data-year="${esc(row.year)}" data-measurement-date="${esc(row.measurement_date)}" data-locomotive="${esc(row.locomotive)}" data-repair-type="${esc(row.repair_type)}" data-source-r="${esc(row.source_r)}" onmousedown="setArchiveSelectedMeasurement(${rowIndex})">${cells}</tr>`;
  }).join('');
  renderArchiveSelectionHighlight();
  renderArchiveMeasurementSelection();
}
function renderTable(){
  const tbody = document.getElementById('inputBody');
  const loco = getCurrentLoco();
  const axisCount = getAxisCount(loco);
  const sectionCount = (state && String(loco) === String(state.locomotive || ''))
    ? Math.max(1, Number(state.section_count) || defaultSectionCount(axisCount))
    : Math.max(1, currentSectionCount(loco) || defaultSectionCount(axisCount));
  const visibleRows = Math.max(1, Math.min(axisCount, INPUT_ROWS));
  const sections = sectionSpec(axisCount, sectionCount);
  const sectionMap = new Map(sections.map(item => [item.start, item]));
  const rows = state?.measurements || [];
  let html = '';
  for (let r = 0; r < visibleRows; r += 1) {
    const section = sectionMap.get(r);
    html += `<tr data-row="${r}">`;
    if (section) {
      html += `<td class="fixed section-col" rowspan="${section.span}">${esc(section.value)}</td>`;
    }
    html += `<td class="fixed number-col">${r + 1}</td>`;
    for (let c = 0; c < 10; c += 1) {
      const value = rows[r]?.[c] ?? '';
      const cls = measurementClass(c, value);
      html += `
        <td class="measure-cell ${cls}" data-col="${c}"><input
            value="${esc(fmt(value))}"
            ${CAN_EDIT ? '' : 'readonly'}
            data-row="${r}"
            data-col="${c}"
            onmousedown="return handleCellMouseDown(event, ${r}, ${c})"
            onmouseenter="handleCellMouseEnter(event, ${r}, ${c})"
            onfocus="handleCellFocus(${r}, ${c})"
            oninput="handleCellInput(${r}, ${c}, this.value, this)"
            onkeydown="handleKeydown(event, ${r}, ${c})"
            oncopy="handleCellCopy(event)"
            onpaste="handleCellPaste(event, ${r}, ${c})"
          >
        </td>`;
    }
    html += '</tr>';
  }
  tbody.innerHTML = html;
  recalcDiameters();
  renderSelectionHighlight();
}
async function loadArchive(){
  const status = document.getElementById('archiveStatus');
  const loco = document.getElementById('archiveLocomotive')?.value || '';
  const search = document.getElementById('archiveSearch')?.value || '';
  if (status) status.textContent = 'Загрузка архива...';
  clearArchiveSelection();
  updateArchiveSortButton();
  const res = await fetch(`${API}/api/archive?locomotive=${encodeURIComponent(loco)}&search=${encodeURIComponent(search)}&sort=${archiveSortDesc ? 'desc' : 'asc'}`, { cache: 'no-store' });
  if (!res.ok) {
    archiveRows = [];
    renderArchiveTable();
    if (status) status.textContent = 'Не удалось загрузить архив';
    return;
  }
  const payload = await res.json();
  if (payload.counts && typeof payload.counts === 'object') {
    archiveLocomotiveCounts = payload.counts;
    renderArchiveLocomotives();
  }
  archiveRows = (payload.rows || []).map((row) => ({
    ...row,
    repair_type: normalizeRepairType(row.repair_type),
  }));
  if (archiveSelectedMeasurementKey && !archiveRows.some(row => archiveMeasurementKey(row) === archiveSelectedMeasurementKey)) {
    archiveSelectedMeasurementKey = null;
  }
  renderArchiveTable();
  if (status) status.textContent = archiveRows.length ? `Записей: ${archiveRows.length}` : 'Архив пуст';
}
function toggleArchiveSort(){
  archiveSortDesc = !archiveSortDesc;
  loadArchive();
}
async function deleteSelectedArchiveMeasurement(){
  if (!CAN_EDIT) return;
  const focusMeta = archiveSelectionFocus ? archiveRowMeta(archiveSelectionFocus.row) : null;
  const selectedMeta = focusMeta || archiveRows.find(row => archiveMeasurementKey(row) === archiveSelectedMeasurementKey);
  if (!selectedMeta) {
    alert('Выберите строку архива для удаления.');
    return;
  }
  const labelParts = [selectedMeta.locomotive, selectedMeta.measurement_date, normalizeRepairType(selectedMeta.repair_type)].filter(Boolean);
  const ok = confirm(`Удалить замер из архива?\n\n${labelParts.join(' / ')}`);
  if (!ok) return;
  const status = document.getElementById('archiveStatus');
  if (status) status.textContent = 'Удаление из архива...';
  const res = await fetch(`${API}/api/archive`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      action: 'delete',
      year: selectedMeta.year,
      measurement_date: selectedMeta.measurement_date,
      locomotive: selectedMeta.locomotive,
      repair_type: normalizeRepairType(selectedMeta.repair_type),
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    if (status) status.textContent = err.error || err.message || 'Не удалось удалить запись архива';
    return;
  }
  archiveSelectedMeasurementKey = null;
  clearArchiveSelection();
  await loadArchive();
  if (status) status.textContent = 'Запись архива удалена';
}
function refreshRowClasses(rowIndex){
  const row = document.querySelector(`tr[data-row="${rowIndex}"]`);
  if (!row) return;
  for (let c = 0; c < 10; c += 1) {
    const td = row.querySelector(`td[data-col="${c}"]`);
    const input = td ? td.querySelector('input') : null;
    if (!td || !input) continue;
    td.className = measurementClass(c, input.value);
  }
}
function recalcDiameters(){
  const loco = getCurrentLoco();
  const axisCount = getAxisCount(loco);
  const kpMap = state?.kp || {};
  const rows = state?.measurements || [];
  for (let r = 0; r < axisCount; r += 1) {
    const kpRow = r;
    const leftKp = n(kpMap[kpRow]?.[2]);
    const rightKp = n(kpMap[kpRow]?.[3]);
    const leftBand = n(rows[r]?.[6]);
    const rightBand = n(rows[r]?.[7]);
    const leftValue = (leftKp !== null && leftBand !== null) ? String(Math.round(leftKp + leftBand * 2)) : '';
    const rightValue = (rightKp !== null && rightBand !== null) ? String(Math.round(rightKp + rightBand * 2)) : '';
    rows[r][8] = leftValue;
    rows[r][9] = rightValue;
    const leftInput = document.querySelector(`input[data-row="${r}"][data-col="8"]`);
    const rightInput = document.querySelector(`input[data-row="${r}"][data-col="9"]`);
    if (leftInput) leftInput.value = leftValue;
    if (rightInput) rightInput.value = rightValue;
    refreshRowClasses(r);
  }
}
function handleCellInput(row, col, value, inputEl){
  if (!CAN_EDIT) return;
  const next = value.replace('.', ',');
  if (value !== next && inputEl) {
    let start = inputEl.selectionStart;
    inputEl.value = next;
    inputEl.selectionStart = inputEl.selectionEnd = start;
  }
  state.measurements[row][col] = next;
  setDirty(true);
  refreshRowClasses(row);
  if (col === 6 || col === 7) {
    recalcDiameters();
  }
}
function handleCellMouseDown(event, row, col){
  if (!CAN_EDIT) return true;
  if (event.button !== 0) return true;
  if (event.shiftKey && selectionAnchor) {
    selectCell(selectionAnchor.row, selectionAnchor.col, true);
    selectCell(row, col, true);
  } else {
    selectCell(row, col, false);
  }
  selectionDragging = true;
  const target = event.currentTarget;
  if (target) target.focus();
  event.preventDefault();
  return false;
}
function handleCellMouseEnter(event, row, col){
  if (!CAN_EDIT || !selectionDragging || !(event.buttons & 1)) return;
  selectCell(row, col, true);
}
function handleCellFocus(row, col){
  if (!selectionAnchor || !selectionFocus || selectionAnchor.row !== row || selectionAnchor.col !== col || selectionFocus.row !== row || selectionFocus.col !== col) {
    selectCell(row, col, false);
  }
}
function moveFocus(row, col){
  focusCell(row, col, false);
}
function handleKeydown(event, row, col){
  const key = event.key;
  const ctrlOrMeta = event.ctrlKey || event.metaKey;
  if (ctrlOrMeta && key.toLowerCase() === 'c') {
    return;
  }
  if (ctrlOrMeta && key.toLowerCase() === 'v') {
    return;
  }
  if (key === 'Delete' || key === 'Backspace') {
    event.preventDefault();
    clearSelectedCells();
    return;
  }
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
  event.preventDefault();
  if (event.shiftKey) {
    if (!selectionAnchor) selectionAnchor = { row, col };
    let nextRow = row;
    let nextCol = col;
    if (key === 'ArrowLeft' && col > 0) nextCol = col - 1;
    if (key === 'ArrowRight' && col < 9) nextCol = col + 1;
    if (key === 'ArrowUp' && row > 0) nextRow = row - 1;
    if (key === 'ArrowDown' && row < (getVisibleAxisCount() - 1)) nextRow = row + 1;
    focusCell(nextRow, nextCol, true);
    return;
  }
  if (key === 'ArrowLeft' && col > 0) moveFocus(row, col - 1);
  if (key === 'ArrowRight' && col < 9) moveFocus(row, col + 1);
  if (key === 'ArrowUp' && row > 0) moveFocus(row - 1, col);
  if (key === 'ArrowDown' && row < (getVisibleAxisCount() - 1)) moveFocus(row + 1, col);
}
async function fetchStatePayload(locomotive){
  const loco = String(locomotive ?? '').trim();
  const res = await fetch(`${API}/api/state?locomotive=${encodeURIComponent(loco)}`, { cache: 'no-store' });
  if (!res.ok) {
    return null;
  }
  return res.json();
}
async function loadState(nextLocomotive, preloadedState = null, manualConfig = null){
  const loco = (nextLocomotive ?? getCurrentLoco()).trim();
  setStatus('Загрузка...');
  let loaded = preloadedState;
  if (!loaded) {
    loaded = await fetchStatePayload(loco);
  }
  if (!loaded) {
    setStatus('Не удалось загрузить данные');
    return;
  }
  if (manualConfig && !loaded.has_manual_meta) {
    loaded.wheel_pair_count = manualConfig.wheel_pair_count;
    loaded.section_count = manualConfig.section_count;
    const res = await fetch(`${API}/api/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        locomotive: loaded.locomotive,
        measurement_date: loaded.measurement_date,
        measurements: loaded.measurements,
        wheel_pair_count: loaded.wheel_pair_count,
        section_count: loaded.section_count,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setStatus(err.error || 'Не удалось сохранить параметры локомотива');
      return;
    }
    loaded = await res.json();
  }
  state = loaded;
  state.locomotives = state.locomotives && state.locomotives.length ? state.locomotives : (LOCOMOTIVE_CHOICES || []);
  savedState = cloneState(state);
  canceledState = null;
  currentRepairType = normalizeRepairType(state.repair_type || currentRepairType || '');
  savedRepairType = currentRepairType;
  canceledRepairType = '';
  document.getElementById('locomotive').value = state.locomotive || '';
  document.getElementById('measurementDate').value = state.measurement_date || '';
  renderLocoOptions();
  renderArchiveLocomotives();
  renderKpLocomotiveOptions();
  renderWearLocomotiveOptions();
  renderWearAnalysisTable();
  renderRepairOptions();
  renderMeta();
  renderTable();
  updateArchiveSortButton();
  await loadArchive().catch(error => {
    console.error(error);
  });
  setDirty(false);
  setStatus('Готово');
}
async function maybeSwitchLocomotive(nextValue){
  if (locomotiveSwitchPromise) {
    await locomotiveSwitchPromise.catch(() => undefined);
  }
  locomotiveSwitchPromise = switchLocomotive(String(nextValue ?? '').trim()).finally(() => {
    locomotiveSwitchPromise = null;
  });
  return locomotiveSwitchPromise;
}
async function switchLocomotive(next){
  if (initialLoadPromise) {
    await initialLoadPromise.catch(() => undefined);
  }
  const current = state?.locomotive || '';
  if (!next) {
    const input = document.getElementById('locomotive');
    if (input) input.value = current;
    return;
  }
  if (next === current) {
    renderMeta();
    return;
  }
  if (dirty && current) {
    checkUnsavedBeforeLeave(async () => {
      const known = isKnownLocomotive(next);
      if (!known) {
        document.getElementById('locomotive').value = current;
        return;
      }
      await loadState(next);
    }, 'Есть несохранённые изменения. Сохранить перед сменой локомотива?', () => {
      document.getElementById('locomotive').value = current;
    });
    return;
  }
  const known = isKnownLocomotive(next);
  if (!known) {
    document.getElementById('locomotive').value = current;
    return;
  }
  await loadState(next);
}
function onLocomotiveCommit(){
  return maybeSwitchLocomotive(document.getElementById('locomotive').value);
}
function onDateChange(){
  setDirty(true);
}
function onRepairChange(){
  currentRepairType = document.getElementById('repairType').value || '';
}
async function saveDraft(forceSave = false){
  if (!CAN_EDIT) return;
  if (!state) return;
  state.locomotive = getCurrentLoco();
  state.measurement_date = document.getElementById('measurementDate').value || state.measurement_date || new Date().toISOString().slice(0, 10);
  currentRepairType = document.getElementById('repairType').value || '';
  setStatus('Сохранение...');
  const res = await fetch(`${API}/api/state`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      locomotive: state.locomotive,
      measurement_date: state.measurement_date,
      measurements: state.measurements,
      wheel_pair_count: state.wheel_pair_count,
      section_count: state.section_count,
      _expected_version: state._state_version,
      _force_save: !!forceSave,
    }),
  });
  if (res.status === 409) {
    const conflictData = await res.json().catch(() => ({}));
    const who = conflictData.updated_by || 'другой пользователь';
    const when = conflictData.updated_at ? ` (${conflictData.updated_at})` : '';
    setStatus('Конфликт версий');
    const overwrite = confirm(
      `Внимание! Бланк замера этого локомотива был изменён пользователем ${who}${when} пока вы его редактировали.\n\n` +
      `Нажмите «ОК», чтобы перезаписать его изменения своими, или «Отмена», чтобы обновить страницу.`
    );
    if (overwrite) {
      return await saveDraft(true);
    }
    return;
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    setStatus(err.error || 'Ошибка сохранения');
    return;
  }
  state = await res.json();
  savedState = cloneState(state);
  canceledState = null;
  savedRepairType = currentRepairType;
  canceledRepairType = '';
  document.getElementById('locomotive').value = state.locomotive || '';
  document.getElementById('measurementDate').value = state.measurement_date || '';
  renderRepairOptions();
  renderMeta();
  renderTable();
  await loadArchive();
  setDirty(false);
  setStatus('Сохранено');
}

function blankMeasurements(){
  return Array.from({ length: 12 }, () => Array.from({ length: 10 }, () => ''));
}

async function saveToArchive(){
  if (!CAN_EDIT) return;
  if (!state) return;
  const payload = {
    locomotive: getCurrentLoco(),
    measurement_date: document.getElementById('measurementDate').value || state.measurement_date || new Date().toISOString().slice(0, 10),
    repair_type: normalizeRepairType(document.getElementById('repairType').value || ''),
    measurements: state.measurements,
    wheel_pair_count: state.wheel_pair_count,
    section_count: state.section_count,
    overwrite: false,
  };
  state.locomotive = payload.locomotive;
  state.measurement_date = payload.measurement_date;
  currentRepairType = normalizeRepairType(payload.repair_type);
  setStatus('Сохранение в архив...');
  const sendRequest = async (overwrite) => {
    const res = await fetch(`${API}/api/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ ...payload, overwrite }),
    });
    return res;
  };

  let res = await sendRequest(false);
  if (res.status === 409) {
    const err = await res.json().catch(() => ({}));
    const ok = confirm((err.message || 'Запись уже есть в архиве.') + '\\n\\nПерезаписать существующую запись?');
    if (!ok) {
      setStatus('Сохранение в архив отменено');
      return;
    }
    res = await sendRequest(true);
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    setStatus(err.error || err.message || 'Ошибка архивации');
    return;
  }

  state = await res.json();
  state.measurements = blankMeasurements();
  savedState = cloneState(state);
  canceledState = null;
  savedRepairType = currentRepairType;
  canceledRepairType = '';
  renderRepairOptions();
  renderMeta();
  renderTable();
  await loadArchive();
  setDirty(false);
  setStatus('Данные сохранены в архив');
  const topSaveBtn = document.getElementById('saveBtn');
  if (topSaveBtn) {
    topSaveBtn.textContent = 'Сохранено!';
    setTimeout(() => {
      if (topSaveBtn) topSaveBtn.textContent = 'Сохранить';
    }, 2000);
  }
}

function cancelChanges(){
  if (!CAN_EDIT || !savedState) return;
  canceledState = cloneState(state);
  canceledRepairType = currentRepairType;
  state = cloneState(savedState);
  currentRepairType = savedRepairType || '';
  document.getElementById('locomotive').value = state.locomotive || '';
  document.getElementById('measurementDate').value = state.measurement_date || '';
  renderLocoOptions();
  renderKpLocomotiveOptions();
  renderRepairOptions();
  renderMeta();
  renderTable();
  setDirty(false);
  setStatus('Отменено');
}

function restoreChanges(){
  if (!CAN_EDIT || !canceledState) return;
  state = cloneState(canceledState);
  currentRepairType = canceledRepairType || '';
  document.getElementById('locomotive').value = state.locomotive || '';
  document.getElementById('measurementDate').value = state.measurement_date || '';
  renderLocoOptions();
  renderKpLocomotiveOptions();
  renderRepairOptions();
  renderMeta();
  renderTable();
  setDirty(true);
  setStatus('Восстановлено');
  canceledState = null;
  canceledRepairType = '';
}

let pendingLeaveAction = null;
let pendingCancelCallback = null;

function checkUnsavedBeforeLeave(action, message, cancelCallback) {
  if (!dirty || !CAN_EDIT) {
    action();
    return;
  }
  pendingLeaveAction = action;
  pendingCancelCallback = cancelCallback || null;
  const modal = document.getElementById('unsavedChangesModal');
  const msgEl = document.getElementById('unsavedChangesMessage');
  if (msgEl && message) msgEl.textContent = message;
  if (modal) modal.style.display = 'flex';
}

function handleHomeClick(event) {
  if (event) event.preventDefault();
  const targetUrl = event && event.currentTarget ? event.currentTarget.getAttribute('href') : '/';
  checkUnsavedBeforeLeave(() => {
    setDirty(false);
    location.href = targetUrl;
  }, 'Есть несохранённые изменения. Сохранить их перед переходом на главную страницу?');
  return false;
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
        await saveDraft();
      } catch (e) {
        console.error(e);
        saveBtn.disabled = false;
        saveBtn.textContent = 'Сохранить';
        return;
      }
      saveBtn.disabled = false;
      saveBtn.textContent = 'Сохранить';
      setDirty(false);
      if (modal) modal.style.display = 'none';
      const act = pendingLeaveAction;
      pendingLeaveAction = null;
      pendingCancelCallback = null;
      if (act) act();
    };
  }

  if (discardBtn) {
    discardBtn.onclick = () => {
      setDirty(false);
      if (modal) modal.style.display = 'none';
      const act = pendingLeaveAction;
      pendingLeaveAction = null;
      pendingCancelCallback = null;
      if (act) act();
    };
  }

  if (cancelBtn) {
    cancelBtn.onclick = () => {
      const cancelCb = pendingCancelCallback;
      pendingLeaveAction = null;
      pendingCancelCallback = null;
      if (modal) modal.style.display = 'none';
      if (cancelCb) cancelCb();
    };
  }
}

window.addEventListener('beforeunload', (e) => {
  if (dirty && CAN_EDIT) {
    e.preventDefault();
    e.returnValue = '';
  }
});

initUnsavedChangesModal();

document.getElementById('locomotive')?.addEventListener('change', onLocomotiveCommit);
document.addEventListener('mouseup', () => {
  selectionDragging = false;
  archiveSelectionDragging = false;
});
document.getElementById('normsModal')?.addEventListener('mousedown', event => {
  if (event.target.id === 'normsModal') closeNormsDialog();
});
document.getElementById('archiveExportModal')?.addEventListener('mousedown', event => {
  if (event.target.id === 'archiveExportModal') closeArchiveExportDialog();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.getElementById('normsModal')?.classList.contains('open')) {
    closeNormsDialog();
  }
  if (event.key === 'Escape' && document.getElementById('archiveExportModal')?.classList.contains('open')) {
    closeArchiveExportDialog();
  }
  if (event.key === 'Escape' && document.getElementById('kpNewVersionModal')?.classList.contains('open')) {
    closeKpNewVersionModal();
  }
});
document.getElementById('kpNewVersionModal')?.addEventListener('mousedown', event => {
  if (event.target.id === 'kpNewVersionModal') closeKpNewVersionModal();
});
document.getElementById('measurementDate')?.addEventListener('change', onDateChange);
document.getElementById('repairType')?.addEventListener('change', onRepairChange);
document.getElementById('kpLocomotive')?.addEventListener('change', e => loadKpData(e.target.value));
document.getElementById('kpSearch')?.addEventListener('input', applyKpSearchFilter);
document.getElementById('wearLocomotive')?.addEventListener('change', e => loadWearAnalysis(e.target.value));
document.getElementById('wearDateFrom')?.addEventListener('change', () => loadWearAnalysis());
document.getElementById('wearDateTo')?.addEventListener('change', () => loadWearAnalysis());
document.getElementById('wearChartMode')?.addEventListener('change', () => {
  wearChartMode = wearChartModeValue();
  writeWearPageState();
  refreshWearChart();
});
document.getElementById('wearChartPair')?.addEventListener('change', e => {
  wearChartPairChoice = String(e.target?.value || '').trim();
  writeWearPageState();
  renderWearChart();
});
document.getElementById('wearChartMetric')?.addEventListener('change', e => {
  wearChartMetricChoice = String(e.target?.value || '').trim();
  writeWearPageState();
  refreshWearChart();
});
document.getElementById('archiveLocomotive')?.addEventListener('change', loadArchive);
document.getElementById('archiveSearch')?.addEventListener('input', loadArchive);
document.getElementById('archiveExcelFile')?.addEventListener('change', event => {
  const file = event.target.files?.[0];
  if (file) importArchiveExcelFile(file);
});
const saveBtn = document.getElementById('saveBtn');
if (saveBtn) saveBtn.style.display = CAN_EDIT ? '' : 'none';
if (window.WEAR_DEFAULT_MODE) {
  wearChartMode = String(window.WEAR_DEFAULT_MODE).trim() === 'all' ? 'all' : 'pair';
}
if (window.WEAR_DEFAULT_LOCOMOTIVE) {
  wearSelectedLoco = String(window.WEAR_DEFAULT_LOCOMOTIVE).trim();
}
{
  const savedWearState = readWearPageState();
  if (savedWearState) {
    if (!wearSelectedLoco && savedWearState.locomotive) wearSelectedLoco = String(savedWearState.locomotive).trim();
    if (!wearDateFrom && savedWearState.dateFrom) wearDateFrom = String(savedWearState.dateFrom).trim();
    if (!wearDateTo && savedWearState.dateTo) wearDateTo = String(savedWearState.dateTo).trim();
    // Подставляем восстановленные даты в поля DOM до первой загрузки анализа
    const dfEl = document.getElementById('wearDateFrom');
    const dtEl = document.getElementById('wearDateTo');
    if (dfEl && !dfEl.value && wearDateFrom) dfEl.value = wearDateFrom;
    if (dtEl && !dtEl.value && wearDateTo) dtEl.value = wearDateTo;
    if (savedWearState.mode) wearChartMode = String(savedWearState.mode).trim() === 'all' ? 'all' : wearChartMode;
    if (savedWearState.pair) wearChartPairChoice = String(savedWearState.pair).trim();
    if (savedWearState.metric) wearChartMetricChoice = String(savedWearState.metric).trim();
    if (savedWearState.view) wearPageView = String(savedWearState.view).trim() === 'table' ? 'table' : 'charts';
  }
}
function loadKpVersion(value){
  const versionId = String(value || '').trim();
  loadKpData(kpSelectedLoco, versionId || null);
}
// Включает режим редактирования текущих КП данных с сохранением снимка для отмены
function enterKpEditMode(bannerText = ''){
  if (!CAN_EDIT || kpAllMode || kpLoading || kpSelectedVersion) return;
  kpSnapshotBeforeEdit = kpRows.map(row => ({ ...row, values: [...(row.values || [])] }));
  kpEditMode = true;
  kpDirty = false;
  kpEditBannerText = bannerText || 'Режим редактирования текущих данных — внесите изменения и нажмите «Сохранить»';
  renderKpTable();
  const firstDiameter = kpCellElement(0, 2);
  if (firstDiameter) firstDiameter.focus();
}

// Сохраняет внесённые правки КП данных и возвращает таблицу в защищённый режим просмотра
async function saveKpEditMode(){
  if (!CAN_EDIT || !kpEditMode || kpLoading) return;
  const ok = await saveKpDataChanges();
  if (ok) {
    kpEditMode = false;
    kpDirty = false;
    kpEditBannerText = '';
    kpSnapshotBeforeEdit = null;
    renderKpTable();
    renderKpStatus('КП данные сохранены');
  }
}

// Отменяет несохранённые правки и возвращает таблицу в режим просмотра
function cancelKpEditMode(){
  if (!kpEditMode) return;
  if (kpSnapshotBeforeEdit) {
    kpRows = kpSnapshotBeforeEdit.map(row => ({ ...row, values: [...(row.values || [])] }));
  }
  kpEditMode = false;
  kpDirty = false;
  kpEditBannerText = '';
  kpSnapshotBeforeEdit = null;
  renderKpTable();
  renderKpStatus('Изменения отменены');
}

// Открывает модальное окно создания новой версии КП данных
function openKpNewVersionModal(){
  if (!CAN_EDIT || kpAllMode || kpLoading || kpSelectedVersion) return;
  const modal = document.getElementById('kpNewVersionModal');
  const dateInput = document.getElementById('kpNewVersionDate');
  const status = document.getElementById('kpNewVersionStatus');
  if (dateInput && !dateInput.value) {
    // По умолчанию предлагаем вчерашнюю дату (день, до которого действовали старые данные)
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    dateInput.value = `${yyyy}-${mm}-${dd}`;
  }
  const keepRadio = document.querySelector('input[name="kpNewVersionMode"][value="keep"]');
  if (keepRadio) keepRadio.checked = true;
  if (status) status.textContent = '';
  if (modal) modal.classList.add('open');
  dateInput?.focus();
}

// Закрывает модальное окно создания новой версии КП данных
function closeKpNewVersionModal(){
  const modal = document.getElementById('kpNewVersionModal');
  if (modal) modal.classList.remove('open');
}

// Сохраняет старые КП данные в историю и открывает редактирование новых
async function confirmCreateKpVersion(){
  if (!CAN_EDIT || kpAllMode || kpLoading || kpSelectedVersion) return;
  const dateInput = document.getElementById('kpNewVersionDate');
  const status = document.getElementById('kpNewVersionStatus');
  const confirmBtn = document.getElementById('kpNewVersionConfirmBtn');
  const validTo = String(dateInput?.value || '').trim();
  if (!validTo) {
    if (status) status.textContent = 'Укажите дату, до которой действовали старые данные';
    dateInput?.focus();
    return;
  }
  const modeVal = document.querySelector('input[name="kpNewVersionMode"]:checked')?.value || 'keep';
  const keepDiameters = modeVal === 'keep';

  kpLoading = true;
  if (confirmBtn) confirmBtn.disabled = true;
  if (status) status.textContent = 'Сохранение старых данных в историю...';
  try {
    const res = await fetch(`${API}/api/kp-data`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        action: 'new_version',
        locomotive: kpSelectedLoco,
        valid_to: validTo,
        keep_diameters: keepDiameters,
      }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || payload.error) {
      if (status) status.textContent = payload.error || 'Не удалось создать новую версию';
      return;
    }
    closeKpNewVersionModal();
    applyKpPayload(payload, kpSelectedLoco);
    // Сразу переводим таблицу в режим редактирования новых данных
    enterKpEditMode(`Старые данные сохранены в историю до ${formatWearDate(validTo)}. Введите новые диаметры и нажмите «Сохранить».`);
  } finally {
    kpLoading = false;
    if (confirmBtn) confirmBtn.disabled = false;
  }
}
async function saveKpVersionDate(){
  if (!CAN_EDIT || !kpSelectedVersion || kpLoading) return;
  const validTo = String(document.getElementById('kpValidTo')?.value || '').trim();
  if (!validTo) {
    renderKpStatus('Укажите дату окончания действия версии');
    return;
  }
  kpLoading = true;
  renderKpStatus('Сохранение даты...');
  try {
    const res = await fetch(`${API}/api/kp-data`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        action: 'update_version',
        locomotive: kpSelectedLoco,
        version_id: kpSelectedVersion.id,
        valid_to: validTo,
      }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || payload.error) {
      renderKpStatus(payload.error || 'Не удалось сохранить дату');
      return;
    }
    applyKpPayload(payload, kpSelectedLoco);
    renderKpStatus('Дата действия сохранена');
  } finally {
    kpLoading = false;
  }
}
applyWearPageView();
if (document.getElementById('kpLocomotive') || document.getElementById('wearLocomotive') || document.getElementById('archiveLocomotive')) {
  updateHistoryButtons();
}
if (document.getElementById('wearLocomotive')) {
  renderWearLocomotiveOptions();
}
if (document.getElementById('inputTable')) {
  // Проверяем наличие параметров запроса locomotive и tab для прямого перехода
  const urlParams = new URLSearchParams(window.location.search);
  const paramLoco = urlParams.get('locomotive');
  const paramTab = urlParams.get('tab');
  initialLoadPromise = loadState(paramLoco || undefined).catch(error => {
    console.error(error);
    setStatus(error?.message || 'Не удалось загрузить данные');
    return null;
  });
  if (paramTab && typeof switchTab === 'function') {
    switchTab(paramTab);
  } else if (!CAN_EDIT && document.getElementById('tabKp')) {
    switchTab('kp');
  }
}
if (document.getElementById('wearChartCanvas') || document.getElementById('wearChartsGrid')) {
  loadWearAnalysis().catch(() => undefined);
}

document.addEventListener('mousedown', (event) => {
  const target = event.target;
  // Do not clear if clicking on a table cell (th or td)
  if (target.closest('td') || target.closest('th')) return;
  // Do not clear if clicking on scrollbars (the scrollable containers)
  if (target.classList.contains('archive-body-shell') || target.classList.contains('table-container') || target.classList.contains('kp-body-shell')) return;
  // Do not clear if clicking on interactive elements
  if (target.closest('button') && !target.classList.contains('tab-btn')) return; 
  if (target.closest('input') || target.closest('select')) return;
  
  if (typeof clearArchiveSelection === 'function') clearArchiveSelection();
  if (typeof clearKpSelection === 'function') clearKpSelection();
  if (typeof clearSelection === 'function') clearSelection();
});

// Кэшированные данные для графика замеров
let lastScheduleGrafikState = null;
let lastScheduleArchiveRows = null;

// Загрузка графика замеров с сервера
async function loadSchedule() {
  const statusEl = document.getElementById('scheduleStatus');
  const tbody = document.getElementById('scheduleBody');
  if (statusEl) statusEl.textContent = 'Загрузка...';
  if (tbody) tbody.innerHTML = '';
  try {
    const [resGrafik, resArchive] = await Promise.all([
      fetch('/grafik-ppr/api/state'),
      fetch(`${API}/api/archive?sort=desc`)
    ]);
    if (!resGrafik.ok) throw new Error('Ошибка загрузки графика ППР');
    if (!resArchive.ok) throw new Error('Ошибка загрузки архива замеров');
    lastScheduleGrafikState = await resGrafik.json();
    const archiveJson = await resArchive.json();
    lastScheduleArchiveRows = archiveJson.rows || [];
    renderSchedule(lastScheduleGrafikState, lastScheduleArchiveRows);
    if (statusEl) statusEl.textContent = '';
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message;
    console.error(err);
  }
}

// Применение фильтра по типу локомотива на вкладке графика замеров
function applyScheduleFilter() {
  if (lastScheduleGrafikState && lastScheduleArchiveRows) {
    renderSchedule(lastScheduleGrafikState, lastScheduleArchiveRows);
  } else {
    loadSchedule();
  }
}

function renderSchedule(grafikState, archiveRows) {
  const KP_RECHECK_DAYS = 30;
  const tbody = document.getElementById('scheduleBody');
  if (!tbody) return;

  function normalizeSeries(s) {
    return String(s || '').replace(/[^a-zA-Z0-9а-яА-Я]/g, '').trim().toUpperCase();
  }

  function unitKeyFromCells(s, n) {
    let series = normalizeSeries(s);
    if (!series) series = 'ТЭМ2УМ';
    const num = String(n || '').trim();
    if (!num) return '';
    return series + ' №' + num;
  }

  function repairDateTime(date) {
    return date.getTime();
  }

  function addRepairDays(date, days) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    d.setDate(d.getDate() + days);
    return d;
  }
  
  function findSeriesForLoco(number) {
    const numStr = String(number || '').trim();
    const choices = LOCOMOTIVE_CHOICES || state?.locomotives || [];
    const found = choices.find(x => String(x.number || '').trim() === numStr);
    return found ? found.series : 'ТЭМ-2УМ';
  }

  function latestKpMeasurementByUnit(rows) {
    const map = new Map();
    for (const m of rows) {
      if (!m.measurement_date) continue;
      const rawLoco = String(m.locomotive || '').trim();
      if (!rawLoco) continue;
      
      let series = 'ТЭМ-2УМ';
      let num = rawLoco;
      
      if (rawLoco.includes('№')) {
        const parts = rawLoco.split('№');
        series = parts[0].trim();
        num = parts[1].trim();
      } else {
        series = findSeriesForLoco(rawLoco);
      }
      
      const unitKey = unitKeyFromCells(series, num);
      if (!unitKey) continue;
      const t = new Date(m.measurement_date + 'T00:00:00').getTime();
      if (isNaN(t)) continue;
      if (!map.has(unitKey) || t > map.get(unitKey).time) {
        map.set(unitKey, { dateStr: m.measurement_date, time: t });
      }
    }
    return map;
  }

  const latestByUnit = latestKpMeasurementByUnit(archiveRows);
  const units = new Map();
  const unitMonthStatus = new Map();
  const nowDate = new Date();
  const grafikYear = Number(grafikState.year) || nowDate.getFullYear();
  const targetMonthNum = (grafikYear === nowDate.getFullYear())
    ? (nowDate.getMonth() + 1)
    : (grafikYear > nowDate.getFullYear() ? 1 : 12);

  (grafikState.months || []).forEach((month) => {
    const monthNumber = Number(month.month);
    (month.plan || []).forEach((row) => {
      if (!row || !row.cells) return;
      const unitKey = unitKeyFromCells(row.cells[1], row.cells[2]);
      if (!unitKey) return;
      if (!unitMonthStatus.has(unitKey)) {
        unitMonthStatus.set(unitKey, { activeMonths: new Set(), excludedMonths: new Set() });
      }
      const st = unitMonthStatus.get(unitKey);
      if (row.excluded) {
        st.excludedMonths.add(monthNumber);
        // Ремонты из месяца, где локомотив исключён в ППР, не учитываем
        return;
      }
      st.activeMonths.add(monthNumber);
      if (!units.has(unitKey)) {
        units.set(unitKey, { series: row.cells[1] || 'ТЭМ-2УМ', number: row.cells[2], repairs: [] });
      }
      for (let col = 4; col <= 34; col++) {
        const cell = row.cells[col];
        if (cell && typeof cell === 'string') {
          const repairType = cell.trim().toUpperCase();
          if (['ТО2', 'ТО3', 'ТР1', 'ТР', 'ТР2', 'ТР3', 'СР', 'КР', 'TO2', 'TO3'].includes(repairType)) {
            const day = col - 3;
            const candidateDate = new Date(Number(grafikState.year), monthNumber - 1, day);
            const candidateTime = repairDateTime(candidateDate);
            units.get(unitKey).repairs.push({ date: candidateDate, time: candidateTime, type: repairType });
          }
        }
      }
    });
  });

  // Скрываем локомотив только если он исключён именно в текущем месяце или во всём году (а не в прошлых месяцах)
  unitMonthStatus.forEach((st, unitKey) => {
    const excludedNow = st.excludedMonths.has(targetMonthNum) && !st.activeMonths.has(targetMonthNum);
    const excludedAllYear = st.activeMonths.size === 0 && st.excludedMonths.size > 0;
    if (excludedNow || excludedAllYear) {
      units.delete(unitKey);
    }
  });

  const todayTime = new Date().setHours(0,0,0,0);
  const bestByUnit = new Map();
  units.forEach((unitData, unitKey) => {
    const lastMeas = latestByUnit.get(unitKey);
    
    let lastDateStr = lastMeas ? lastMeas.dateStr : 'Нет данных';
    let limitDate = lastMeas ? new Date(lastMeas.time) : null;
    let limitTime = Infinity;
    if (limitDate) {
      limitDate.setDate(limitDate.getDate() + KP_RECHECK_DAYS);
      limitTime = limitDate.getTime();
    }
    
    let bestRepair = null;
    let bestRepairTime = 0;
    
    for (const r of unitData.repairs) {
      if (lastMeas) {
        if (r.time > lastMeas.time && r.time <= limitTime) {
          if (!bestRepair || r.time > bestRepairTime) {
            bestRepair = r;
            bestRepairTime = r.time;
          }
        }
      } else {
        if (r.time >= todayTime) {
           if (!bestRepair || r.time < bestRepairTime) { // earliest future repair
             bestRepair = r;
             bestRepairTime = r.time;
           }
        }
      }
    }
    
    bestByUnit.set(unitKey, {
      series: unitData.series,
      number: unitData.number,
      lastDateStr: lastDateStr,
      limitDate: limitDate,
      bestRepair: bestRepair
    });
  });

  // Фильтрация локомотивов по выбранному типу (все / тепловозы ТЭМ / электровозы ПЭ-2М)
  const filterChoice = (document.getElementById('scheduleEmailFilter')?.value || 'all').toLowerCase();
  const rows = [];
  bestByUnit.forEach((data, key) => {
    const ser = String(data.series || '').toUpperCase();
    if (filterChoice === 'tem') {
      if (!ser.includes('ТЭМ') && !ser.includes('TEM')) return;
    } else if (filterChoice === 'pe2m') {
      if (!ser.includes('ПЭ') && !ser.includes('PE')) return;
    }
    rows.push(data);
  });
  
  const choices = LOCOMOTIVE_CHOICES || state?.locomotives || [];
  const locoOrderMap = new Map();
  choices.forEach((x, idx) => {
    const key = String(x.number || '').trim();
    if (key && !locoOrderMap.has(key)) {
      locoOrderMap.set(key, idx);
    }
  });

  rows.sort((a, b) => {
    const idxA = locoOrderMap.has(a.number) ? locoOrderMap.get(a.number) : 9999;
    const idxB = locoOrderMap.has(b.number) ? locoOrderMap.get(b.number) : 9999;
    return idxA - idxB;
  });

  if (rows.length === 0) {
    tbody.innerHTML = "<tr><td colspan='5' class='cell center' style='padding:24px; color:#6c757d;'>Нет локомотивов по выбранному фильтру</td></tr>";
    return;
  }

  tbody.innerHTML = rows.map(r => {
    const limitStr = r.limitDate ? r.limitDate.toLocaleDateString("ru-RU") : "-";
    const lastStr = (r.lastDateStr && r.lastDateStr !== 'Нет данных') ? 
      r.lastDateStr.split('-').reverse().join('.') : r.lastDateStr;
    const isOverdue = r.limitDate ? r.limitDate.getTime() < todayTime : false;
    const bestStr = r.bestRepair ? r.bestRepair.date.toLocaleDateString("ru-RU") + " (" + r.bestRepair.type + ")" : "<span style='color:red'>Нет подходящего ремонта</span>";
    return "<tr " + (isOverdue ? "style='background-color:#ffebee'" : "") + ">" +
      "<td class='cell center'>" + esc(r.series) + "</td>" +
      "<td class='cell center'>" + esc(r.number) + "</td>" +
      "<td class='cell center'>" + esc(lastStr) + "</td>" +
      "<td class='cell center'>" + limitStr + "</td>" +
      "<td class='cell center'>" + bestStr + "</td>" +
    "</tr>";
  }).join('');
}

function sendScheduleEmail() {
  const filter = document.getElementById('scheduleEmailFilter')?.value || 'all';
  window.location.href = `${API}/api/export-schedule-email?filter=${filter}`;
}

/* ==========================================================================
 * Утилиты автоматической разанонимизации (расшифровки) отчетов Excel в браузере.
 * Комментарии к коду на русском языке.
 * ========================================================================== */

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

/* Автоматическая инициализация пользовательских меток таблиц для Замеров КП */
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
