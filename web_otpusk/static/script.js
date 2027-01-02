// Глобальные константы прав доступа и префикса URL
const APP_PREFIX = (typeof window !== 'undefined' && window.APP_CONFIG && window.APP_CONFIG.APP_PREFIX) || 
    (typeof window !== 'undefined' && window.location.pathname.startsWith('/otpusk') ? '/otpusk' : '');
const CAN_EDIT = Boolean(typeof window !== 'undefined' && window.APP_CONFIG && window.APP_CONFIG.CAN_EDIT);

// Ссылка на функцию проверки несохранённых изменений для глобальной навигации
let checkUnsavedBeforeLeaveGlobal = null;

/**
 * Переход на главную страницу портала с проверкой несохранённых изменений
 */
function handleHomeClick(event) {
    if (event) event.preventDefault();
    const mainUrl = (typeof window !== 'undefined' && window.APP_CONFIG && window.APP_CONFIG.MAIN_SITE_URL) 
        ? window.APP_CONFIG.MAIN_SITE_URL 
        : "http://yrtps.ru";
    const fallbackUrl = mainUrl.endsWith('/') ? mainUrl : (mainUrl + '/');
    // Берём целевой адрес из ссылки (включая ?help=... для перехода в конкретный раздел помощи)
    const targetUrl = (event && event.currentTarget && event.currentTarget.getAttribute('href')) || fallbackUrl;

    if (typeof checkUnsavedBeforeLeaveGlobal === 'function') {
        checkUnsavedBeforeLeaveGlobal(() => {
            window.location.href = targetUrl;
        }, "Есть несохранённые изменения. Сохранить их перед переходом на главную страницу?");
    } else {
        window.location.href = targetUrl;
    }
    return false;
}
window.handleHomeClick = handleHomeClick;

document.addEventListener('DOMContentLoaded', () => {
    const yearSelect = document.getElementById('yearSelect');
    let currentYear = yearSelect ? (parseInt(yearSelect.value) || 2026) : 2026;

    function getMonthsList(year) {
        return ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь', `Январь ${year + 1}`];
    }

    function getDaysInFeb(y) {
        return (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : 28;
    }

    let months = getMonthsList(currentYear);
    let calendarDaysInMonths = [31, getDaysInFeb(currentYear), 31, 30, 31, 30, 31, 31, 30, 31, 30, 31, 31];
    
    let holidaysData = [];
    let daysInMonths = [...calendarDaysInMonths];

    const headerMonths = document.getElementById('headerMonths');
    const headerSub = document.getElementById('headerSub');
    const tableBody = document.getElementById('tableBody');
    const saveBtn = document.getElementById('saveBtn');
    const toggleBadges = document.getElementById('toggleBadges');
    const toggleCarriedOverFact = document.getElementById('toggleCarriedOverFact');

    // Если у пользователя роль "Зритель", скрываем кнопки управления и редактирования
    if (!CAN_EDIT) {
        if (saveBtn) saveBtn.style.display = 'none';
        const undoBtn = document.getElementById('undoBtn');
        const redoBtn = document.getElementById('redoBtn');
        const clearSelectedBtn = document.getElementById('clearSelectedBtn');
        if (undoBtn) undoBtn.style.display = 'none';
        if (redoBtn) redoBtn.style.display = 'none';
        if (clearSelectedBtn) clearSelectedBtn.style.display = 'none';
    }

    // Modal elements
    const holidaysBtn = document.getElementById('holidaysBtn');
    const holidaysModal = document.getElementById('holidaysModal');
    const closeHolidaysModal = document.getElementById('closeHolidaysModal');
    const cancelHolidaysBtn = document.getElementById('cancelHolidaysBtn');
    const saveHolidaysBtn = document.getElementById('saveHolidaysBtn');
    const holidaysTableBody = document.getElementById('holidaysTableBody');

    // Элементы выпадающего меню фильтров
    const filtersMenuWrap = document.getElementById('filtersMenuWrap');
    const filtersMenuBtn = document.getElementById('filtersMenuBtn');

    // Функция переключения состояния меню фильтров
    window.toggleFiltersMenu = function(e) {
        if (e) e.stopPropagation();
        if (filtersMenuWrap) {
            filtersMenuWrap.classList.toggle('open');
        }
    };

    // Закрытие меню фильтров при клике вне его области
    document.addEventListener('click', (e) => {
        if (filtersMenuWrap && filtersMenuWrap.classList.contains('open')) {
            if (!filtersMenuWrap.contains(e.target)) {
                filtersMenuWrap.classList.remove('open');
            }
        }
    });

    // Закрытие меню фильтров по клавише Escape
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && filtersMenuWrap && filtersMenuWrap.classList.contains('open')) {
            filtersMenuWrap.classList.remove('open');
        }
    });

    const toggleQuitting = document.getElementById('toggleQuitting');

    // Обновление счётчика активных фильтров на кнопке
    function updateFiltersBadge() {
        if (!filtersMenuBtn) return;
        let count = 0;
        if (toggleBadges && toggleBadges.checked) count++;
        if (toggleCarriedOverFact && toggleCarriedOverFact.checked) count++;
        if (toggleQuitting && toggleQuitting.checked) count++;

        if (count > 0) {
            filtersMenuBtn.innerHTML = `Фильтры <span class="filter-badge-count">${count}</span> ▾`;
            filtersMenuBtn.classList.add('has-active');
        } else {
            filtersMenuBtn.innerHTML = 'Фильтры ▾';
            filtersMenuBtn.classList.remove('has-active');
        }
    }

    if (toggleBadges) {
        toggleBadges.addEventListener('change', (e) => {
            if (e.target.checked) {
                document.body.classList.add('hide-badges');
            } else {
                document.body.classList.remove('hide-badges');
            }
            updateFiltersBadge();
        });
    }

    if (toggleCarriedOverFact) {
        const savedCarriedFact = localStorage.getItem('rtps_include_carried_fact');
        if (savedCarriedFact !== null) {
            toggleCarriedOverFact.checked = (savedCarriedFact === '1');
        } else {
            toggleCarriedOverFact.checked = false;
        }

        toggleCarriedOverFact.addEventListener('change', (e) => {
            localStorage.setItem('rtps_include_carried_fact', e.target.checked ? '1' : '0');
            updateTotals();
            updateFiltersBadge();
        });
    }

    if (toggleQuitting) {
        const savedHideQuitting = localStorage.getItem('rtps_hide_quitting');
        toggleQuitting.checked = (savedHideQuitting === '1');

        toggleQuitting.addEventListener('change', (e) => {
            localStorage.setItem('rtps_hide_quitting', e.target.checked ? '1' : '0');
            applyQuittingFilter();
            updateFiltersBadge();
        });
    }

    // Первичная инициализация бейджа фильтров
    updateFiltersBadge();

    // Применение фильтрации и исключения увольняемых сотрудников
    function applyQuittingFilter() {
        const hideQuitting = Boolean(toggleQuitting && toggleQuitting.checked);
        const rows = tableBody ? tableBody.querySelectorAll('tr[data-emp-id]') : [];
        rows.forEach(tr => {
            // Для подстрок состояние наследуется от основной строки сотрудника
            if (tr.dataset.isSubrow === "true") {
                const parentTr = tableBody.querySelector(`tr[data-emp-id="${tr.dataset.empId}"]:not([data-is-subrow="true"])`);
                if (parentTr) {
                    if (parentTr.classList.contains('row-excluded')) {
                        tr.classList.add('row-excluded');
                    } else {
                        tr.classList.remove('row-excluded');
                    }
                    tr.style.display = parentTr.style.display;
                }
                return;
            }

            const isQuitting = tr.dataset.isQuitting === "true";
            const rowChk = tr.querySelector('.exclude-row-checkbox');
            const rowExcluded = Boolean(rowChk && rowChk.checked);

            // Если сотрудник исключен индивидуально, визуально приглушаем строку
            if (rowExcluded) {
                tr.classList.add('row-excluded');
            } else {
                tr.classList.remove('row-excluded');
            }

            // Скрытие применяется только когда включен верхний тумблер скрытия увольняемых И у сотрудника отмечен чекбокс
            if (hideQuitting && rowExcluded) {
                tr.style.display = 'none';
            } else {
                tr.style.display = '';
            }
        });
        if (typeof updateTotals === 'function') {
            updateTotals();
        }
    }

    let allData = [];

    function escapeHtml(val) {
        return String(val ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // Вспомогательная функция: разбор даты (поддерживает "15", "15.05", "15.05.2026", "2026-05-15", "15/05")
    function parseDateInput(val, defaultMonth) {
        if (val === null || val === undefined) return { day: NaN, month: defaultMonth };
        let str = String(val).trim();
        if (!str) return { day: NaN, month: defaultMonth };

        // Проверка ISO-формата YYYY-MM-DD
        const isoMatch = str.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
        if (isoMatch) {
            const d = parseInt(isoMatch[3], 10);
            let m = parseInt(isoMatch[2], 10) - 1;
            return { day: d, month: m };
        }

        // Формат DD.MM.YYYY или DD.MM
        const dotMatch = str.match(/^(\d{1,2})[./](\d{1,2})(?:[./]\d{2,4})?/);
        if (dotMatch) {
            const d = parseInt(dotMatch[1], 10);
            let m = parseInt(dotMatch[2], 10) - 1;
            return { day: d, month: m };
        }

        // Только день (например, "15" или "1")
        const dayMatch = str.match(/^(\d{1,2})/);
        if (dayMatch) {
            return { day: parseInt(dayMatch[1], 10), month: defaultMonth };
        }

        return { day: NaN, month: defaultMonth };
    }

    // Вспомогательная функция: извлечение номера дня из строки (поддерживает как "22", так и "22.03")
    function parseDayNumber(val, defaultMonth) {
        return parseDateInput(val, defaultMonth).day;
    }

    // Вспомогательная функция: форматирование дня с добавлением месяца (например, 22 в марте -> 22.03)
    function formatDayWithMonth(day, monthIdx) {
        const d = parseInt(day, 10);
        if (isNaN(d) || d < 1) return '';
        const m = parseInt(monthIdx, 10);
        const monthStr = (m === 12) ? '01' : String(m + 1).padStart(2, '0');
        const dayStr = String(d).padStart(2, '0');
        return `${dayStr}.${monthStr}`;
    }

    // Helper: Parse date string into Set of holiday day numbers
    function parseHolidayDates(datesStr, maxDays) {
        if (!datesStr) return new Set();
        const holidaysSet = new Set();
        const parts = String(datesStr).split(/[,;\s]+/);
        parts.forEach(part => {
            part = part.trim();
            if (part.includes('-')) {
                const range = part.split('-');
                const s = parseInt(range[0]);
                const e = parseInt(range[1]);
                if (!isNaN(s) && !isNaN(e) && s <= e) {
                    for (let d = s; d <= e; d++) {
                        if (d >= 1 && d <= maxDays) holidaysSet.add(d);
                    }
                }
            } else {
                const d = parseInt(part);
                if (!isNaN(d) && d >= 1 && d <= maxDays) {
                    holidaysSet.add(d);
                }
            }
        });
        return holidaysSet;
    }

    // Helper: Count actual vacation days excluding specific holiday dates
    function getWorkingVacationDays(startM, startD, endM, endD) {
        let count = 0;
        for (let m = startM; m <= endM; m++) {
            let s = (m === startM) ? startD : 1;
            let e = (m === endM) ? endD : calendarDaysInMonths[m];
            let datesStr = (holidaysData[m] && holidaysData[m].dates) ? holidaysData[m].dates : (m === 12 ? '1, 2, 3, 4, 5, 6, 7, 8' : '');
            let hSet = parseHolidayDates(datesStr, calendarDaysInMonths[m]);

            for (let d = s; d <= e; d++) {
                if (!hSet.has(d)) {
                    count++;
                }
            }
        }
        return count;
    }

    function renderHeaders() {
        // Clear old month headers (keep first 2: Сотрудник and Отпуск)
        headerMonths.querySelectorAll('th:nth-child(n+3)').forEach(el => el.remove());
        headerSub.innerHTML = '';

        months.forEach((m, i) => {
            const th = document.createElement('th');
            th.innerHTML = `${m}<br><span style="font-weight:400; font-size:0.75rem;">${daysInMonths[i]} дн.</span>`;
            headerMonths.appendChild(th);

            const thSub = document.createElement('th');
            thSub.innerHTML = `<div style="display:flex; width: 100%;"><div style="flex:1;">с</div><div style="flex:1;">по</div></div>`;
            headerSub.appendChild(thSub);
        });
    }

    function updateDaysInMonths() {
        daysInMonths = months.map((m, i) => {
            const totalD = calendarDaysInMonths[i];
            const datesStr = (holidaysData[i] && holidaysData[i].dates) ? holidaysData[i].dates : (i === 12 ? '1, 2, 3, 4, 5, 6, 7, 8' : '');
            const hSet = parseHolidayDates(datesStr, totalD);
            return totalD - hSet.size;
        });
    }

    // Render Annual Calendar Grid (First 12 months of selected year)
    function renderAnnualCalendar(year) {
        const grid = document.getElementById('yearCalendarGrid');
        const yearTitle = document.getElementById('calendarYearTitle');
        if (!grid) return;
        if (yearTitle) yearTitle.textContent = year;

        grid.innerHTML = '';

        const baseMonthNames = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

        baseMonthNames.forEach((monthName, mIndex) => {
            const card = document.createElement('div');
            card.className = 'month-card';

            const totalDaysInM = calendarDaysInMonths[mIndex];
            const datesStr = (holidaysData[mIndex] && holidaysData[mIndex].dates) ? holidaysData[mIndex].dates : '';
            const hSet = parseHolidayDates(datesStr, totalDaysInM);

            const firstDate = new Date(year, mIndex, 1);
            const firstDayIdx = (firstDate.getDay() + 6) % 7;

            let tableHtml = `
                <div class="month-card-title">${monthName}</div>
                <table class="month-calendar-table">
                    <thead>
                        <tr>
                            <th>Пн</th>
                            <th>Вт</th>
                            <th>Ср</th>
                            <th>Чт</th>
                            <th>Пт</th>
                            <th class="weekend-th">Сб</th>
                            <th class="weekend-th">Вс</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            let dayCounter = 1;
            let rowCount = Math.ceil((firstDayIdx + totalDaysInM) / 7);

            for (let r = 0; r < rowCount; r++) {
                tableHtml += '<tr>';
                for (let col = 0; col < 7; col++) {
                    const cellIdx = r * 7 + col;
                    if (cellIdx < firstDayIdx || dayCounter > totalDaysInM) {
                        tableHtml += '<td class="cal-empty"></td>';
                    } else {
                        const dayNum = dayCounter;
                        const isWeekend = (col === 5 || col === 6);
                        const isHoliday = hSet.has(dayNum);

                        let cellClass = 'cal-day';
                        if (isHoliday) {
                            cellClass = 'cal-holiday';
                        } else if (isWeekend) {
                            cellClass = 'cal-weekend';
                        }

                        tableHtml += `<td class="${cellClass}">${dayNum}</td>`;
                        dayCounter++;
                    }
                }
                tableHtml += '</tr>';
            }

            tableHtml += '</tbody></table>';
            card.innerHTML = tableHtml;
            grid.appendChild(card);
        });
    }

    /**
     * Проверяет совпадение двух ФИО с учётом сокращения инициалов (Иванов И. И. == Иванов Иван Иванович).
     */
    function isSamePersonFio(name1, name2) {
        const s1 = String(name1 || '').trim().toLowerCase().replace(/\./g, ' ').split(/\s+/).filter(Boolean);
        const s2 = String(name2 || '').trim().toLowerCase().replace(/\./g, ' ').split(/\s+/).filter(Boolean);
        if (!s1.length || !s2.length) return false;
        if (s1[0] !== s2[0]) return false;
        if (s1.length > 1 && s2.length > 1) {
            if (s1[1].length === 1 || s2[1].length === 1) {
                if (s1[1][0] !== s2[1][0]) return false;
            } else if (s1[1] !== s2[1]) {
                return false;
            }
        }
        if (s1.length > 2 && s2.length > 2) {
            if (s1[2].length === 1 || s2[2].length === 1) {
                if (s1[2][0] !== s2[2][0]) return false;
            } else if (s1[2] !== s2[2]) {
                return false;
            }
        }
        return true;
    }

    /**
     * Удаляет дубликаты сотрудников из архива, которые уже присутствуют в основном списке (после разанонимизации).
     */
    function deduplicateVacationsList(vacations) {
        if (!Array.isArray(vacations)) return vacations;
        // Основные сотрудники из штата (у них есть ID_xxx или должность/исключение)
        const mainEmployees = vacations.filter(emp =>
            String(emp.tab_num || '').startsWith('ID_') ||
            Boolean(emp.position) ||
            emp.exclude_date !== undefined
        );
        // Вычисляем реальные ФИО основных сотрудников
        const mainResolved = mainEmployees.map(emp => {
            const priv = (typeof resolveEmployeePrivateData === 'function')
                ? resolveEmployeePrivateData(emp.id, emp.tab_num, emp.name, emp.full_name || emp.name, emp.position)
                : { name: emp.name };
            return { emp, realName: priv.name || emp.name || '' };
        });

        return vacations.filter(emp => {
            const isExtraFromArchive = !String(emp.tab_num || '').startsWith('ID_') && !emp.position && emp.exclude_date === undefined;
            if (!isExtraFromArchive) return true;
            const match = mainResolved.find(m => isSamePersonFio(m.realName, emp.name));
            if (match) {
                // Если у основного сотрудника нет отпусков, можно подхватить из архивной записи
                if ((!match.emp.vacations || match.emp.vacations.length === 0) && Array.isArray(emp.vacations) && emp.vacations.length > 0) {
                    match.emp.vacations = emp.vacations;
                }
                return false;
            }
            return true;
        });
    }

    // Текущая версия состояния графика отпусков для защиты от перезаписи чужих правок
    let currentStateVersion = null;

    // Load Data (holidays & vacations for selected year)
    function loadYearData(year) {
        Promise.all([
            fetch(`${APP_PREFIX}/api/holidays?year=${year}`).then(res => res.json()),
            fetch(`${APP_PREFIX}/api/vacations?year=${year}`).then(async res => {
                const vHdr = res.headers.get('X-State-Version');
                currentStateVersion = vHdr !== null ? vHdr : null;
                return res.json();
            })
        ]).then(([holidays, vacations]) => {
            holidaysData = holidays;
            updateDaysInMonths();
            renderHeaders();
            allData = deduplicateVacationsList(vacations);
            renderTable(allData);
            renderAnnualCalendar(year);
        }).catch(err => console.error(err));
    }

    loadYearData(currentYear);

    if (yearSelect) {
        yearSelect.addEventListener('change', (e) => {
            const newYear = parseInt(e.target.value, 10);
            // Проверяем корректность введённого года и при ошибке возвращаем текущий
            if (!newYear || newYear < 2000 || newYear > 2100) {
                yearSelect.value = currentYear;
                return;
            }
            checkUnsavedBeforeLeave(() => {
                currentYear = newYear;
                months = getMonthsList(currentYear);
                calendarDaysInMonths = [31, getDaysInFeb(currentYear), 31, 30, 31, 30, 31, 31, 30, 31, 30, 31, 31];
                
                const tabCurrentBtn = document.getElementById('tabCurrentBtn');
                if (tabCurrentBtn) {
                    tabCurrentBtn.textContent = `График отпусков ${currentYear}`;
                    tabCurrentBtn.classList.add('active');
                }
                const tabArchiveBtn = document.getElementById('tabArchiveBtn');
                if (tabArchiveBtn) {
                    tabArchiveBtn.classList.remove('active');
                }
                const panelCurrent = document.getElementById('panelCurrent');
                const panelArchive = document.getElementById('panelArchive');
                if (panelCurrent) panelCurrent.style.display = 'block';
                if (panelArchive) panelArchive.style.display = 'none';

                const scheduleActions = document.getElementById('scheduleActions');
                if (scheduleActions) scheduleActions.style.display = '';
                const badgeToggleLabel = document.getElementById('badgeToggleLabel');
                if (badgeToggleLabel) badgeToggleLabel.style.display = '';
                const holidaysBtn = document.getElementById('holidaysBtn');
                if (holidaysBtn) holidaysBtn.style.display = '';
                const saveBtn = document.getElementById('saveBtn');
                if (saveBtn) saveBtn.style.display = CAN_EDIT ? '' : 'none';

                const holidaysModalTitle = document.getElementById('holidaysModalTitle');
                if (holidaysModalTitle) {
                    holidaysModalTitle.textContent = `Праздничные дни по месяцам (${currentYear})`;
                }

                loadYearData(currentYear);
            }, 'Есть несохранённые изменения. Сохранить их перед переключением года?', () => {
                yearSelect.value = currentYear;
            });
        });
    }

    // Undo / Redo History System
    let undoStack = [];
    let redoStack = [];
    let initialSavedSnapshot = null;

    function isScheduleDirty() {
        if (!CAN_EDIT) return false;
        const currentSnapshot = JSON.stringify(captureTableState());
        return initialSavedSnapshot ? (currentSnapshot !== initialSavedSnapshot) : (undoStack.length > 0);
    }

    let pendingLeaveAction = null;
    let pendingCancelCallback = null;

    function checkUnsavedBeforeLeave(action, message, cancelCallback) {
        if (!isScheduleDirty()) {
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

    function initUnsavedChangesModal() {
        const modal = document.getElementById('unsavedChangesModal');
        const saveBtnModal = document.getElementById('unsavedSaveBtn');
        const discardBtn = document.getElementById('unsavedDiscardBtn');
        const cancelBtn = document.getElementById('unsavedCancelBtn');

        if (saveBtnModal) {
            saveBtnModal.onclick = async () => {
                saveBtnModal.disabled = true;
                saveBtnModal.textContent = 'Сохранение...';
                try {
                    await saveScheduleData();
                } catch (e) {
                    console.error(e);
                    alert('Ошибка сохранения: ' + e.message);
                    saveBtnModal.disabled = false;
                    saveBtnModal.textContent = 'Сохранить';
                    return;
                }
                saveBtnModal.disabled = false;
                saveBtnModal.textContent = 'Сохранить';
                if (modal) modal.style.display = 'none';
                const act = pendingLeaveAction;
                pendingLeaveAction = null;
                pendingCancelCallback = null;
                if (act) act();
            };
        }

        if (discardBtn) {
            discardBtn.onclick = () => {
                initialSavedSnapshot = JSON.stringify(captureTableState());
                undoStack = [];
                redoStack = [];
                updateUndoRedoButtons();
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

    // Привязываем функцию проверки несохранённых изменений к глобальному обработчику
    checkUnsavedBeforeLeaveGlobal = checkUnsavedBeforeLeave;

    window.addEventListener('beforeunload', (e) => {
        if (isScheduleDirty()) {
            e.preventDefault();
            e.returnValue = '';
        }
    });

    initUnsavedChangesModal();

    const undoBtn = document.getElementById('undoBtn');
    const redoBtn = document.getElementById('redoBtn');

    function updateUndoRedoButtons() {
        if (undoBtn) undoBtn.disabled = undoStack.length === 0;
        if (redoBtn) redoBtn.disabled = redoStack.length === 0;
        if (saveBtn) {
            const currentSnapshot = JSON.stringify(captureTableState());
            const hasChanges = initialSavedSnapshot ? (currentSnapshot !== initialSavedSnapshot) : (undoStack.length > 0);
            saveBtn.classList.toggle('primary', hasChanges);
        }
    }

    function captureTableState() {
        if (!tableBody) return null;
        const snapshot = [];
        const rows = tableBody.querySelectorAll('tr[data-emp-id]');
        rows.forEach(tr => {
            const empId = tr.dataset.empId;
            const isSubrow = tr.dataset.isSubrow === 'true';
            const allowedInp = tr.querySelector('.allowed-days-input');
            const allowedVal = allowedInp ? allowedInp.value : '';
            const inputs = {};
            tr.querySelectorAll('.day-input').forEach(inp => {
                const m = inp.dataset.month;
                const isC = inp.classList.contains('c-input');
                inputs[`${isC ? 'c' : 'po'}_${m}`] = inp.value;
            });
            snapshot.push({ empId, isSubrow, allowedVal, inputs });
        });
        return snapshot;
    }

    function applyTableState(snapshot) {
        if (!snapshot || !Array.isArray(snapshot) || !tableBody) return;
        // Удаляем текущие подстроки перед восстановлением снимка
        tableBody.querySelectorAll('tr[data-is-subrow="true"]').forEach(r => r.remove());

        const touchedMainRows = new Set();
        snapshot.forEach(item => {
            const mainTr = tableBody.querySelector(`tr[data-emp-id="${item.empId}"]:not([data-is-subrow="true"])`);
            if (!mainTr) return;

            const tr = item.isSubrow ? createSubRow(mainTr, false) : mainTr;
            const allowedInp = tr.querySelector('.allowed-days-input');
            if (allowedInp && item.allowedVal !== undefined) {
                allowedInp.value = item.allowedVal;
            }
            if (item.inputs) {
                Object.keys(item.inputs).forEach(key => {
                    const parts = key.split('_');
                    const isC = parts[0] === 'c';
                    const m = parts[1];
                    const selector = isC ? `.c-input[data-month="${m}"]` : `.po-input[data-month="${m}"]`;
                    const inp = tr.querySelector(selector);
                    if (inp) {
                        inp.value = item.inputs[key];
                    }
                });
            }
            touchedMainRows.add(mainTr);
        });
        touchedMainRows.forEach(mainTr => calculateRow(mainTr));
        updateTotals();
        updateUndoRedoButtons();
    }

    function pushUndoState() {
        const currentState = captureTableState();
        if (!currentState) return;
        if (undoStack.length > 0) {
            const lastState = JSON.stringify(undoStack[undoStack.length - 1]);
            if (lastState === JSON.stringify(currentState)) return;
        }
        undoStack.push(currentState);
        if (undoStack.length > 50) undoStack.shift();
        redoStack = [];
        updateUndoRedoButtons();
    }

    function doUndo() {
        if (undoStack.length === 0) return;
        const currentState = captureTableState();
        if (currentState) {
            redoStack.push(currentState);
        }
        const previousState = undoStack.pop();
        applyTableState(previousState);
    }

    function doRedo() {
        if (redoStack.length === 0) return;
        const currentState = captureTableState();
        if (currentState) {
            undoStack.push(currentState);
        }
        const nextState = redoStack.pop();
        applyTableState(nextState);
    }

    if (undoBtn) undoBtn.addEventListener('click', doUndo);
    if (redoBtn) redoBtn.addEventListener('click', doRedo);

    document.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey) {
            if (e.key.toLowerCase() === 'z') {
                if (e.shiftKey) {
                    e.preventDefault();
                    doRedo();
                } else {
                    e.preventDefault();
                    doUndo();
                }
            } else if (e.key.toLowerCase() === 'y') {
                e.preventDefault();
                doRedo();
            }
        }
    });

    // Multi-cell Selection and Clear System
    const selectedInputs = new Set();
    let isSelecting = false;
    let selectionAnchorInput = null;

    const clearSelectedBtn = document.getElementById('clearSelectedBtn');

    function updateSelectionUI() {
        if (!tableBody) return;
        tableBody.querySelectorAll('.day-input.selected-cell').forEach(el => {
            el.classList.remove('selected-cell');
        });

        selectedInputs.forEach(input => {
            if (input && input.isConnected) {
                input.classList.add('selected-cell');
            }
        });

        if (clearSelectedBtn) {
            clearSelectedBtn.disabled = selectedInputs.size === 0;
        }
    }

    function clearSelectedCells() {
        if (!CAN_EDIT) return;
        let inputsToClear = Array.from(selectedInputs).filter(inp => inp && !inp.readOnly && inp.isConnected);
        
        if (inputsToClear.length === 0 && document.activeElement && document.activeElement.classList.contains('day-input') && !document.activeElement.readOnly) {
            inputsToClear = [document.activeElement];
        }

        if (inputsToClear.length === 0) return;

        const hasContent = inputsToClear.some(inp => inp.value && inp.value.trim() !== '');
        if (!hasContent) return;

        pushUndoState();

        const affectedRows = new Set();
        inputsToClear.forEach(inp => {
            inp.value = '';
            const tr = inp.closest('tr[data-emp-id]');
            if (tr) affectedRows.add(tr);
        });

        affectedRows.forEach(tr => calculateRow(tr));
        updateTotals();
        updateSelectionUI();
    }

    function selectRangeBetween(startInp, endInp) {
        if (!startInp || !endInp || !tableBody) return;

        const startTr = startInp.closest('tr[data-emp-id]');
        const endTr = endInp.closest('tr[data-emp-id]');
        if (!startTr || !endTr) return;

        const allRows = Array.from(tableBody.querySelectorAll('tr[data-emp-id]'));
        const r1 = allRows.indexOf(startTr);
        const r2 = allRows.indexOf(endTr);
        if (r1 === -1 || r2 === -1) return;

        const minRow = Math.min(r1, r2);
        const maxRow = Math.max(r1, r2);

        const startRowInputs = Array.from(startTr.querySelectorAll('.day-input:not(.allowed-days-input)'));
        const c1 = startRowInputs.indexOf(startInp);
        const endRowInputs = Array.from(endTr.querySelectorAll('.day-input:not(.allowed-days-input)'));
        const c2 = endRowInputs.indexOf(endInp);

        if (c1 === -1 || c2 === -1) return;

        const minCol = Math.min(c1, c2);
        const maxCol = Math.max(c1, c2);

        selectedInputs.clear();

        for (let r = minRow; r <= maxRow; r++) {
            const tr = allRows[r];
            const rowInputs = Array.from(tr.querySelectorAll('.day-input:not(.allowed-days-input)'));
            for (let c = minCol; c <= maxCol; c++) {
                if (rowInputs[c]) {
                    selectedInputs.add(rowInputs[c]);
                }
            }
        }

        updateSelectionUI();
    }

    if (tableBody) {
        tableBody.addEventListener('mousedown', (e) => {
            if (!CAN_EDIT) return;
            if (!e.target.classList.contains('day-input') || e.target.classList.contains('allowed-days-input')) {
                return;
            }

            const inp = e.target;

            if (e.shiftKey && selectionAnchorInput) {
                e.preventDefault();
                selectRangeBetween(selectionAnchorInput, inp);
            } else if (e.ctrlKey || e.metaKey) {
                selectionAnchorInput = inp;
                if (selectedInputs.has(inp)) {
                    selectedInputs.delete(inp);
                } else {
                    selectedInputs.add(inp);
                }
                updateSelectionUI();
            } else {
                isSelecting = true;
                selectionAnchorInput = inp;
                selectedInputs.clear();
                selectedInputs.add(inp);
                updateSelectionUI();
            }
        });

        tableBody.addEventListener('mouseover', (e) => {
            if (!isSelecting || !selectionAnchorInput) return;
            if (!e.target.classList.contains('day-input') || e.target.classList.contains('allowed-days-input')) return;
            selectRangeBetween(selectionAnchorInput, e.target);
        });
    }

    document.addEventListener('mouseup', () => {
        isSelecting = false;
    });

    document.addEventListener('keydown', (e) => {
        if (!CAN_EDIT) return;
        if (e.key === 'Delete' || e.key === 'Backspace') {
            const isEditingInput = document.activeElement && document.activeElement.classList.contains('day-input');
            if (selectedInputs.size > 1 || (selectedInputs.size === 1 && isEditingInput)) {
                e.preventDefault();
                clearSelectedCells();
            }
        } else if (e.key === 'Escape') {
            selectedInputs.clear();
            updateSelectionUI();
        }
    });

    if (clearSelectedBtn) {
        clearSelectedBtn.addEventListener('click', clearSelectedCells);
    }

    // Обработка вставки (Paste) из буфера обмена (даты, диапазоны дат, таблицы Excel)
    function handleVacationTablePaste(targetInput, text) {
        if (!CAN_EDIT || !targetInput || !text) return;
        const tr = targetInput.closest('tr[data-emp-id]');
        if (!tr) return;

        const targetM = parseInt(targetInput.dataset.month, 10);
        const isC = targetInput.classList.contains('c-input');

        // Проверяем, содержит ли текст диапазон дат:
        // например: "15.05 - 28.05", "15.05.2026 - 28.05.2026", "15-28", "15.05 — 28.05", "15.05 по 28.05"
        const rangeMatch = text.match(/^(.*?)(?:\s*[-—–~]\s*|\s+по\s+|\s+до\s+)(.*?)$/i);
        if (rangeMatch && !text.includes('\n') && !text.includes('\t')) {
            const rawStart = rangeMatch[1].trim();
            const rawEnd = rangeMatch[2].trim();
            const pStart = parseDateInput(rawStart, targetM);
            const pEnd = parseDateInput(rawEnd, (!isNaN(pStart.month)) ? pStart.month : targetM);

            if (!isNaN(pStart.day)) {
                const sM = (!isNaN(pStart.month) && pStart.month >= 0 && pStart.month < 13) ? pStart.month : targetM;
                const cInp = tr.querySelector(`.c-input[data-month="${sM}"]`);
                if (cInp) {
                    cInp.value = formatDayWithMonth(pStart.day, sM);
                }

                if (!isNaN(pEnd.day)) {
                    const eM = (!isNaN(pEnd.month) && pEnd.month >= 0 && pEnd.month < 13) ? pEnd.month : sM;
                    const poInp = tr.querySelector(`.po-input[data-month="${eM}"]`);
                    if (poInp) {
                        poInp.value = formatDayWithMonth(pEnd.day, eM);
                    }
                    // Очищаем хвосты в последующих месяцах
                    for (let f = eM + 1; f < 13; f++) {
                        const fC = tr.querySelector(`.c-input[data-month="${f}"]`);
                        const fPo = tr.querySelector(`.po-input[data-month="${f}"]`);
                        if (fC && fC.value.trim() !== '') break;
                        if (fPo && fPo.value.trim() !== '') fPo.value = '';
                    }
                    calculateRow(tr);
                } else {
                    autoCompleteVacation(tr, sM, pStart.day);
                }
                updateTotals();
                return;
            }
        }

        // Проверяем, это данные из Excel с несколькими строками или табуляциями
        const lines = text.split(/\r?\n/).filter(line => line.length > 0);
        if (lines.length > 1 || text.includes('\t')) {
            const allRows = Array.from(tableBody.querySelectorAll('tr[data-emp-id]'));
            const startRowIdx = allRows.indexOf(tr);
            if (startRowIdx === -1) return;

            lines.forEach((line, rOffset) => {
                const currTr = allRows[startRowIdx + rOffset];
                if (!currTr) return;

                const cols = line.split('\t');
                cols.forEach((colVal, cOffset) => {
                    const cleanVal = colVal.trim();
                    if (!cleanVal) return;

                    const rMatch = cleanVal.match(/^(.*?)(?:\s*[-—–~]\s*|\s+по\s+|\s+до\s+)(.*?)$/i);
                    if (rMatch) {
                        const pStart = parseDateInput(rMatch[1], targetM);
                        const pEnd = parseDateInput(rMatch[2], (!isNaN(pStart.month)) ? pStart.month : targetM);
                        if (!isNaN(pStart.day)) {
                            const sM = (!isNaN(pStart.month) && pStart.month >= 0 && pStart.month < 13) ? pStart.month : targetM;
                            const eM = (!isNaN(pEnd.month) && pEnd.month >= 0 && pEnd.month < 13) ? pEnd.month : sM;
                            const cInp = currTr.querySelector(`.c-input[data-month="${sM}"]`);
                            if (cInp) cInp.value = formatDayWithMonth(pStart.day, sM);
                            if (!isNaN(pEnd.day)) {
                                const poInp = currTr.querySelector(`.po-input[data-month="${eM}"]`);
                                if (poInp) poInp.value = formatDayWithMonth(pEnd.day, eM);
                            }
                        }
                    } else {
                        const parsed = parseDateInput(cleanVal, targetM);
                        if (!isNaN(parsed.day)) {
                            const curM = (!isNaN(parsed.month) && parsed.month >= 0 && parsed.month < 13) ? parsed.month : targetM;
                            if (cols.length === 2) {
                                if (cOffset === 0) {
                                    const cInp = currTr.querySelector(`.c-input[data-month="${curM}"]`);
                                    if (cInp) cInp.value = formatDayWithMonth(parsed.day, curM);
                                } else {
                                    const poInp = currTr.querySelector(`.po-input[data-month="${curM}"]`);
                                    if (poInp) poInp.value = formatDayWithMonth(parsed.day, curM);
                                }
                            } else {
                                const inputSelector = isC ? `.c-input[data-month="${curM}"]` : `.po-input[data-month="${curM}"]`;
                                const inp = currTr.querySelector(inputSelector);
                                if (inp) {
                                    inp.value = formatDayWithMonth(parsed.day, curM);
                                }
                            }
                        }
                    }
                });
                calculateRow(currTr);
            });
            updateTotals();
            return;
        }

        // Одиночное значение (одна дата, например "15" или "15.05" или "15.05.2026")
        if (selectedInputs && selectedInputs.size > 1) {
            // Вставка во все выделенные ячейки
            selectedInputs.forEach(inp => {
                const row = inp.closest('tr[data-emp-id]');
                if (!row) return;
                const m = parseInt(inp.dataset.month, 10);
                const p = parseDateInput(text, m);
                if (!isNaN(p.day)) {
                    inp.value = formatDayWithMonth(p.day, m);
                    calculateRow(row);
                }
            });
            updateTotals();
            return;
        }

        // Вставка в текущую ячейку
        const p = parseDateInput(text, targetM);
        if (!isNaN(p.day)) {
            const m = (!isNaN(p.month) && p.month >= 0 && p.month < 13) ? p.month : targetM;
            if (isC) {
                const cInp = tr.querySelector(`.c-input[data-month="${m}"]`);
                if (cInp) {
                    cInp.value = formatDayWithMonth(p.day, m);
                    autoCompleteVacation(tr, m, p.day);
                }
            } else {
                const poInp = tr.querySelector(`.po-input[data-month="${m}"]`);
                if (poInp) {
                    poInp.value = formatDayWithMonth(p.day, m);
                    calculateRow(tr);
                }
            }
            updateTotals();
        }
    }

    // Слушатель события paste в таблице
    document.addEventListener('paste', (e) => {
        const activeEl = document.activeElement;
        const targetInput = (activeEl && activeEl.classList && activeEl.classList.contains('day-input'))
            ? activeEl
            : (selectedInputs.size > 0 ? Array.from(selectedInputs)[0] : null);

        if (!targetInput || !tableBody || !tableBody.contains(targetInput)) {
            return;
        }

        const clipboardData = e.clipboardData || window.clipboardData;
        if (!clipboardData) return;
        const text = clipboardData.getData('text');
        if (!text || !text.trim()) return;

        e.preventDefault();
        pushUndoState();
        handleVacationTablePaste(targetInput, text.trim());
    });

    // Modal Handlers
    function openHolidaysModal() {
        if (!holidaysTableBody) return;
        holidaysTableBody.innerHTML = '';
        holidaysData.forEach((item, index) => {
            const tr = document.createElement('tr');
            const totalD = calendarDaysInMonths[index] || 31;
            const datesStr = item.dates || '';
            const hSet = parseHolidayDates(datesStr, totalD);
            const hCount = hSet.size;
            const vacationDays = totalD - hCount;

            tr.innerHTML = `
                <td><strong>${item.name}</strong></td>
                <td>${totalD} дн.</td>
                <td>
                    <input type="text" class="holiday-input" data-index="${index}" placeholder="1, 9 или 1-8" value="${datesStr}" ${CAN_EDIT ? '' : 'readonly'}>
                </td>
                <td class="holiday-count-cell" data-index="${index}">${hCount} дн.</td>
                <td class="vacation-days-cell" data-index="${index}" style="font-weight:600; color: var(--accent-color);">${vacationDays} дн.</td>
            `;
            holidaysTableBody.appendChild(tr);
        });

        holidaysTableBody.querySelectorAll('.holiday-input').forEach(input => {
            input.addEventListener('input', (e) => {
                const idx = parseInt(e.target.dataset.index);
                const dStr = e.target.value;
                const totalD = calendarDaysInMonths[idx] || 31;
                const hSet = parseHolidayDates(dStr, totalD);
                const hCount = hSet.size;
                const calculated = Math.max(0, totalD - hCount);

                const hCell = holidaysTableBody.querySelector(`.holiday-count-cell[data-index="${idx}"]`);
                if (hCell) hCell.textContent = `${hCount} дн.`;

                const vCell = holidaysTableBody.querySelector(`.vacation-days-cell[data-index="${idx}"]`);
                if (vCell) vCell.textContent = `${calculated} дн.`;
            });
        });

        if (saveHolidaysBtn) {
            saveHolidaysBtn.style.display = CAN_EDIT ? '' : 'none';
        }

        holidaysModal.classList.add('active');
    }

    function closeHolidaysModalFn() {
        if (holidaysModal) holidaysModal.classList.remove('active');
    }

    if (holidaysBtn) holidaysBtn.addEventListener('click', openHolidaysModal);
    if (closeHolidaysModal) closeHolidaysModal.addEventListener('click', closeHolidaysModalFn);
    if (cancelHolidaysBtn) cancelHolidaysBtn.addEventListener('click', closeHolidaysModalFn);

    if (saveHolidaysBtn) {
        saveHolidaysBtn.addEventListener('click', () => {
            if (!CAN_EDIT) return;
            const inputs = holidaysTableBody.querySelectorAll('.holiday-input');
            inputs.forEach(input => {
                const idx = parseInt(input.dataset.index);
                if (holidaysData[idx]) {
                    holidaysData[idx].dates = input.value.trim();
                }
            });

            saveHolidaysBtn.textContent = 'Сохранение...';

            fetch(`${APP_PREFIX}/api/holidays?year=${currentYear}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(holidaysData)
            })
            .then(res => res.json())
            .then(() => {
                saveHolidaysBtn.textContent = 'Сохранить праздники';
                closeHolidaysModalFn();
                updateDaysInMonths();
                renderHeaders();
                renderAnnualCalendar(currentYear);
                document.querySelectorAll('#tableBody tr[data-emp-id]').forEach(tr => calculateRow(tr));
            })
            .catch(err => {
                saveHolidaysBtn.textContent = 'Ошибка';
                console.error(err);
            });
        });
    }

    // Versions Modal elements & handlers
    const versionsBtn = document.getElementById('versionsBtn');
    const versionsModal = document.getElementById('versionsModal');
    const closeVersionsModal = document.getElementById('closeVersionsModal');
    const cancelVersionsBtn = document.getElementById('cancelVersionsBtn');
    const versionModalYear = document.getElementById('versionModalYear');
    const newVersionNameInput = document.getElementById('newVersionNameInput');
    const createVersionBtn = document.getElementById('createVersionBtn');
    const versionsTableBody = document.getElementById('versionsTableBody');
    let currentVersionsList = [];

    function openVersionsModal() {
        if (!versionsModal) return;
        if (versionModalYear) versionModalYear.textContent = currentYear;
        if (newVersionNameInput) newVersionNameInput.value = '';
        const versionCreateWrap = newVersionNameInput ? newVersionNameInput.closest('div') : null;
        if (versionCreateWrap) {
            versionCreateWrap.style.display = CAN_EDIT ? 'flex' : 'none';
        }
        loadVersionsList();
        versionsModal.classList.add('active');
    }

    function closeVersionsModalFn() {
        if (versionsModal) versionsModal.classList.remove('active');
    }

    function loadVersionsList() {
        if (!versionsTableBody) return;
        versionsTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:12px;">Загрузка версий...</td></tr>';

        fetch(`${APP_PREFIX}/api/versions?year=${currentYear}`)
            .then(res => res.json())
            .then(versions => {
                versionsTableBody.innerHTML = '';
                currentVersionsList = Array.isArray(versions) ? versions : [];
                if (!Array.isArray(versions) || versions.length === 0) {
                    versionsTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:12px; color:var(--muted);">Сохранённых версий пока нет. Вы можете сохранить текущую версию кнопкой выше.</td></tr>';
                    return;
                }

                // Определение активной версии (по флагу из БД или сохраненному в localStorage)
                const storedActiveId = localStorage.getItem(`active_version_${currentYear}`);
                let activeId = null;
                const dbActive = versions.find(v => Boolean(v.is_active));
                if (dbActive) {
                    activeId = String(dbActive.id);
                    try { localStorage.setItem(`active_version_${currentYear}`, activeId); } catch (e) {}
                } else if (storedActiveId) {
                    activeId = String(storedActiveId);
                }

                versions.forEach((ver, idx) => {
                    const isActive = Boolean(activeId && String(ver.id) === String(activeId));
                    const tr = document.createElement('tr');
                    if (isActive) {
                        tr.className = 'version-row-active';
                    }

                    tr.innerHTML = `
                        <td>${isActive ? `<span style="color:#15803d; font-weight:bold;">${idx + 1}</span>` : idx + 1}</td>
                        <td>
                            <strong ${isActive ? 'style="color: #15803d;"' : ''}>${escapeHtml(ver.version_name)}</strong>
                            ${isActive ? `<span class="badge-active-version">✓ Активная</span>` : ''}
                        </td>
                        <td style="font-size: 12px; color: ${isActive ? '#15803d' : 'var(--muted)'}; font-weight: ${isActive ? '600' : 'normal'};">${escapeHtml(ver.created_at)}</td>
                        <td style="text-align: center;">
                            ${CAN_EDIT ? `
                            <div style="display: flex; gap: 6px; justify-content: center;">
                                <button type="button" class="btn-load-version ${isActive ? 'is-current-active' : ''}" data-id="${ver.id}" data-name="${escapeHtml(ver.version_name)}" style="padding: 4px 8px; font-size: 12px; ${isActive ? 'background: #dcfce7; color: #15803d; border: 1px solid #86efac; font-weight: 600;' : 'background: #eaf1ff;'}">${isActive ? 'Активна' : 'Загрузить'}</button>
                                <button type="button" class="btn-delete-version" data-id="${ver.id}" data-name="${escapeHtml(ver.version_name)}" style="padding: 4px 8px; font-size: 12px; color: #ef4444; border-color: #fca5a5;">Удалить</button>
                            </div>` : (isActive ? '<span style="color:#15803d; font-weight:600; font-size:12px;">Активна</span>' : '<span style="color:var(--muted); font-size:12px;">—</span>')}
                        </td>
                    `;
                    versionsTableBody.appendChild(tr);
                });

                // Обработчики кнопок Загрузить и Удалить версию
                versionsTableBody.querySelectorAll('.btn-load-version').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        const targetBtn = e.target.closest('.btn-load-version') || e.target;
                        const verId = targetBtn.dataset.id;
                        const verName = targetBtn.dataset.name;
                        if (targetBtn.classList.contains('is-current-active')) {
                            alert(`Версия "${verName}" уже загружена и является активной.`);
                            return;
                        }
                        if (!confirm(`Загрузить версию "${verName}" и сделать её активной?`)) return;

                        targetBtn.textContent = 'Загрузка...';
                        fetch(`${APP_PREFIX}/api/versions/${verId}`)
                            .then(res => res.json())
                            .then(vData => {
                                if (vData && Array.isArray(vData.data)) {
                                    // Отправляем запрос на сервер для установки активной версии и сохраняем локально
                                    fetch(`${APP_PREFIX}/api/versions/${verId}/activate`, { method: 'POST' }).catch(() => {});
                                    try { localStorage.setItem(`active_version_${currentYear}`, String(verId)); } catch (e) {}

                                    // Нормализация табельного номера для надежного сравнения (ID_001 -> ID_1, 0015 -> 15)
                                    const normalizeTab = (tab) => {
                                        if (tab == null) return '';
                                        let s = String(tab).trim();
                                        if (!s) return '';
                                        if (s.toUpperCase().startsWith('ID_')) {
                                            let numPart = s.substring(3).replace(/^0+/, '');
                                            return 'ID_' + (numPart || '0');
                                        }
                                        let clean = s.replace(/^0+/, '');
                                        return clean || '0';
                                    };

                                    // Вспомогательная функция нормализации ФИО (удаление точек, пробелов, приведение к нижнему регистру)
                                    const normalizeName = (s) => String(s || '').replace(/[.\s,–—-]/g, '').replace(/ё/g, 'е').toLowerCase();

                                    // Получение фамилии и первой буквы имени для сравнения ("Иванов И.И." и "Иванов Иван")
                                    const getLastNameAndInitial = (str) => {
                                        const raw = String(str || '').trim().replace(/ё/g, 'е');
                                        const parts = raw.split(/[\s.]+/).filter(Boolean);
                                        if (parts.length >= 2) {
                                            return (parts[0] + parts[1][0]).toLowerCase();
                                        }
                                        return raw.toLowerCase();
                                    };

                                    // Точная функция поиска сотрудника по табельному номеру и ФИО (без использования порядкового id и индекса списка)
                                    const findEmp = (savedEmp) => {
                                        if (!savedEmp) return null;

                                        const sTab = normalizeTab(savedEmp.tab_num);
                                        const sNameStr = savedEmp.name || savedEmp.full_name || savedEmp.fio || savedEmp.emp_name || '';
                                        const sNorm = normalizeName(sNameStr);
                                        const sInitial = getLastNameAndInitial(sNameStr);

                                        // 1. Сопоставление по нормализованному табельному номеру
                                        if (sTab) {
                                            const byTab = allData.find(e => {
                                                const eTab = normalizeTab(e.tab_num);
                                                if (!eTab) return false;
                                                if (sTab === eTab) return true;
                                                const savedDigits = sTab.replace(/\D/g, '');
                                                const currDigits = eTab.replace(/\D/g, '');
                                                return savedDigits && currDigits && savedDigits === currDigits && (sTab.includes('ID_') || eTab.includes('ID_'));
                                            });
                                            if (byTab) return byTab;
                                        }

                                        // 2. Сопоставление по нормализованному ФИО (полному или краткому)
                                        if (sNorm) {
                                            const byName = allData.find(e => {
                                                const eNameNorm = normalizeName(e.name || e.full_name || '');
                                                const eFullNorm = normalizeName(e.full_name || e.name || '');
                                                if (eNameNorm === sNorm || eFullNorm === sNorm) return true;
                                                if (sNorm.length > 3 && (eNameNorm.includes(sNorm) || sNorm.includes(eNameNorm))) return true;
                                                return false;
                                            });
                                            if (byName) return byName;
                                        }

                                        // 3. Сопоставление по фамилии и инициалу имени
                                        if (sInitial && sInitial.length >= 3) {
                                            const byInitial = allData.find(e => {
                                                const cInitial = getLastNameAndInitial(e.name || e.full_name);
                                                return cInitial && cInitial === sInitial;
                                            });
                                            if (byInitial) return byInitial;
                                        }

                                        return null;
                                    };

                                    // Если год загружаемой версии отличается от текущего выбранного года - переключаем год
                                    if (vData.y && vData.y !== currentYear) {
                                        currentYear = parseInt(vData.y);
                                        if (yearSelect) yearSelect.value = currentYear;
                                        months = getMonthsList(currentYear);
                                        calendarDaysInMonths = [31, getDaysInFeb(currentYear), 31, 30, 31, 30, 31, 31, 30, 31, 30, 31, 31];
                                        const tabCurrentBtn = document.getElementById('tabCurrentBtn');
                                        if (tabCurrentBtn) {
                                            tabCurrentBtn.textContent = `График отпусков ${currentYear}`;
                                        }
                                        renderHeaders();
                                    }

                                    // Сначала очищаем отпуска у всех текущих сотрудников
                                    allData.forEach(emp => {
                                        emp.vacations = [];
                                    });

                                    // Применяем отпуска из загружаемой версии только при четком совпадении сотрудника по табельному номеру или ФИО
                                    vData.data.forEach((savedEmp) => {
                                        const emp = findEmp(savedEmp);
                                        if (emp) {
                                            emp.vacations = savedEmp.vacations || [];
                                        }
                                    });

                                    // Сохраняем загруженную версию на сервер и обновляем интерфейс
                                    fetch(`${APP_PREFIX}/api/vacations?year=${currentYear}`, {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify(allData)
                                    }).then(() => {
                                        renderTable(allData);
                                        undoStack = [];
                                        redoStack = [];
                                        updateUndoRedoButtons();
                                        closeVersionsModalFn();
                                    });
                                }
                            })
                            .catch(err => {
                                targetBtn.textContent = 'Ошибка';
                                console.error(err);
                            });
                    });
                });

                versionsTableBody.querySelectorAll('.btn-delete-version').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        const targetBtn = e.target.closest('.btn-delete-version') || e.target;
                        const verId = targetBtn.dataset.id;
                        const verName = targetBtn.dataset.name;
                        if (!confirm(`Удалить версию "${verName}"?`)) return;

                        targetBtn.textContent = 'Удаление...';
                        fetch(`${APP_PREFIX}/api/versions/${verId}`, { method: 'DELETE' })
                            .then(res => res.json())
                            .then(() => {
                                const curAct = localStorage.getItem(`active_version_${currentYear}`);
                                if (curAct && String(curAct) === String(verId)) {
                                    localStorage.removeItem(`active_version_${currentYear}`);
                                }
                                loadVersionsList();
                            })
                            .catch(err => console.error(err));
                    });
                });
            })
            .catch(err => {
                versionsTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:12px; color:#ef4444;">Ошибка при загрузке версий</td></tr>';
                console.error(err);
            });
    }

    if (versionsBtn) versionsBtn.addEventListener('click', openVersionsModal);
    if (closeVersionsModal) closeVersionsModal.addEventListener('click', closeVersionsModalFn);
    if (cancelVersionsBtn) cancelVersionsBtn.addEventListener('click', closeVersionsModalFn);

    if (createVersionBtn) {
        createVersionBtn.addEventListener('click', () => {
            const vName = newVersionNameInput ? newVersionNameInput.value.trim() : '';

            const rows = document.querySelectorAll('#tableBody tr[data-emp-id]:not([data-is-subrow="true"])');
            rows.forEach(tr => {
                const empId = parseInt(tr.dataset.empId);
                const subRows = Array.from(document.querySelectorAll(`#tableBody tr[data-emp-id="${empId}"][data-is-subrow="true"]`));
                const allRows = [tr, ...subRows];
                const empTab = tr.dataset.empTab || '';
                const empName = tr.dataset.empName || '';
                const employee = (typeof findEmp === 'function' ? findEmp({ tab_num: empTab, name: empName }) : null) || allData.find(e => e.id === empId);
                if (employee) {
                    const isCarriedOverJan = tr.dataset.carriedOverJan === "true";
                    const carriedStartD = parseInt(tr.dataset.carriedOverStartD);
                    const carriedEndD = parseInt(tr.dataset.carriedOverEndD);

                    let parsedVacations = [];
                    allRows.forEach(r => {
                        parsedVacations.push(...parseVacationsFromRow(r));
                    });

                    parsedVacations = parsedVacations.filter(vac => {
                        if (isCarriedOverJan && vac.startMonth === 0 && vac.endMonth === 0 && vac.startDay === carriedStartD && vac.endDay === carriedEndD) {
                            return false;
                        }
                        return true;
                    });

                    employee.vacations = parsedVacations.map(vac => {
                        let sYear = vac.startMonth === 12 ? (currentYear + 1) : currentYear;
                        let realSMonth = vac.startMonth === 12 ? 1 : (vac.startMonth + 1);
                        let sDay = String(vac.startDay).padStart(2, '0');
                        let sMonth = String(realSMonth).padStart(2, '0');
                        let start = `${sYear}-${sMonth}-${sDay}`;

                        let eYear = vac.endMonth === 12 ? (currentYear + 1) : currentYear;
                        let realEMonth = vac.endMonth === 12 ? 1 : (vac.endMonth + 1);
                        let eDay = String(vac.endDay).padStart(2, '0');
                        let eMonth = String(realEMonth).padStart(2, '0');
                        let end = `${eYear}-${eMonth}-${eDay}`;

                        let totalDays = getWorkingVacationDays(vac.startMonth, vac.startDay, vac.endMonth, vac.endDay);
                        return { start, end, days: totalDays };
                    });
                }
            });

            // Проверка на совпадение названия с уже сохраненной версией
            let overwrite = false;
            let existingId = null;
            if (vName && Array.isArray(currentVersionsList) && currentVersionsList.length > 0) {
                const existing = currentVersionsList.find(v => (v.version_name || '').trim().toLowerCase() === vName.toLowerCase());
                if (existing) {
                    if (!confirm(`Версия с названием "${existing.version_name}" уже существует.\nПерезаписать её?`)) {
                        return;
                    }
                    overwrite = true;
                    existingId = existing.id;
                }
            }

            createVersionBtn.textContent = 'Сохранение версии...';
            fetch(`${APP_PREFIX}/api/versions?year=${currentYear}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    version_name: vName, 
                    data: allData,
                    overwrite: overwrite,
                    version_id: existingId
                })
            })
            .then(res => res.json())
            .then((resData) => {
                if (resData && resData.status === 'conflict') {
                    if (confirm(`Версия с названием "${resData.existing_name || vName}" уже существует.\nПерезаписать её?`)) {
                        return fetch(`${APP_PREFIX}/api/versions?year=${currentYear}`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ 
                                version_name: vName, 
                                data: allData,
                                overwrite: true,
                                version_id: resData.existing_id
                            })
                        }).then(r => r.json());
                    } else {
                        createVersionBtn.textContent = 'Сохранить текущую версию';
                        return null;
                    }
                }
                return resData;
            })
            .then((resData) => {
                if (!resData) return;
                createVersionBtn.textContent = 'Сохранить текущую версию';
                if (newVersionNameInput) newVersionNameInput.value = '';
                if (resData && resData.id) {
                    try { localStorage.setItem(`active_version_${currentYear}`, String(resData.id)); } catch (e) {}
                }
                loadVersionsList();
            })
            .catch(err => {
                createVersionBtn.textContent = 'Ошибка';
                console.error(err);
            });
        });
    }

    // Создание дополнительной строки отпуска для сотрудника
    function createSubRow(mainTr, focus = false) {
            const subTr = document.createElement('tr');
            subTr.className = 'subrow-vacation';
            subTr.dataset.empId = mainTr.dataset.empId;
            subTr.dataset.empTab = mainTr.dataset.empTab || '';
            subTr.dataset.empName = mainTr.dataset.empName || '';
            subTr.dataset.isSubrow = 'true';
            subTr.dataset.isQuitting = mainTr.dataset.isQuitting || 'false';
            subTr.dataset.excludeDate = mainTr.dataset.excludeDate || '';

            if (mainTr.classList.contains('row-excluded')) {
                subTr.classList.add('row-excluded');
            }
            if (mainTr.style.display === 'none') {
                subTr.style.display = 'none';
            }

            const tdInfo = document.createElement('td');
            tdInfo.className = 'col-sticky-1';
            tdInfo.style.width = '250px';
            tdInfo.style.minWidth = '250px';
            tdInfo.style.maxWidth = '250px';
            tdInfo.innerHTML = `
                <div style="display: flex; align-items: center; justify-content: space-between; padding: 2px 6px; font-size: 0.72rem; color: #64748b;">
                    <span style="display: flex; align-items: center; gap: 4px;">
                        <span style="color: #3b82f6; font-weight: bold;">↳</span> доп. период
                    </span>
                    ${CAN_EDIT ? `
                        <button type="button" class="btn-del-subrow" title="Удалить эту строку отпуска">✕</button>
                    ` : ''}
                </div>
            `;
            subTr.appendChild(tdInfo);

            const tdAllowed = document.createElement('td');
            tdAllowed.className = 'col-sticky-2';
            tdAllowed.style.width = '100px';
            tdAllowed.style.minWidth = '100px';
            tdAllowed.style.maxWidth = '100px';
            tdAllowed.innerHTML = `
                <div class="cell-input-wrapper" style="justify-content: center; height: 100%; display: flex; align-items: center;">
                    <span style="color: #94a3b8; font-size: 0.8rem;">—</span>
                </div>
            `;
            subTr.appendChild(tdAllowed);

            for (let m = 0; m < 13; m++) {
                const td = document.createElement('td');
                td.className = 'month-cell';
                td.dataset.month = m;
                td.innerHTML = `
                    <div class="cell-input-wrapper">
                        <div class="inputs-row">
                            <input type="text" class="day-input c-input" data-month="${m}" ${CAN_EDIT ? '' : 'readonly'}>
                            <input type="text" class="day-input po-input" data-month="${m}" ${CAN_EDIT ? '' : 'readonly'}>
                        </div>
                        <div class="day-result"></div>
                    </div>
                `;
                subTr.appendChild(td);
            }

            // Вставляем сразу после последней текущей строки сотрудника
            const allEmpRows = Array.from(tableBody.querySelectorAll(`tr[data-emp-id="${mainTr.dataset.empId}"]`));
            const lastRow = allEmpRows[allEmpRows.length - 1] || mainTr;
            lastRow.after(subTr);

            attachRowInputListeners(subTr);

            const delBtn = tdInfo.querySelector('.btn-del-subrow');
            if (delBtn) {
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (!CAN_EDIT) return;
                    pushUndoState();
                    subTr.remove();
                    calculateRow(mainTr);
                });
            }

            if (focus) {
                const firstC = subTr.querySelector('.c-input');
                if (firstC) firstC.focus();
                pushUndoState();
            }

            return subTr;
        }

        // Поиск свободной строки сотрудника (или создание новой) для размещения отпуска
        function findOrTargetRowForVacation(mainTr, startM, endM) {
            const canFit = (row) => {
                for (let m = startM; m <= endM; m++) {
                    const cInp = row.querySelector(`.c-input[data-month="${m}"]`);
                    const poInp = row.querySelector(`.po-input[data-month="${m}"]`);
                    if ((cInp && cInp.value.trim() !== '') || (poInp && poInp.value.trim() !== '')) {
                        return false;
                    }
                }
                return true;
            };

            if (canFit(mainTr)) {
                return mainTr;
            }

            const empId = mainTr.dataset.empId;
            const existingSubrows = Array.from(tableBody.querySelectorAll(`tr[data-emp-id="${empId}"][data-is-subrow="true"]`));
            for (const sr of existingSubrows) {
                if (canFit(sr)) {
                    return sr;
                }
            }

            return createSubRow(mainTr);
        }

        // Привязка обработчиков событий к полям ввода строки
        function attachRowInputListeners(row) {
            const inputs = row.querySelectorAll('.day-input, .allowed-days-input');
            inputs.forEach(input => {
                input.addEventListener('focus', () => {
                    if (CAN_EDIT) pushUndoState();
                    setTimeout(() => {
                        if (document.activeElement === input) {
                            input.select();
                        }
                    }, 20);
                });
            });

            row.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    const inp = e.target;
                    if (inp && inp.classList.contains('c-input')) {
                        e.preventDefault();
                        inp.blur();
                        const m = parseInt(inp.dataset.month);
                        const poInp = row.querySelector(`.po-input[data-month="${m}"]`);
                        if (poInp) poInp.focus();
                    } else if (inp && inp.classList.contains('po-input')) {
                        e.preventDefault();
                        inp.blur();
                        const m = parseInt(inp.dataset.month);
                        if (m < 12) {
                            const nextC = row.querySelector(`.c-input[data-month="${m + 1}"]`);
                            if (nextC) nextC.focus();
                        }
                    }
                }
            });

            row.querySelectorAll('.c-input').forEach(cInput => {
                const startM = parseInt(cInput.dataset.month, 10);

                const triggerAutoCalc = (shouldFormat = false) => {
                    if (!CAN_EDIT) return;
                    const val = cInput.value.trim();
                    if (val === '') {
                        clearAssociatedVacationEnd(row, startM);
                        calculateRow(row);
                        return;
                    }
                    const parsed = parseDateInput(val, startM);
                    const startD = parsed.day;
                    if (!isNaN(startD) && startD >= 1 && startD <= (calendarDaysInMonths[startM] || 31)) {
                        if (shouldFormat) {
                            cInput.value = formatDayWithMonth(startD, startM);
                        }
                        autoCompleteVacation(row, startM, startD);
                    } else if (shouldFormat && isNaN(startD)) {
                        cInput.value = '';
                        clearAssociatedVacationEnd(row, startM);
                        calculateRow(row);
                    }
                };

                cInput.addEventListener('input', () => {
                    const val = cInput.value.trim();
                    if (val === '') {
                        clearAssociatedVacationEnd(row, startM);
                        calculateRow(row);
                    }
                });

                cInput.addEventListener('change', () => triggerAutoCalc(true));
                cInput.addEventListener('blur', () => triggerAutoCalc(true));
            });

            row.querySelectorAll('.po-input').forEach(poInput => {
                const m = parseInt(poInput.dataset.month, 10);

                const triggerPoUpdate = (shouldFormat = false) => {
                    if (!CAN_EDIT) return;
                    const val = poInput.value.trim();
                    if (val === '') {
                        calculateRow(row);
                        return;
                    }
                    const parsed = parseDateInput(val, m);
                    const endD = parsed.day;
                    if (!isNaN(endD) && endD >= 1 && endD <= (calendarDaysInMonths[m] || 31)) {
                        if (shouldFormat) {
                            poInput.value = formatDayWithMonth(endD, m);
                        }
                        for (let f = m + 1; f < 13; f++) {
                            const fC = row.querySelector(`.c-input[data-month="${f}"]`);
                            const fPo = row.querySelector(`.po-input[data-month="${f}"]`);
                            if (fC && fC.value.trim() !== '') break;
                            if (fPo && fPo.value.trim() !== '') {
                                fPo.value = '';
                            }
                        }
                    } else if (shouldFormat && isNaN(endD)) {
                        poInput.value = '';
                    }
                    calculateRow(row);
                };

                poInput.addEventListener('input', () => {
                    const val = poInput.value.trim();
                    if (val === '') {
                        calculateRow(row);
                    }
                });

                poInput.addEventListener('change', () => triggerPoUpdate(true));
                poInput.addEventListener('blur', () => triggerPoUpdate(true));
            });

            row.querySelectorAll('.allowed-days-input').forEach(allowedInput => {
                allowedInput.addEventListener('input', () => calculateRow(row));
            });
    }

    function renderTable(data) {
        if (!tableBody) return;
        tableBody.innerHTML = '';
        if (!Array.isArray(data)) return;

        data.forEach((employee, empIndex) => {
            const tr = document.createElement('tr');
            tr.dataset.empId = employee.id;
            tr.dataset.empTab = employee.tab_num || '';
            tr.dataset.empName = employee.name || employee.full_name || '';

            const empName = escapeHtml(employee.name || employee.full_name || '');
            const empPos = escapeHtml(employee.position || '');
            const allowedVal = employee.vacation_days ?? employee.allowedDays ?? 28;

            const isQuitting = Boolean(employee.is_quitting_this_year || (employee.exclude_date && String(employee.exclude_date).startsWith(String(currentYear))));
            tr.dataset.isQuitting = isQuitting ? "true" : "false";
            tr.dataset.excludeDate = employee.exclude_date || "";
            const excFormatted = employee.exclude_date ? formatDateRu(employee.exclude_date) : '';

            // Информация о сотруднике с возможностью исключения увольняемого
            const tdInfo = document.createElement('td');
            tdInfo.className = 'col-sticky-1';
            tdInfo.style.width = '250px';
            tdInfo.style.minWidth = '250px';
            tdInfo.style.maxWidth = '250px';
            tdInfo.innerHTML = `
                <div class="employee-name" style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
                    <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${empName}</span>
                    ${CAN_EDIT ? `
                        <button type="button" class="btn-add-subrow" title="Добавить дополнительную строку отпуска">+</button>
                    ` : ''}
                </div>
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 4px; margin-top: 2px;">
                    <div class="employee-pos">${empPos}</div>
                    ${isQuitting ? `
                        <label style="display: inline-flex; align-items: center; gap: 3px; font-size: 0.72rem; color: #64748b; cursor: pointer; user-select: none; white-space: nowrap;" title="Исключить сотрудника из расчета графика (приглушить строку)">
                            <input type="checkbox" class="exclude-row-checkbox" style="width: 13px; height: 13px; cursor: pointer;" ${CAN_EDIT ? '' : 'disabled'}>
                            <span>исключить</span>
                        </label>
                    ` : ''}
                </div>
            `;
            tr.appendChild(tdInfo);

            const rowChk = tdInfo.querySelector('.exclude-row-checkbox');
            if (rowChk) {
                const storageKey = `rtps_excluded_emp_${employee.id}_${currentYear}`;
                rowChk.checked = (localStorage.getItem(storageKey) === '1');
                rowChk.addEventListener('change', () => {
                    localStorage.setItem(storageKey, rowChk.checked ? '1' : '0');
                    applyQuittingFilter();
                });
            }

            const tdAllowed = document.createElement('td');
            tdAllowed.className = 'col-sticky-2';
            tdAllowed.style.width = '100px';
            tdAllowed.style.minWidth = '100px';
            tdAllowed.style.maxWidth = '100px';
            tdAllowed.innerHTML = `
                <div class="cell-input-wrapper" style="justify-content: center; height: 100%; display: flex; align-items: center;">
                    <input type="text" class="day-input allowed-days-input" value="${allowedVal}" placeholder="28" style="width: 80%; height: 40px; font-weight: bold; background: rgba(0,0,0,0.05); border-radius: 6px; color: var(--text-primary);" readonly title="Количество дней положенного отпуска (задается в Справочнике)">
                </div>
            `;
            tr.appendChild(tdAllowed);

            // Month cells (13 months)
            for (let m = 0; m < 13; m++) {
                const td = document.createElement('td');
                td.className = 'month-cell';
                td.dataset.month = m;
                td.innerHTML = `
                    <div class="cell-input-wrapper">
                        <div class="inputs-row">
                            <input type="text" class="day-input c-input" data-month="${m}" ${CAN_EDIT ? '' : 'readonly'}>
                            <input type="text" class="day-input po-input" data-month="${m}" ${CAN_EDIT ? '' : 'readonly'}>
                        </div>
                        <div class="day-result"></div>
                    </div>
                `;
                tr.appendChild(td);
            }

            tableBody.appendChild(tr);

            // Кнопка добавления доп. строки отпуска
            const addSubBtn = tdInfo.querySelector('.btn-add-subrow');
            if (addSubBtn) {
                addSubBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (!CAN_EDIT) return;
                    createSubRow(tr, true);
                });
            }

            // Заполнение отпусков сотрудника (с авто-размещением в доп. строки при пересечении месяцев)
            (employee.vacations || []).forEach(vac => {
                if (!vac || !vac.start || !vac.end) return;
                const sParts = String(vac.start).split('-');
                const eParts = String(vac.end).split('-');
                if (sParts.length < 3 || eParts.length < 3) return;

                const sYear = parseInt(sParts[0]);
                const sMonth = parseInt(sParts[1]) - 1;
                const startD = parseInt(sParts[2]);

                const eYear = parseInt(eParts[0]);
                const eMonth = parseInt(eParts[1]) - 1;
                const endD = parseInt(eParts[2]);

                let startM = (sYear === currentYear + 1 && sMonth === 0) ? 12 : sMonth;
                let endM = (eYear === currentYear + 1 && eMonth === 0) ? 12 : eMonth;

                const targetRow = findOrTargetRowForVacation(tr, startM, endM);
                const cInput = targetRow.querySelector(`.c-input[data-month="${startM}"]`);
                if (cInput) cInput.value = formatDayWithMonth(startD, startM);

                const poInput = targetRow.querySelector(`.po-input[data-month="${endM}"]`);
                if (poInput) poInput.value = formatDayWithMonth(endD, endM);
            });

            // Заполнение отпусков, перешедших с прошлого года (Январь)
            (employee.carried_over_vacations || []).forEach(cov => {
                if (!cov || !cov.start || !cov.end) return;
                const sParts = String(cov.start).split('-');
                const eParts = String(cov.end).split('-');
                if (sParts.length < 3 || eParts.length < 3) return;

                const janPrefix = `${currentYear}-01-`;
                const covStartD = String(cov.start).startsWith(janPrefix) ? parseInt(sParts[2]) : 1;
                const covEndD = String(cov.end).startsWith(janPrefix) ? parseInt(eParts[2]) : calendarDaysInMonths[0];

                const cInput = tr.querySelector('.c-input[data-month="0"]');
                const poInput = tr.querySelector('.po-input[data-month="0"]');

                if (cInput && poInput && (!cInput.value || (parseDayNumber(cInput.value) === covStartD && parseDayNumber(poInput.value) === covEndD))) {
                    cInput.value = String(cov.start).startsWith(janPrefix) ? formatDayWithMonth(covStartD, 0) : '';
                    poInput.value = formatDayWithMonth(covEndD, 0);
                    tr.dataset.carriedOverJan = "true";
                    tr.dataset.carriedOverStartD = covStartD;
                    tr.dataset.carriedOverEndD = covEndD;
                }
            });

            // Привязка обработчиков событий к основной строке сотрудника
            attachRowInputListeners(tr);

            // Расчет и отрисовка всех строк сотрудника (основной и дочерних)
            calculateRow(tr);
        });

        undoStack = [];
        redoStack = [];
        initialSavedSnapshot = JSON.stringify(captureTableState());
        updateUndoRedoButtons();

        // Summary Row 1: Всего положено отпусков
        const trSumAllowed = document.createElement('tr');
        trSumAllowed.className = 'summary-row allowed-summary-row';
        trSumAllowed.innerHTML = `
            <td class="col-sticky-1 summary-label"><strong>Всего положено:</strong></td>
            <td class="col-sticky-2 summary-value"><strong id="grandAllowedSum">0</strong></td>
            ${Array.from({length: 13}, (_, m) => `<td class="month-cell summary-month-allowed" id="monthAllowedSum_${m}">0</td>`).join('')}
        `;
        tableBody.appendChild(trSumAllowed);

        // Summary Row 2: Всего занесено отпусков (факт)
        const trSumFact = document.createElement('tr');
        trSumFact.className = 'summary-row fact-summary-row';
        trSumFact.innerHTML = `
            <td class="col-sticky-1 summary-label"><strong>Занесено (факт):</strong></td>
            <td class="col-sticky-2 summary-value"><strong id="grandFactSum">0</strong></td>
            ${Array.from({length: 13}, (_, m) => `<td class="month-cell summary-month-fact" id="monthFactSum_${m}">0</td>`).join('')}
        `;
        tableBody.appendChild(trSumFact);

        // Summary Row 3: Отклонение / превышение / недобор (%)
        const trSumDiff = document.createElement('tr');
        trSumDiff.className = 'summary-row diff-summary-row';
        trSumDiff.innerHTML = `
            <td class="col-sticky-1 summary-label"><strong>Отклонение (%):</strong></td>
            <td class="col-sticky-2 summary-value"><strong id="grandDiffPct">0%</strong></td>
            ${Array.from({length: 13}, (_, m) => `<td class="month-cell summary-month-diff" id="monthDiffPct_${m}">0%</td>`).join('')}
        `;
        tableBody.appendChild(trSumDiff);

        updateTotals();
        applyQuittingFilter();
        // Автоматическая подстановка реальных ФИО сотрудников из локального хранилища браузера
        if (typeof window.applyCustomLabels === 'function') {
            window.applyCustomLabels();
            setTimeout(window.applyCustomLabels, 20);
        }
    }

    // Расчет даты окончания отпуска с учетом нерабочих праздничных дней (ст. 120 ТК РФ)
    function calculateVacationEndDate(startM, startD, daysNeeded) {
        if (daysNeeded <= 0) daysNeeded = 1;
        let currentM = startM;
        let currentD = startD;
        let countedDays = 0;

        while (currentM < 13) {
            let daysInCurrentMonth = calendarDaysInMonths[currentM];
            let datesStr = (holidaysData[currentM] && holidaysData[currentM].dates) 
                ? holidaysData[currentM].dates 
                : (currentM === 12 ? '1, 2, 3, 4, 5, 6, 7, 8' : '');
            let hSet = parseHolidayDates(datesStr, daysInCurrentMonth);

            while (currentD <= daysInCurrentMonth) {
                // Нерабочие праздничные дни не включаются в дни отпуска
                if (!hSet.has(currentD)) {
                    countedDays++;
                    if (countedDays === daysNeeded) {
                        return { endMonth: currentM, endDay: currentD };
                    }
                }
                currentD++;
            }
            currentM++;
            currentD = 1;
        }

        return { endMonth: 12, endDay: calendarDaysInMonths[12] };
    }

    // Разбор отпусков из полей строки таблицы
    function parseVacationsFromRow(tr) {
        let currentStart = null;
        let currentStartMonth = null;
        let vacations = [];

        for (let m = 0; m < 13; m++) {
            const cInput = tr.querySelector(`.c-input[data-month="${m}"]`);
            const poInput = tr.querySelector(`.po-input[data-month="${m}"]`);
            if (!cInput || !poInput) continue;

            const cValStr = cInput.value.trim();
            const poValStr = poInput.value.trim();

            const c_val = parseDayNumber(cValStr);
            const po_val = parseDayNumber(poValStr);

            if (!isNaN(c_val) && !isNaN(po_val)) {
                if (currentStart !== null) {
                    vacations.push({ 
                        startMonth: currentStartMonth, 
                        startDay: currentStart, 
                        endMonth: currentStartMonth, 
                        endDay: calendarDaysInMonths[currentStartMonth] 
                    });
                }
                vacations.push({ startMonth: m, startDay: c_val, endMonth: m, endDay: po_val });
                currentStart = null;
                currentStartMonth = null;
            } else if (!isNaN(c_val)) {
                if (currentStart !== null) {
                    vacations.push({ 
                        startMonth: currentStartMonth, 
                        startDay: currentStart, 
                        endMonth: currentStartMonth, 
                        endDay: calendarDaysInMonths[currentStartMonth] 
                    });
                }
                currentStart = c_val;
                currentStartMonth = m;
            } else if (!isNaN(po_val)) {
                if (currentStart !== null) {
                    vacations.push({ startMonth: currentStartMonth, startDay: currentStart, endMonth: m, endDay: po_val });
                    currentStart = null;
                    currentStartMonth = null;
                } else {
                    vacations.push({ startMonth: m, startDay: 1, endMonth: m, endDay: po_val });
                }
            }
        }

        // Если ввели только начало, считаем до конца этого месяца
        if (currentStart !== null) {
            vacations.push({ 
                startMonth: currentStartMonth, 
                startDay: currentStart, 
                endMonth: currentStartMonth, 
                endDay: calendarDaysInMonths[currentStartMonth] 
            });
        }

        const isCarriedOverJan = tr.dataset.carriedOverJan === "true";
        const carriedStartD = parseInt(tr.dataset.carriedOverStartD);
        const carriedEndD = parseInt(tr.dataset.carriedOverEndD);

        vacations.forEach(vac => {
            if (isCarriedOverJan && vac.startMonth === 0 && vac.endMonth === 0) {
                if (!isNaN(carriedEndD) && vac.endDay === carriedEndD) {
                    vac.is_carried_over = true;
                }
            }
        });

        return vacations;
    }

    // Подсчет дней, уже использованных другими отпусками сотрудника во всех его строках
    function getOtherVacationsUsedDays(tr, excludeStartMonth) {
        const empId = tr.dataset.empId;
        const allEmpRows = Array.from(tableBody.querySelectorAll(`tr[data-emp-id="${empId}"]`));
        let used = 0;
        allEmpRows.forEach(r => {
            const vacations = parseVacationsFromRow(r);
            vacations.forEach(vac => {
                if (vac.is_carried_over) return;
                if (r === tr && vac.startMonth === excludeStartMonth) return;
                used += getWorkingVacationDays(vac.startMonth, vac.startDay, vac.endMonth, vac.endDay);
            });
        });
        return used;
    }

    // Очистка окончания отпуска при удалении даты начала
    function clearAssociatedVacationEnd(tr, startM) {
        const currentPo = tr.querySelector(`.po-input[data-month="${startM}"]`);
        if (currentPo) currentPo.value = '';

        for (let m = startM + 1; m < 13; m++) {
            const cInp = tr.querySelector(`.c-input[data-month="${m}"]`);
            const poInp = tr.querySelector(`.po-input[data-month="${m}"]`);
            if (cInp && cInp.value.trim() !== '') break;
            if (poInp && poInp.value.trim() !== '') {
                poInp.value = '';
                break;
            }
        }
    }

    // Автоматический расчет окончания отпуска и прорисовка
    function autoCompleteVacation(tr, startM, startD) {
        const empId = tr.dataset.empId;
        const allEmpRows = Array.from(tableBody.querySelectorAll(`tr[data-emp-id="${empId}"]`));
        const mainTr = allEmpRows.find(r => r.dataset.isSubrow !== "true") || tr;

        const allowedInp = mainTr.querySelector('.allowed-days-input');
        const allowedDays = allowedInp ? (parseInt(allowedInp.value) || 28) : 28;

        const otherUsedDays = getOtherVacationsUsedDays(tr, startM);
        const remainingDays = allowedDays - otherUsedDays;

        // По умолчанию берем остаток положенных дней, а если он исчерпан — 14 дней (или остаток квоты)
        let daysNeeded = remainingDays > 0 ? remainingDays : (allowedDays > 0 ? Math.min(allowedDays, 14) : 14);

        const endResult = calculateVacationEndDate(startM, startD, daysNeeded);
        const endM = endResult.endMonth;
        const endD = endResult.endDay;

        // Очищаем старые поля окончания в других месяцах для этого отрезка в текущей строке
        for (let m = startM; m < 13; m++) {
            if (m > startM) {
                const cInp = tr.querySelector(`.c-input[data-month="${m}"]`);
                if (cInp && cInp.value.trim() !== '') break;
            }
            if (m !== endM) {
                const poInp = tr.querySelector(`.po-input[data-month="${m}"]`);
                if (poInp && poInp.value.trim() !== '') {
                    poInp.value = '';
                }
            }
        }

        // Устанавливаем рассчитанную дату окончания с добавлением месяца
        const targetPo = tr.querySelector(`.po-input[data-month="${endM}"]`);
        if (targetPo) {
            targetPo.value = formatDayWithMonth(endD, endM);
        }

        calculateRow(tr);
    }

    function calculateRow(anyTr) {
        if (!anyTr || !anyTr.dataset.empId) return;

        const empId = anyTr.dataset.empId;
        const allEmpRows = Array.from(tableBody.querySelectorAll(`tr[data-emp-id="${empId}"]`));
        const mainTr = allEmpRows.find(r => r.dataset.isSubrow !== "true") || anyTr;

        let allowedStr = mainTr.querySelector('.allowed-days-input') ? mainTr.querySelector('.allowed-days-input').value : '';
        let allowedDays = allowedStr ? parseInt(allowedStr) : Infinity;

        // Сбор всех отпусков сотрудника по всем его строкам (основной и доп. строкам)
        let grandTotalDays = 0;
        const rowVacationsMap = new Map();
        let allVacationsList = [];

        allEmpRows.forEach(r => {
            // Очищаем предыдущие результаты, линии и бейджи в каждой строке
            r.querySelectorAll('.day-result').forEach(el => el.textContent = '');
            r.querySelectorAll('.vacation-line').forEach(el => el.remove());
            r.querySelectorAll('.total-days-badge').forEach(el => el.remove());
            r.querySelectorAll('.overflow-tag').forEach(el => el.remove());

            const vacs = parseVacationsFromRow(r);
            rowVacationsMap.set(r, vacs);
            vacs.forEach(vac => {
                if (!vac.is_carried_over) {
                    grandTotalDays += getWorkingVacationDays(vac.startMonth, vac.startDay, vac.endMonth, vac.endDay);
                }
                allVacationsList.push({ vac, row: r });
            });
        });

        let overflow = grandTotalDays > allowedDays ? grandTotalDays - allowedDays : 0;
        let isMatch = (grandTotalDays === allowedDays && allowedDays > 0 && allowedDays !== Infinity);

        let allowedInput = mainTr.querySelector('.allowed-days-input');
        if (allowedInput) {
            if (overflow > 0) {
                allowedInput.style.color = '#ef4444';
                allowedInput.style.textShadow = '0 0 8px rgba(239,68,68,0.5)';
            } else if (isMatch) {
                allowedInput.style.color = '#10b981';
                allowedInput.style.textShadow = '0 0 8px rgba(16,185,129,0.5)';
            } else {
                allowedInput.style.color = '';
                allowedInput.style.textShadow = '';
            }
        }

        // Отрисовка линий и бейджей в соответствующих строках
        allEmpRows.forEach(r => {
            const vacations = rowVacationsMap.get(r) || [];
            vacations.forEach(vac => {
                let totalDays = getWorkingVacationDays(vac.startMonth, vac.startDay, vac.endMonth, vac.endDay);

                // Отрисовка сегментов линии
                for (let m = vac.startMonth; m <= vac.endMonth; m++) {
                    let daysInM = calendarDaysInMonths[m];
                    let cellWrapper = r.querySelector(`.month-cell[data-month="${m}"] .cell-input-wrapper`);
                    if (!cellWrapper) continue;

                    if (vac.startMonth === vac.endMonth) {
                        let left = ((vac.startDay - 1) / daysInM) * 100;
                        let width = ((vac.endDay - vac.startDay + 1) / daysInM) * 100;
                        drawLine(cellWrapper, left, width, vac.is_carried_over);
                    } else if (m === vac.startMonth) {
                        let left = ((vac.startDay - 1) / daysInM) * 100;
                        let width = 100 - left;
                        drawLine(cellWrapper, left, width, vac.is_carried_over);
                    } else if (m === vac.endMonth) {
                        let width = (vac.endDay / daysInM) * 100;
                        drawLine(cellWrapper, 0, width, vac.is_carried_over);
                    } else {
                        drawLine(cellWrapper, 0, 100, vac.is_carried_over);
                    }
                }

                // Центральная точка для бейджа количества дней
                let centerM, centerLeft;
                if (vac.startMonth === vac.endMonth) {
                    centerM = vac.startMonth;
                    centerLeft = 50;
                } else {
                    let centerPoint = (vac.startMonth + vac.endMonth + 1) / 2;
                    centerM = Math.floor(centerPoint);
                    centerLeft = (centerPoint - centerM) * 100;
                }

                let badgeText = totalDays;
                let overflowClass = '';
                if (vac.is_carried_over) {
                    overflowClass = 'badge-carried-over';
                } else if (overflow > 0) {
                    overflowClass = 'badge-overflow';
                } else if (isMatch) {
                    overflowClass = 'badge-success';
                }

                let centerCell = r.querySelector(`.month-cell[data-month="${centerM}"] .cell-input-wrapper`);
                if (centerCell) {
                    centerCell.insertAdjacentHTML('beforeend', `<div class="total-days-badge ${overflowClass}" style="left: ${centerLeft}%;">${badgeText}</div>`);
                }
            });
        });

        // Плашка «перебор +N» у последнего отпуска сотрудника
        if (overflow > 0 && allVacationsList.length > 0) {
            const lastItem = allVacationsList[allVacationsList.length - 1];
            const vac = lastItem.vac;
            const r = lastItem.row;
            let targetMonth = vac.endMonth < 12 ? (vac.endMonth + 1) : 12;
            let targetCell = r.querySelector(`.month-cell[data-month="${targetMonth}"] .cell-input-wrapper`);
            if (targetCell) {
                let posStyle = vac.endMonth < 12 ? 'left: 6px;' : 'right: 6px;';
                targetCell.insertAdjacentHTML('beforeend', `<div class="overflow-tag" style="${posStyle}">перебор +${overflow}</div>`);
            }
        }

        // Подсветка перенесенного с прошлого года отпуска в mainTr
        const cInp0 = mainTr.querySelector('.c-input[data-month="0"]');
        const poInp0 = mainTr.querySelector('.po-input[data-month="0"]');
        const hasCarriedOver = allVacationsList.some(item => item.vac.is_carried_over);
        if (cInp0 && poInp0) {
            if (hasCarriedOver) {
                cInp0.classList.add('carried-over-input');
                poInp0.classList.add('carried-over-input');
            } else {
                cInp0.classList.remove('carried-over-input');
                poInp0.classList.remove('carried-over-input');
            }
        }

        updateTotals();
    }

    function updateTotals() {
        let allowedSum = 0;
        let factSum = 0;
        const monthFactSums = Array(13).fill(0);

        const empRows = tableBody.querySelectorAll('tr[data-emp-id]');
        empRows.forEach(tr => {
            if (tr.classList.contains('row-excluded') || tr.style.display === 'none') {
                return;
            }
            const allowedInp = tr.querySelector('.allowed-days-input');
            if (allowedInp) {
                allowedSum += (parseInt(allowedInp.value) || 0);
            }

            const vacations = parseVacationsFromRow(tr);
            vacations.forEach(vac => {
                // Учитываем или исключаем перенесенные с прошлого года отпуска из расчетов итогов "Занесено (факт)" по переключателю
                const includeCarriedFact = toggleCarriedOverFact && toggleCarriedOverFact.checked;
                if (!vac.is_carried_over || includeCarriedFact) {
                    let empVacDays = getWorkingVacationDays(vac.startMonth, vac.startDay, vac.endMonth, vac.endDay);
                    factSum += empVacDays;

                    for (let m = vac.startMonth; m <= vac.endMonth; m++) {
                        let s = (m === vac.startMonth) ? vac.startDay : 1;
                        let e = (m === vac.endMonth) ? vac.endDay : calendarDaysInMonths[m];
                        monthFactSums[m] += getWorkingVacationDays(m, s, m, e);
                    }
                }
            });
        });

        const allowedEl = document.getElementById('grandAllowedSum');
        if (allowedEl) allowedEl.textContent = allowedSum;

        const factEl = document.getElementById('grandFactSum');
        if (factEl) factEl.textContent = factSum;

        const grandDiffEl = document.getElementById('grandDiffPct');
        if (grandDiffEl) {
            const grandDiff = factSum - allowedSum;
            if (allowedSum > 0) {
                const grandPct = Math.round((grandDiff / allowedSum) * 100);
                const sign = grandPct > 0 ? '+' : '';
                grandDiffEl.textContent = `${sign}${grandPct}%`;
                grandDiffEl.className = grandPct > 0 ? 'diff-excess' : (grandPct < 0 ? 'diff-shortage' : 'diff-exact');
            } else {
                grandDiffEl.textContent = '0%';
                grandDiffEl.className = 'diff-exact';
            }
        }

        // Total working days in main year (first 12 months)
        const totalYearWorkingDays = daysInMonths.slice(0, 12).reduce((a, b) => a + b, 0) || 365;

        for (let m = 0; m < 13; m++) {
            const mWorkingDays = daysInMonths[m] || 30;
            const mAllowedCalc = Math.round((allowedSum / totalYearWorkingDays) * mWorkingDays);
            const mFact = monthFactSums[m];
            
            const mAllowedEl = document.getElementById(`monthAllowedSum_${m}`);
            if (mAllowedEl) mAllowedEl.textContent = mAllowedCalc;

            const mFactEl = document.getElementById(`monthFactSum_${m}`);
            if (mFactEl) mFactEl.textContent = mFact;

            const mDiffEl = document.getElementById(`monthDiffPct_${m}`);
            if (mDiffEl) {
                const mDiff = mFact - mAllowedCalc;
                if (mAllowedCalc > 0) {
                    const mPct = Math.round((mDiff / mAllowedCalc) * 100);
                    const sign = mPct > 0 ? '+' : '';
                    mDiffEl.textContent = `${sign}${mPct}%`;
                    mDiffEl.className = 'month-cell summary-month-diff ' + (mPct > 0 ? 'diff-excess' : (mPct < 0 ? 'diff-shortage' : 'diff-exact'));
                } else if (mFact > 0) {
                    mDiffEl.textContent = '+100%';
                    mDiffEl.className = 'month-cell summary-month-diff diff-excess';
                } else {
                    mDiffEl.textContent = '0%';
                    mDiffEl.className = 'month-cell summary-month-diff diff-exact';
                }
            }
        }
        updateUndoRedoButtons();
    }

    function drawLine(wrapper, leftPct, widthPct, isCarried = false) {
        const extraClass = isCarried ? ' vacation-line-carried' : '';
        wrapper.insertAdjacentHTML('beforeend', `<div class="vacation-line${extraClass}" style="left: ${leftPct}%; width: ${widthPct}%;"></div>`);
    }

    // Save functionality
    async function saveScheduleData(forceSave = false) {
        saveBtn.textContent = 'Сохранение...';
        
        const rows = document.querySelectorAll('#tableBody tr[data-emp-id]:not([data-is-subrow="true"])');
        rows.forEach(tr => {
            const empId = parseInt(tr.dataset.empId);
            const subRows = Array.from(document.querySelectorAll(`#tableBody tr[data-emp-id="${empId}"][data-is-subrow="true"]`));
            const allRows = [tr, ...subRows];
            const empTab = tr.dataset.empTab || '';
            const empName = tr.dataset.empName || '';
            const employee = (typeof findEmp === 'function' ? findEmp({ tab_num: empTab, name: empName }) : null) || allData.find(e => e.id === empId);
            
            if (employee) {
                const allowedInput = tr.querySelector('.allowed-days-input');
                if (allowedInput) {
                    employee.allowedDays = parseInt(allowedInput.value) || 0;
                }

                let parsedVacations = [];
                allRows.forEach(r => {
                    parsedVacations.push(...parseVacationsFromRow(r));
                });

                // Исключаем отпуска, перенесенные с прошлого года (Январь)
                const isCarriedOverJan = tr.dataset.carriedOverJan === "true";
                const carriedStartD = parseInt(tr.dataset.carriedOverStartD);
                const carriedEndD = parseInt(tr.dataset.carriedOverEndD);

                parsedVacations = parsedVacations.filter(vac => {
                    if (isCarriedOverJan && vac.startMonth === 0 && vac.endMonth === 0 && vac.startDay === carriedStartD && vac.endDay === carriedEndD) {
                        return false;
                    }
                    return true;
                });

                employee.vacations = parsedVacations.map(vac => {
                    let sYear = vac.startMonth === 12 ? (currentYear + 1) : currentYear;
                    let realSMonth = vac.startMonth === 12 ? 1 : (vac.startMonth + 1);
                    let sDay = String(vac.startDay).padStart(2, '0');
                    let sMonth = String(realSMonth).padStart(2, '0');
                    let start = `${sYear}-${sMonth}-${sDay}`;

                    let eYear = vac.endMonth === 12 ? (currentYear + 1) : currentYear;
                    let realEMonth = vac.endMonth === 12 ? 1 : (vac.endMonth + 1);
                    let eDay = String(vac.endDay).padStart(2, '0');
                    let eMonth = String(realEMonth).padStart(2, '0');
                    let end = `${eYear}-${eMonth}-${eDay}`;

                    let totalDays = getWorkingVacationDays(vac.startMonth, vac.startDay, vac.endMonth, vac.endDay);

                    return { start, end, days: totalDays };
                });
            }
        });

        const saveHeaders = { 'Content-Type': 'application/json' };
        if (currentStateVersion !== null && currentStateVersion !== undefined) {
            saveHeaders['X-Expected-Version'] = String(currentStateVersion);
        }
        if (forceSave) {
            saveHeaders['X-Force-Save'] = '1';
        }
        const res = await fetch(`${APP_PREFIX}/api/vacations?year=${currentYear}`, {
            method: 'POST',
            headers: saveHeaders,
            body: JSON.stringify(allData)
        });
        if (res.status === 409) {
            let conflictData = {};
            try { conflictData = await res.json(); } catch {}
            const who = conflictData.updated_by || 'другой пользователь';
            const when = conflictData.updated_at ? ` (${conflictData.updated_at})` : '';
            saveBtn.textContent = 'Сохранить';
            const overwrite = confirm(
                `Внимание! График отпусков за ${currentYear} г. был изменён пользователем ${who}${when} пока вы редактировали таблицу.\n\n` +
                `Нажмите «ОК», чтобы перезаписать его изменения своими, или «Отмена», чтобы обновить страницу.`
            );
            if (overwrite) {
                return await saveScheduleData(true);
            }
            return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const newVerHdr = res.headers.get('X-State-Version');
        if (newVerHdr !== null) currentStateVersion = newVerHdr;
        saveBtn.textContent = 'Сохранено!';
        undoStack = [];
        redoStack = [];
        initialSavedSnapshot = JSON.stringify(captureTableState());
        updateUndoRedoButtons();
        setTimeout(() => {
            saveBtn.textContent = 'Сохранить';
        }, 2000);
    }

    saveBtn.addEventListener('click', async () => {
        try {
            await saveScheduleData();
        } catch (err) {
            saveBtn.textContent = 'Ошибка';
            setTimeout(() => {
                saveBtn.textContent = 'Сохранить';
            }, 3000);
            console.error(err);
        }
    });

    // Поиск и определение реальных данных сотрудника из локального хранилища браузера
    function resolveEmployeePrivateData(empId, empTab, empName, domName, domPos) {
        let resolvedName = domName || empName || '';
        let resolvedFullName = domName || empName || '';
        let resolvedPos = domPos || '';
        let resolvedTab = empTab || '';

        // Проверяем, является ли переданное имя из DOM уже реальным ФИО (не плейсхолдером)
        const isDomReal = domName && !domName.startsWith('Работник') && !domName.startsWith('Сотрудник') && !domName.startsWith('ID_') && !/^\d+$/.test(domName.trim());

        // Определение числового номера сотрудника (1, 2, ...)
        let num = null;
        const candidates = [empTab, empName, domName, String(empId)];
        for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            if (!c) continue;
            const clean = String(c).replace(/ID_/gi, '').replace(/[^\d]/g, '').trim();
            if (clean) {
                const parsed = parseInt(clean, 10);
                if (!isNaN(parsed) && parsed > 0 && parsed < 1000) {
                    num = parsed;
                    break;
                }
            }
        }
        if (num === null && typeof empId === 'number') num = empId;

        // 1. Поиск в детальном массиве rtps_employees_full_dict (только если в DOM нет реального имени)
        try {
            const rawFull = localStorage.getItem('rtps_employees_full_dict');
            if (rawFull) {
                const arr = JSON.parse(rawFull);
                if (Array.isArray(arr) && arr.length > 0) {
                    let found = null;
                    if (num !== null) {
                        found = arr.find((rec, idx) => {
                            const recNum = parseInt(String(rec.id || '').replace(/[^\d]/g, ''), 10);
                            return recNum === num || (idx + 1) === num;
                        });
                    }
                    if (!found && empTab) {
                        found = arr.find(rec => rec.id === empTab || rec.tab === empTab || rec.tab_num === empTab);
                    }
                    if (found) {
                        const candFio = found.fullFio || found.full_name || found.fio || found.name || found.shortFio || '';
                        if (candFio && !/^\d+$/.test(String(candFio).trim())) {
                            if (!isDomReal) {
                                resolvedName = String(candFio).trim();
                                resolvedFullName = String(found.fullFio || found.full_name || candFio).trim();
                            }
                        }
                        if (found.pos || found.position) {
                            resolvedPos = String(found.pos || found.position).trim();
                        }
                        if (found.tab || found.tab_num) {
                            resolvedTab = String(found.tab || found.tab_num).trim();
                        }
                    }
                }
            }
        } catch (e) {}

        // 2. Поиск в словаре замен rtps_emp_dict
        try {
            const rawDict = localStorage.getItem('rtps_emp_dict');
            if (rawDict) {
                const map = JSON.parse(rawDict);
                if (map && typeof map === 'object' && num !== null) {
                    const pNum = (num < 10 ? '00' : (num < 100 ? '0' : '')) + num;
                    const nameCand = map["СотрудникПолн №" + num] || map["Сотрудник №" + num] || map["Работник №" + num] || map["Сотрудник №" + pNum] || map["Работник №" + pNum];
                    if (nameCand && !/^\d+$/.test(String(nameCand).trim())) {
                        if (!isDomReal) {
                            resolvedName = String(nameCand).trim();
                            resolvedFullName = String(map["СотрудникПолн №" + num] || map["Сотрудник №" + num] || nameCand).trim();
                        }
                    }
                    const posCand = map["Должность №" + num] || map["Должность №" + pNum];
                    if (posCand) resolvedPos = String(posCand).trim();
                    const tabCand = map["ID_" + pNum] || map["ID_" + num];
                    if (tabCand) resolvedTab = String(tabCand).trim();
                }
            }
        } catch (e) {}

        // 3. Защита от попадания численных табельных номеров или анонимных меток в ФИО
        const isInvalid = !resolvedName || /^\d+$/.test(String(resolvedName).trim()) || String(resolvedName).startsWith('Работник №') || String(resolvedName).startsWith('ID_');
        if (isInvalid) {
            const pairs = typeof getEmpReplacementPairs === 'function' ? getEmpReplacementPairs() : [];
            for (let i = 0; i < pairs.length; i++) {
                const p = pairs[i];
                if (num !== null && (p.from === ("Работник №" + num) || p.from === ("Сотрудник №" + num) || p.from === ("СотрудникПолн №" + num))) {
                    if (p.to && !/^\d+$/.test(p.to.trim())) {
                        resolvedName = p.to.trim();
                        resolvedFullName = p.to.trim();
                        break;
                    }
                }
            }
        }

        return {
            name: resolvedName,
            full_name: resolvedFullName || resolvedName,
            position: resolvedPos,
            tab_num: resolvedTab
        };
    }

    // Сбор данных текущего графика из таблицы на странице для выгрузки в Excel
    function captureScheduleExportData() {
        const rows = document.querySelectorAll('#tableBody tr[data-emp-id]:not([data-is-subrow="true"])');
        const items = [];
        const hideQuitting = Boolean(toggleQuitting && toggleQuitting.checked);

        rows.forEach((tr, index) => {
            // Пропускаем скрытые по фильтру строки увольняемых и индивидуально исключенные
            const isQuitting = tr.dataset.isQuitting === "true";
            const rowChk = tr.querySelector('.exclude-row-checkbox');
            const rowExcluded = Boolean(rowChk && rowChk.checked);

            // Пропускаем скрытые по фильтру строки увольняемых с чекбоксом и исключенные строки
            if (tr.style.display === 'none' || (hideQuitting && rowExcluded) || tr.classList.contains('row-excluded')) return;

            const empId = parseInt(tr.dataset.empId) || (index + 1);
            const empTab = tr.dataset.empTab || '';
            const empName = tr.dataset.empName || '';
            const nameSpan = tr.querySelector('.employee-name span');
            const posDiv = tr.querySelector('.employee-pos');
            const allowedInp = tr.querySelector('.allowed-days-input');

            const employee = (typeof findEmp === 'function' ? findEmp({ tab_num: empTab, name: empName }) : null) || allData.find(e => e.id === empId);

            const allowedVal = allowedInp ? (parseInt(allowedInp.value) || 28) : 28;

            // Справочник замен из localStorage для разанонимизации в браузере
            const repPairs = typeof getEmpReplacementPairs === 'function' ? getEmpReplacementPairs() : [];

            // Определяем отображаемое ФИО и должность из DOM таблицы
            let displayName = (nameSpan ? nameSpan.textContent.trim() : '') || empName || (employee ? (employee.name || employee.full_name) : '');
            let displayPos = (posDiv ? posDiv.textContent.trim() : '') || (employee ? employee.position : '');
            let displayTab = (employee ? employee.tab_num : '') || empTab;

            // Если применены локальные замены из localStorage
            for (let p = 0; p < repPairs.length; p++) {
                if (displayName && displayName.indexOf(repPairs[p].from) !== -1) {
                    displayName = displayName.split(repPairs[p].from).join(repPairs[p].to);
                }
                if (displayPos && displayPos.indexOf(repPairs[p].from) !== -1) {
                    displayPos = displayPos.split(repPairs[p].from).join(repPairs[p].to);
                }
                if (displayTab && displayTab.indexOf(repPairs[p].from) !== -1) {
                    displayTab = displayTab.split(repPairs[p].from).join(repPairs[p].to);
                }
            }

            // Надежное извлечение реальных персональных данных из localStorage браузера
            const privData = resolveEmployeePrivateData(empId, empTab, empName, displayName, displayPos);
            displayName = privData.name || displayName;
            const displayFullName = privData.full_name || displayName;
            displayPos = privData.position || displayPos;
            displayTab = privData.tab_num || displayTab;

            // Сбор значений месяцев с и по
            const monthsData = [];
            for (let m = 0; m < 13; m++) {
                const cInp = tr.querySelector(`.c-input[data-month="${m}"]`);
                const poInp = tr.querySelector(`.po-input[data-month="${m}"]`);
                const cVal = cInp && cInp.value.trim() !== '' ? parseDayNumber(cInp.value.trim()) : null;
                const poVal = poInp && poInp.value.trim() !== '' ? parseDayNumber(poInp.value.trim()) : null;
                monthsData.push({
                    month: m,
                    c: (!isNaN(cVal) && cVal > 0) ? cVal : null,
                    po: (!isNaN(poVal) && poVal > 0) ? poVal : null
                });
            }

            // Разбор отпусков из всех строк сотрудника (основной и дочерних)
            const subRows = Array.from(document.querySelectorAll(`#tableBody tr[data-emp-id="${empId}"][data-is-subrow="true"]`));
            const allRows = [tr, ...subRows];
            const parsedVacations = [];
            allRows.forEach(r => {
                parsedVacations.push(...parseVacationsFromRow(r));
            });
            const vacationsList = [];
            const carriedList = [];

            parsedVacations.forEach(vac => {
                const totalDays = getWorkingVacationDays(vac.startMonth, vac.startDay, vac.endMonth, vac.endDay);
                const sYear = vac.startMonth === 12 ? (currentYear + 1) : currentYear;
                const realSMonth = vac.startMonth === 12 ? 1 : (vac.startMonth + 1);
                const sDay = String(vac.startDay).padStart(2, '0');
                const sMonth = String(realSMonth).padStart(2, '0');
                const startIso = `${sYear}-${sMonth}-${sDay}`;

                const eYear = vac.endMonth === 12 ? (currentYear + 1) : currentYear;
                const realEMonth = vac.endMonth === 12 ? 1 : (vac.endMonth + 1);
                const eDay = String(vac.endDay).padStart(2, '0');
                const eMonth = String(realEMonth).padStart(2, '0');
                const endIso = `${eYear}-${eMonth}-${eDay}`;

                const vacObj = {
                    start: startIso,
                    end: endIso,
                    startMonth: vac.startMonth,
                    startDay: vac.startDay,
                    endMonth: vac.endMonth,
                    endDay: vac.endDay,
                    days: totalDays,
                    is_carried_over: Boolean(vac.is_carried_over)
                };

                if (vac.is_carried_over) {
                    carriedList.push(vacObj);
                } else {
                    vacationsList.push(vacObj);
                }
            });

            items.push({
                id: empId,
                tab_num: displayTab,
                name: displayName,
                full_name: displayFullName,
                position: displayPos,
                vacation_days: allowedVal,
                months_data: monthsData,
                vacations: vacationsList,
                carried_over_vacations: carriedList,
                is_quitting: isQuitting,
                is_excluded: rowExcluded
            });
        });

        return items;
    }

    // Выгрузка текущего графика отпусков в Excel
    const exportScheduleBtn = document.getElementById('exportScheduleBtn');
    if (exportScheduleBtn) {
        exportScheduleBtn.addEventListener('click', async () => {
            try {
                exportScheduleBtn.textContent = '⏳ Выгрузка...';
                exportScheduleBtn.disabled = true;

                const exportItems = captureScheduleExportData();
                const payload = {
                    year: currentYear,
                    hide_quitting: Boolean(toggleQuitting && toggleQuitting.checked),
                    include_carried: Boolean(toggleCarriedOverFact && toggleCarriedOverFact.checked),
                    items: exportItems
                };

                // Разанонимизация и сохранение файла Excel в браузере через JSZip / SheetJS
                await downloadAndUnAnonymizeExcel(
                    `${APP_PREFIX}/api/vacations/schedule/export?year=${currentYear}`,
                    `grafik_otpuskov_${currentYear}.xlsx`,
                    {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    }
                );
            } catch (err) {
                console.error('Ошибка экспорта графика в Excel:', err);
                alert('Не удалось выгрузить график в Excel: ' + (err.message || err));
            } finally {
                exportScheduleBtn.textContent = 'Экспорт в Excel';
                exportScheduleBtn.disabled = false;
            }
        });
    }

    // Excel-like keyboard navigation
    tableBody.addEventListener('keydown', (e) => {
        if (!e.target.classList.contains('day-input')) return;

        const currentInput = e.target;
        const tr = currentInput.closest('tr');
        if (!tr) return;

        const inputsInRow = Array.from(tr.querySelectorAll('.day-input'));
        const colIndex = inputsInRow.indexOf(currentInput);
        
        const rows = Array.from(tableBody.querySelectorAll('tr[data-emp-id]'));
        const rowIndex = rows.indexOf(tr);

        let nextInput = null;

        if (e.key === 'ArrowRight') {
            if (colIndex < inputsInRow.length - 1) {
                nextInput = inputsInRow[colIndex + 1];
            }
        } else if (e.key === 'ArrowLeft') {
            if (colIndex > 0) {
                nextInput = inputsInRow[colIndex - 1];
            }
        } else if (e.key === 'ArrowDown') {
            if (rowIndex >= 0 && rowIndex < rows.length - 1) {
                nextInput = rows[rowIndex + 1].querySelectorAll('.day-input')[colIndex];
            }
        } else if (e.key === 'ArrowUp') {
            if (rowIndex > 0) {
                nextInput = rows[rowIndex - 1].querySelectorAll('.day-input')[colIndex];
            }
        }

        if (nextInput) {
            e.preventDefault();
            nextInput.focus();
            nextInput.select();
        }
    });

    // Tabs Switcher & Archive Management
    const tabCurrentBtn = document.getElementById('tabCurrentBtn');
    const tabArchiveBtn = document.getElementById('tabArchiveBtn');
    const panelCurrent = document.getElementById('panelCurrent');
    const panelArchive = document.getElementById('panelArchive');
    const badgeToggleLabel = document.getElementById('badgeToggleLabel');

    let archiveData = [];
    let selectedArchiveIndex = -1;

    if (tabCurrentBtn && tabArchiveBtn) {
        tabCurrentBtn.addEventListener('click', () => {
            tabCurrentBtn.classList.add('active');
            tabArchiveBtn.classList.remove('active');
            panelCurrent.style.display = 'block';
            panelArchive.style.display = 'none';
            const scheduleActions = document.getElementById('scheduleActions');
            if (scheduleActions) scheduleActions.style.display = '';
            if (badgeToggleLabel) badgeToggleLabel.style.display = '';
            if (holidaysBtn) holidaysBtn.style.display = '';
            if (saveBtn) saveBtn.style.display = CAN_EDIT ? '' : 'none';

            // При переключении на годовой график перезагружаем данные с сервера
            if (typeof loadYearData === 'function' && typeof currentYear !== 'undefined') {
                loadYearData(currentYear);
            }
        });

        tabArchiveBtn.addEventListener('click', () => {
            checkUnsavedBeforeLeave(() => {
                tabArchiveBtn.classList.add('active');
                tabCurrentBtn.classList.remove('active');
                panelCurrent.style.display = 'none';
                panelArchive.style.display = 'block';
                const scheduleActions = document.getElementById('scheduleActions');
                if (scheduleActions) scheduleActions.style.display = 'none';
                if (badgeToggleLabel) badgeToggleLabel.style.display = 'none';
                if (holidaysBtn) holidaysBtn.style.display = 'none';
                if (saveBtn) saveBtn.style.display = 'none';

                loadArchive();
            }, 'Есть несохранённые изменения в графике. Сохранить их перед переходом в архив?');
        });
    }

    const archiveTableBody = document.getElementById('archiveTableBody');
    const addArchiveRowBtn = document.getElementById('addArchiveRowBtn');
    const deleteArchiveRowBtn = document.getElementById('deleteArchiveRowBtn');
    const saveArchiveBtn = document.getElementById('saveArchiveBtn');

    function loadArchive() {
        fetch(`${APP_PREFIX}/api/vacations/archive`)
            .then(res => res.json())
            .then(data => {
                archiveData = data;
                if (archiveData.length === 0) {
                    archiveData = [{
                        y: 2025,
                        tab_num: '',
                        name: '',
                        start_date: '',
                        end_date: '',
                        days: 14,
                        note: ''
                    }];
                }
                renderArchiveTable();
            })
            .catch(err => console.error('Error loading archive:', err));
    }

    function renderArchiveTable() {
        if (!archiveTableBody) return;
        archiveTableBody.innerHTML = '';

        if (!CAN_EDIT) {
            if (addArchiveRowBtn) addArchiveRowBtn.style.display = 'none';
            if (deleteArchiveRowBtn) deleteArchiveRowBtn.style.display = 'none';
            if (saveArchiveBtn) saveArchiveBtn.style.display = 'none';
            const importArchiveBtn = document.getElementById('importArchiveBtn');
            if (importArchiveBtn) importArchiveBtn.style.display = 'none';
        }

        const disAttr = CAN_EDIT ? '' : 'disabled';
        // Формируем список сотрудников для подсказки с реальными ФИО (если есть словарь разанонимизации)
        const resolvedEmps = allData.map(e => {
            const priv = (typeof resolveEmployeePrivateData === 'function')
                ? resolveEmployeePrivateData(e.id, e.tab_num, e.name, e.full_name || e.name, e.position)
                : { name: e.name };
            return { realName: priv.name || e.name || '', tab_num: e.tab_num || '' };
        });
        const empOptions = resolvedEmps.map(e => `<option value="${escapeHtml(e.realName)}" data-tab="${escapeHtml(e.tab_num)}">${escapeHtml(e.realName)}</option>`).join('');

        archiveData.forEach((row, index) => {
            const tr = document.createElement('tr');
            if (selectedArchiveIndex === index) {
                tr.classList.add('selected-row');
            }

            tr.addEventListener('click', () => {
                // Переключаем выделение строки без перерисовки таблицы, чтобы не сбивать фокус и ввод в input
                selectedArchiveIndex = index;
                archiveTableBody.querySelectorAll('tr.selected-row').forEach(el => el.classList.remove('selected-row'));
                tr.classList.add('selected-row');
            });

            tr.innerHTML = `
                <td style="text-align:center; font-weight:bold; color:var(--muted);">${index + 1}</td>
                <td><input type="number" class="archive-input archive-year" value="${row.y || 2025}" style="text-align:center;" ${disAttr}></td>
                <td>
                    <input type="text" class="archive-input archive-name" value="${escapeHtml(row.name || '')}" list="archiveEmpList_${index}" placeholder="ФИО сотрудника" ${disAttr}>
                    <datalist id="archiveEmpList_${index}">
                        ${empOptions}
                    </datalist>
                </td>
                <td><input type="text" class="archive-input archive-tab" value="${escapeHtml(row.tab_num || '')}" placeholder="Таб. №" ${disAttr}></td>
                <td><input type="date" class="archive-input archive-start" value="${row.start_date || ''}" ${disAttr}></td>
                <td><input type="date" class="archive-input archive-end" value="${row.end_date || ''}" ${disAttr}></td>
                <td><input type="number" class="archive-input archive-days" value="${row.days || 0}" style="text-align:center;" ${disAttr}></td>
                <td><input type="text" class="archive-input archive-note" value="${escapeHtml(row.note || '')}" placeholder="Примечание" ${disAttr}></td>
            `;

            const yearInp = tr.querySelector('.archive-year');
            const startInp = tr.querySelector('.archive-start');
            const endInp = tr.querySelector('.archive-end');
            const daysInp = tr.querySelector('.archive-days');
            const nameInp = tr.querySelector('.archive-name');
            const tabInp = tr.querySelector('.archive-tab');
            const noteInp = tr.querySelector('.archive-note');

            const calcDays = () => {
                row.start_date = startInp.value;
                row.end_date = endInp.value;
                if (startInp.value && endInp.value) {
                    const s = new Date(startInp.value);
                    const e = new Date(endInp.value);
                    if (s <= e) {
                        const diffTime = Math.abs(e - s);
                        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
                        daysInp.value = diffDays;
                        row.days = diffDays;
                    }
                }
            };

            yearInp.addEventListener('change', () => { row.y = parseInt(yearInp.value) || 2025; });
            startInp.addEventListener('change', calcDays);
            endInp.addEventListener('change', calcDays);
            daysInp.addEventListener('change', () => { row.days = parseInt(daysInp.value) || 0; });
            tabInp.addEventListener('input', () => { row.tab_num = tabInp.value.trim(); });
            noteInp.addEventListener('input', () => { row.note = noteInp.value.trim(); });

            nameInp.addEventListener('change', (e) => {
                const val = e.target.value;
                row.name = val.trim();
                const match = resolvedEmps.find(x => isSamePersonFio(x.realName, val));
                if (match && match.tab_num) {
                    tabInp.value = match.tab_num;
                    row.tab_num = match.tab_num;
                }
            });

            archiveTableBody.appendChild(tr);
        });

        // Обновляем список лет в фильтре и применяем текущий фильтр
        populateArchiveYearFilter();
        applyArchiveFilters();
    }

    // ─── Фильтры архива ───────────────────────────────────────────────────────

    /**
     * Заполняет выпадающий список лет из текущих данных archiveData.
     * Сохраняет ранее выбранное значение если оно ещё есть.
     */
    function populateArchiveYearFilter() {
        const sel = document.getElementById('archiveYearFilter');
        if (!sel) return;
        const current = sel.value;
        // Собираем уникальные годы, сортируем по убыванию
        const years = [...new Set(archiveData.map(r => r.y).filter(Boolean))].sort((a, b) => b - a);
        sel.innerHTML = '<option value="">Все</option>';
        years.forEach(y => {
            const opt = document.createElement('option');
            opt.value = y;
            opt.textContent = y;
            sel.appendChild(opt);
        });
        // Восстанавливаем выбор если год ещё есть в списке
        if (current && years.includes(Number(current))) {
            sel.value = current;
        }
    }

    /**
     * Применяет фильтры к строкам таблицы архива (скрывает/показывает tr).
     * Не затрагивает archiveData — данные остаются полными.
     */
    function applyArchiveFilters() {
        const yearVal = (document.getElementById('archiveYearFilter')?.value || '').trim();
        const nameVal = (document.getElementById('archiveNameFilter')?.value || '').trim().toLowerCase();
        const rows = document.querySelectorAll('#archiveTableBody tr');
        let visible = 0;
        rows.forEach(tr => {
            const yearInp = tr.querySelector('.archive-year');
            const nameInp = tr.querySelector('.archive-name');
            const rowYear = yearInp ? yearInp.value.trim() : '';
            const rowName = nameInp ? nameInp.value.trim().toLowerCase() : '';
            const yearOk = !yearVal || rowYear === yearVal;
            const nameOk = !nameVal || rowName.includes(nameVal);
            const show = yearOk && nameOk;
            tr.style.display = show ? '' : 'none';
            if (show) visible++;
        });
        // Показываем счётчик отфильтрованных строк
        const counter = document.getElementById('archiveFilterCount');
        if (counter) {
            if (yearVal || nameVal) {
                counter.textContent = `Показано: ${visible} из ${archiveData.length}`;
            } else {
                counter.textContent = '';
            }
        }
    }

    /** Сбрасывает оба фильтра и показывает все строки. */
    function clearArchiveFilters() {
        const yearSel = document.getElementById('archiveYearFilter');
        const nameInp = document.getElementById('archiveNameFilter');
        if (yearSel) yearSel.value = '';
        if (nameInp) nameInp.value = '';
        applyArchiveFilters();
    }

    // Делаем функции глобальными чтобы onclick в HTML работал
    window.applyArchiveFilters = applyArchiveFilters;
    window.clearArchiveFilters = clearArchiveFilters;

    // ─────────────────────────────────────────────────────────────────────────

    function syncArchiveDataFromDOM() {
        if (!archiveTableBody) return;
        const rows = archiveTableBody.querySelectorAll('tr');
        archiveData = Array.from(rows).map(tr => {
            return {
                y: parseInt(tr.querySelector('.archive-year').value) || 2025,
                name: tr.querySelector('.archive-name').value.trim(),
                tab_num: tr.querySelector('.archive-tab').value.trim(),
                start_date: tr.querySelector('.archive-start').value,
                end_date: tr.querySelector('.archive-end').value,
                days: parseInt(tr.querySelector('.archive-days').value) || 0,
                note: tr.querySelector('.archive-note').value.trim()
            };
        });
    }

    if (addArchiveRowBtn) {
        addArchiveRowBtn.addEventListener('click', () => {
            syncArchiveDataFromDOM();
            archiveData.push({
                y: 2025,
                tab_num: '',
                name: '',
                start_date: '',
                end_date: '',
                days: 14,
                note: ''
            });
            selectedArchiveIndex = archiveData.length - 1;
            renderArchiveTable();
        });
    }

    if (deleteArchiveRowBtn) {
        deleteArchiveRowBtn.addEventListener('click', () => {
            syncArchiveDataFromDOM();
            if (selectedArchiveIndex >= 0 && selectedArchiveIndex < archiveData.length) {
                archiveData.splice(selectedArchiveIndex, 1);
                selectedArchiveIndex = -1;
                renderArchiveTable();
            } else if (archiveData.length > 0) {
                archiveData.pop();
                renderArchiveTable();
            }
        });
    }

    /**
     * Обезличивает запись архива отпусков (ФИО и Таб. № -> Работник №N и ID_xxx) по локальному словарю ПДн и штатному списку.
     */
    function anonymizeArchiveEntry(nameVal, tabVal) {
        const rawName = String(nameVal || '').trim();
        const rawTab = String(tabVal || '').trim();

        // Если уже указан системный ID_xxx — сразу приводим к формату Работник №N / ID_00N
        if (/^id_\d+$/i.test(rawTab)) {
            const num = parseInt(rawTab.replace(/\D/g, ''), 10);
            if (!isNaN(num)) {
                return { name: `Работник №${num}`, tab_num: `ID_${String(num).padStart(3, '0')}` };
            }
        }

        // Собираем объединённый справочник из rtps_employees_full_dict и текущего штатного списка allData
        const candidates = [];
        try {
            const rawFull = localStorage.getItem('rtps_employees_full_dict');
            if (rawFull) {
                const parsed = JSON.parse(rawFull);
                if (Array.isArray(parsed)) {
                    parsed.forEach(rec => {
                        if (!rec) return;
                        const sysId = String(rec.id || '').trim();
                        if (!sysId) return;
                        candidates.push({
                            sysId,
                            realTab: String(rec.tab || rec.tab_num || '').trim(),
                            shortFio: String(rec.shortFio || rec.fio || rec.name || '').trim(),
                            fullFio: String(rec.fullFio || rec.full_name || '').trim(),
                        });
                    });
                }
            }
        } catch (e) {}

        if (Array.isArray(allData)) {
            allData.forEach(e => {
                const priv = (typeof resolveEmployeePrivateData === 'function')
                    ? resolveEmployeePrivateData(e.id, e.tab_num, e.name, e.full_name || e.name, e.position)
                    : { name: e.name, full_name: e.full_name || e.name, tab_num: e.tab_num };
                const sysId = String(e.tab_num || '').trim();
                if (sysId) {
                    candidates.push({
                        sysId,
                        realTab: String(priv.tab_num || '').trim(),
                        shortFio: String(priv.name || e.name || '').trim(),
                        fullFio: String(priv.full_name || e.full_name || '').trim(),
                    });
                }
            });
        }

        let matched = null;
        if (rawTab) {
            matched = candidates.find(c => c.sysId.toUpperCase() === rawTab.toUpperCase() || (c.realTab && c.realTab === rawTab));
        }
        if (!matched && rawName) {
            matched = candidates.find(c =>
                (c.shortFio && isSamePersonFio(c.shortFio, rawName)) ||
                (c.fullFio && isSamePersonFio(c.fullFio, rawName))
            );
        }

        if (matched && /^id_\d+$/i.test(matched.sysId)) {
            const num = parseInt(matched.sysId.replace(/\D/g, ''), 10);
            if (!isNaN(num)) {
                return { name: `Работник №${num}`, tab_num: `ID_${String(num).padStart(3, '0')}` };
            }
        }

        return { name: rawName, tab_num: rawTab };
    }

    if (saveArchiveBtn) {
        saveArchiveBtn.addEventListener('click', () => {
            syncArchiveDataFromDOM();
            // Обезличиваем ФИО и табельные номера перед отправкой на сервер, чтобы в БД не попадали открытые ПДн
            const payloadToSave = archiveData.map(r => {
                const anon = anonymizeArchiveEntry(r.name, r.tab_num);
                return {
                    ...r,
                    name: anon.name,
                    tab_num: anon.tab_num
                };
            });
            saveArchiveBtn.textContent = 'Сохранение...';

            fetch(`${APP_PREFIX}/api/vacations/archive`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payloadToSave)
            })
            .then(res => res.json())
            .then(() => {
                saveArchiveBtn.textContent = 'Архив сохранен!';
                // Перезагружаем годовой график после обновления архива
                if (typeof loadYearData === 'function' && typeof currentYear !== 'undefined') {
                    loadYearData(currentYear);
                }
                setTimeout(() => {
                    saveArchiveBtn.textContent = 'Сохранить архив';
                }, 2000);
            })
            .catch(err => {
                saveArchiveBtn.textContent = 'Ошибка';
                console.error(err);
            });
        });
    }

    // Excel Import functionality for Archive
    const importArchiveBtn = document.getElementById('importArchiveBtn');
    const importArchiveFileInput = document.getElementById('importArchiveFileInput');

    if (importArchiveBtn && importArchiveFileInput) {
        importArchiveBtn.addEventListener('click', () => {
            importArchiveFileInput.click();
        });

        importArchiveFileInput.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;

            const modeChoice = confirm("Импорт записей из Excel:\n\n[Нажмите ОК] — Добавить новые записи к имеющемуся архиву\n[Нажмите Отмена] — Очистить архив и заменить файл всеми данными из Excel");
            const mode = modeChoice ? "append" : "replace";

            let uploadFile = file;
            // Обезличиваем Excel-файл в браузере перед отправкой на сервер, чтобы открытые ФИО не записывались в БД
            if (typeof XLSX !== 'undefined') {
                try {
                    const buf = await file.arrayBuffer();
                    const wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: false });
                    const firstSheetName = wb.SheetNames[0];
                    if (firstSheetName) {
                        const ws = wb.Sheets[firstSheetName];
                        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
                        for (let i = 1; i < rows.length; i++) {
                            const row = rows[i];
                            if (!Array.isArray(row) || row.length < 2) continue;
                            const anon = anonymizeArchiveEntry(row[1], row[2]);
                            row[1] = anon.name;
                            row[2] = anon.tab_num;
                        }
                        const newWs = XLSX.utils.aoa_to_sheet(rows);
                        const newWb = XLSX.utils.book_new();
                        XLSX.utils.book_append_sheet(newWb, newWs, firstSheetName);
                        const outBuf = XLSX.write(newWb, { bookType: 'xlsx', type: 'array' });
                        uploadFile = new Blob([outBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
                    }
                } catch (err) {
                    console.warn('Не удалось предварительно обезличить Excel в браузере:', err);
                }
            }

            const formData = new FormData();
            formData.append('file', uploadFile, file.name);

            importArchiveBtn.textContent = 'Импорт...';
            fetch(`${APP_PREFIX}/api/vacations/archive/import?mode=${mode}`, {
                method: 'POST',
                body: formData
            })
            .then(res => {
                if (!res.ok) {
                    return res.json().then(err => { throw new Error(err.detail || 'Ошибка импорта'); });
                }
                return res.json();
            })
            .then(data => {
                importArchiveBtn.textContent = 'Импорт из Excel';
                importArchiveFileInput.value = '';
                let msg = `Успешно добавлено записей: ${data.imported_count || 0}`;
                if (data.skipped_count && data.skipped_count > 0) {
                    msg += `\n(Пропущено дубликатов: ${data.skipped_count})`;
                }
                alert(msg);
                loadArchive();
                // Перезагружаем годовой график после импорта в архив
                if (typeof loadVacations === 'function' && typeof currentYear !== 'undefined') {
                    loadVacations(currentYear);
                }
            })
            .catch(err => {
                importArchiveBtn.textContent = 'Импорт из Excel';
                importArchiveFileInput.value = '';
                alert(`Ошибка при импорте: ${err.message}`);
                console.error(err);
            });
        });
    }

    // History Matrix Modal logic
    const historyMatrixBtn = document.getElementById('historyMatrixBtn');
    const historyModal = document.getElementById('historyModal');
    const closeHistoryModal = document.getElementById('closeHistoryModal');
    const cancelHistoryBtn = document.getElementById('cancelHistoryBtn');
    const historyHeaderRow = document.getElementById('historyHeaderRow');
    const historyTableBody = document.getElementById('historyTableBody');
    const historySearchInput = document.getElementById('historySearchInput');
    const historyShowExcludedCheckbox = document.getElementById('historyShowExcludedCheckbox');

    let historyMatrixCache = null;

    function openHistoryModal() {
        if (!historyModal) return;
        historyModal.classList.add('active');
        loadHistoryMatrix();
    }

    function closeHistoryModalFunc() {
        if (!historyModal) return;
        historyModal.classList.remove('active');
    }

    if (historyMatrixBtn) {
        historyMatrixBtn.addEventListener('click', openHistoryModal);
    }
    if (closeHistoryModal) {
        closeHistoryModal.addEventListener('click', closeHistoryModalFunc);
    }
    if (cancelHistoryBtn) {
        cancelHistoryBtn.addEventListener('click', closeHistoryModalFunc);
    }
    if (historyModal) {
        historyModal.addEventListener('click', (e) => {
            if (e.target === historyModal) closeHistoryModalFunc();
        });
    }

    const historySortSelect = document.getElementById('historySortSelect');
    const historyStartYearSelect = document.getElementById('historyStartYearSelect');
    const historyEndYearSelect = document.getElementById('historyEndYearSelect');

    function updateHistoryMatrixView() {
        if (!historyMatrixCache) return;
        const showExcluded = historyShowExcludedCheckbox ? historyShowExcludedCheckbox.checked : false;
        renderHistoryMatrix(
            historyMatrixCache,
            historySearchInput ? historySearchInput.value.trim() : '',
            historySortSelect ? historySortSelect.value : 'default',
            showExcluded
        );
    }

    if (historySearchInput) {
        historySearchInput.addEventListener('input', updateHistoryMatrixView);
    }

    if (historySortSelect) {
        historySortSelect.addEventListener('change', updateHistoryMatrixView);
    }

    if (historyShowExcludedCheckbox) {
        historyShowExcludedCheckbox.addEventListener('change', updateHistoryMatrixView);
    }

    if (historyStartYearSelect) {
        historyStartYearSelect.addEventListener('change', () => {
            if (historyStartYearSelect && historyEndYearSelect) {
                if (parseInt(historyStartYearSelect.value) > parseInt(historyEndYearSelect.value)) {
                    historyEndYearSelect.value = historyStartYearSelect.value;
                }
            }
            updateHistoryMatrixView();
        });
    }

    if (historyEndYearSelect) {
        historyEndYearSelect.addEventListener('change', () => {
            if (historyStartYearSelect && historyEndYearSelect) {
                if (parseInt(historyEndYearSelect.value) < parseInt(historyStartYearSelect.value)) {
                    historyStartYearSelect.value = historyEndYearSelect.value;
                }
            }
            updateHistoryMatrixView();
        });
    }

    function populateHistoryYearSelects(years) {
        if (!historyStartYearSelect || !historyEndYearSelect || !Array.isArray(years) || years.length === 0) return;
        
        const curStart = historyStartYearSelect.value;
        const curEnd = historyEndYearSelect.value;

        historyStartYearSelect.innerHTML = '';
        historyEndYearSelect.innerHTML = '';

        years.forEach(y => {
            const opt1 = document.createElement('option');
            opt1.value = y;
            opt1.textContent = y;
            historyStartYearSelect.appendChild(opt1);

            const opt2 = document.createElement('option');
            opt2.value = y;
            opt2.textContent = y;
            historyEndYearSelect.appendChild(opt2);
        });

        if (curStart && years.includes(parseInt(curStart))) {
            historyStartYearSelect.value = curStart;
        } else {
            historyStartYearSelect.value = years[0];
        }

        if (curEnd && years.includes(parseInt(curEnd))) {
            historyEndYearSelect.value = curEnd;
        } else {
            historyEndYearSelect.value = years[years.length - 1];
        }
    }

    function loadHistoryMatrix() {
        if (!historyTableBody) return;
        historyTableBody.innerHTML = '<tr><td colspan="20" style="text-align:center; padding: 20px;">Загрузка истории отпусков...</td></tr>';

        const yr = typeof currentYear !== 'undefined' ? currentYear : 2026;
        fetch(`${APP_PREFIX}/api/vacations/history_matrix?year=${yr}`)
            .then(res => res.json())
            .then(data => {
                historyMatrixCache = data;
                if (data && data.years) {
                    populateHistoryYearSelects(data.years);
                }
                updateHistoryMatrixView();
            })
            .catch(err => {
                console.error('Error loading history matrix:', err);
                historyTableBody.innerHTML = '<tr><td colspan="20" style="text-align:center; color: red; padding: 20px;">Ошибка загрузки данных истории отпусков.</td></tr>';
            });
    }

    function calcPeriodStats(emp, sY, eY) {
        let summer_count = 0, summer_days = 0;
        let winter_count = 0, winter_days = 0;
        let other_count = 0, other_days = 0;
        let worked_years = 0;
        let last_summer_year = null;
        let last_winter_year = null;

        const history = emp.history || {};
        Object.keys(history).forEach(yStr => {
            const yVal = parseInt(yStr);
            if (yVal >= sY && yVal <= eY) {
                const vList = history[yStr] || [];
                if (vList.length > 0) worked_years++;
                vList.forEach(v => {
                    const sType = v.season;
                    const dCnt = parseInt(v.days) || 0;
                    if (sType === 'summer') {
                        summer_count++;
                        summer_days += dCnt;
                        if (last_summer_year === null || yVal > last_summer_year) last_summer_year = yVal;
                    } else if (sType === 'winter') {
                        winter_count++;
                        winter_days += dCnt;
                        if (last_winter_year === null || yVal > last_winter_year) last_winter_year = yVal;
                    } else {
                        other_count++;
                        other_days += dCnt;
                    }
                });
            }
        });

        const total_vacations = summer_count + winter_count + other_count;
        const total_days = summer_days + winter_days + other_days;

        const summer_pct = total_days > 0 ? Math.round((summer_days / total_days * 100) * 10) / 10 : 0.0;
        const winter_pct = total_days > 0 ? Math.round((winter_days / total_days * 100) * 10) / 10 : 0.0;
        const other_pct = total_days > 0 ? Math.round((other_days / total_days * 100) * 10) / 10 : 0.0;

        // Справедливый расчёт приоритета на ЛЕТО и на ЗИМУ:
        // 1) жёсткое правило ротации: >= 3 лет без лета (при стаже >= 3 лет в периоде) -> автоматический 1-й приоритет на Лето;
        // 2) для остальных — реальный баланс летних/зимних дней (%) + мягкая поправка на давность (+3/год, макс. +12)
        const years_since_summer = worked_years === 0
            ? 0
            : (last_summer_year !== null ? Math.max(0, eY - last_summer_year) : worked_years);
        const years_since_winter = worked_years === 0
            ? 0
            : (last_winter_year !== null ? Math.max(0, eY - last_winter_year) : worked_years);

        const had_summer_last_year = (last_summer_year !== null && last_summer_year === eY);
        const needs_summer_by_3yr = (worked_years >= 3 && years_since_summer >= 3);

        let summer_score = 40;
        let winter_score = 40;
        if (worked_years > 0) {
            const summerBase = (100 - summer_pct) * 0.6 + winter_pct * 0.6 + Math.min(years_since_summer, 4) * 3;
            summer_score = Math.round((summerBase + (needs_summer_by_3yr ? 30 : 0) - (had_summer_last_year ? 8 : 0)) * 10) / 10;
            winter_score = Math.round((summer_pct * 0.6 + (100 - winter_pct) * 0.6 + Math.min(years_since_winter, 4) * 3) * 10) / 10;
        }

        let rec_type = 'new';
        if (worked_years > 0) {
            const seasonBalance = summer_pct - winter_pct;
            if (needs_summer_by_3yr) {
                rec_type = 'summer';
            } else if (!had_summer_last_year && (seasonBalance <= -10 || (summer_pct < 15 && years_since_summer >= 2))) {
                rec_type = 'summer';
            } else if (seasonBalance >= 10 || (winter_pct < 15 && years_since_winter >= 2)) {
                rec_type = 'winter';
            } else {
                rec_type = 'balanced';
            }
        }

        let dominant_season = "balanced";
        if (summer_days > winter_days) dominant_season = "summer";
        else if (winter_days > summer_days) dominant_season = "winter";

        return {
            summer_count, summer_days, summer_pct,
            winter_count, winter_days, winter_pct,
            other_count, other_days, other_pct,
            total_count: total_vacations,
            total_days: total_days,
            worked_years,
            last_summer_year,
            last_winter_year,
            years_since_summer,
            years_since_winter,
            needs_summer_by_3yr,
            had_summer_last_year,
            summer_score,
            winter_score,
            rec_type,
            dominant_season
        };
    }

    function renderHistoryMatrix(data, filterText = '', sortBy = 'default', showExcluded = false) {
        if (!historyHeaderRow || !historyTableBody) return;

        const years = data.years || [];
        const employees = data.employees || [];

        const startYear = historyStartYearSelect && historyStartYearSelect.value ? parseInt(historyStartYearSelect.value) : (years[0] || 2024);
        const endYear = historyEndYearSelect && historyEndYearSelect.value ? parseInt(historyEndYearSelect.value) : (years[years.length - 1] || 2026);
        const periodText = startYear === endYear ? `${startYear}` : `${startYear}–${endYear}`;

        // Генерация строки заголовков с динамическим периодом (сбалансированные ширины без обрезки)
        let headerHtml = `
            <th class="col-sticky-1" style="width: 195px; min-width: 185px; max-width: 205px; position: sticky; left: 0; background: #f1f5f9; z-index: 11; border-right: 2px solid #cbd5e1; padding: 8px 10px; text-align: left;">Сотрудник</th>
            <th class="col-sticky-2" style="width: 48px; min-width: 48px; max-width: 52px; position: sticky; left: 195px; background: #f1f5f9; z-index: 11; border-right: 2px solid #cbd5e1; padding: 8px 4px; text-align: center;">Норма</th>
            <th style="width: 82px; min-width: 82px; padding: 6px 4px; text-align: center; background: #ffebee; color: #c62828; border-bottom: 2px solid #ef9a9a; font-weight: 700; font-size: 0.82rem;">Лето<div style="font-weight:500; font-size:0.72rem;">${periodText}</div></th>
            <th style="width: 82px; min-width: 82px; padding: 6px 4px; text-align: center; background: #e1f5fe; color: #0277bd; border-bottom: 2px solid #81d4fa; font-weight: 700; font-size: 0.82rem;">Зима<div style="font-weight:500; font-size:0.72rem;">${periodText}</div></th>
            <th style="width: 82px; min-width: 82px; padding: 6px 4px; text-align: center; background: #f1f5f9; color: #475569; border-bottom: 2px solid #cbd5e1; font-weight: 700; font-size: 0.82rem;">Деми-<br>сезон</th>
            <th style="width: 96px; min-width: 96px; padding: 6px 4px; text-align: center; background: #f8fafc; color: #1e293b; border-bottom: 2px solid #cbd5e1; border-right: 2px solid #cbd5e1; font-weight: 700; font-size: 0.82rem;" title="Справедливая рекомендация с учётом правила «лето раз в 3 года» и баланса дней">Рекомен-<br>дация</th>
        `;

        years.forEach(y => {
            const isHighlight = y >= startYear && y <= endYear;
            const bgStyle = isHighlight ? 'background: #e2e8f0; border-bottom: 2px solid #94a3b8;' : 'background: #f1f5f9; border-bottom: 2px solid #cbd5e1;';
            headerHtml += `<th style="width: 64px; min-width: 64px; padding: 8px 3px; text-align: center; ${bgStyle} font-weight: 700; font-size: 0.84rem;">${y}</th>`;
        });
        historyHeaderRow.innerHTML = headerHtml;

        // Расчет статистики периодов для всех сотрудников
        employees.forEach(emp => {
            emp.periodStats = calcPeriodStats(emp, startYear, endYear);
        });

        // Фильтрация сотрудников по поисковому запросу и статусу увольнения с поддержкой реальных ФИО
        const query = filterText.toLowerCase();
        const repPairs = typeof getEmpReplacementPairs === 'function' ? getEmpReplacementPairs() : [];
        let filteredEmployees = employees.filter(emp => {
            // Определение признака увольнения или исключения сотрудника
            const isDismissed = Boolean(
                emp.is_excluded || 
                emp.is_quitting_this_year || 
                (emp.exclude_date && String(emp.exclude_date).trim() !== '')
            );
            // Если галочка Показывать уволенных снята, исключаем уволенных
            if (!showExcluded && isDismissed) {
                return false;
            }
            if (!query) return true;
            let name = (emp.name || '').toLowerCase();
            let full = (emp.full_name || '').toLowerCase();
            let pos = (emp.position || '').toLowerCase();
            let tab = (emp.tab_num || '').toLowerCase();
            for (let p = 0; p < repPairs.length; p++) {
                if (emp.name && emp.name.indexOf(repPairs[p].from) !== -1) name += ' ' + repPairs[p].to.toLowerCase();
                if (emp.full_name && emp.full_name.indexOf(repPairs[p].from) !== -1) full += ' ' + repPairs[p].to.toLowerCase();
                if (emp.position && emp.position.indexOf(repPairs[p].from) !== -1) pos += ' ' + repPairs[p].to.toLowerCase();
                if (emp.tab_num && emp.tab_num.indexOf(repPairs[p].from) !== -1) tab += ' ' + repPairs[p].to.toLowerCase();
            }
            return name.includes(query) || full.includes(query) || pos.includes(query) || tab.includes(query);
        });

        // Сортировка на основе выбранного периода статистики
        if (sortBy === 'priority_summer') {
            filteredEmployees.sort((a, b) => {
                const scA = (a.periodStats && a.periodStats.summer_score) || 0;
                const scB = (b.periodStats && b.periodStats.summer_score) || 0;
                if (scB !== scA) return scB - scA;
                return ((a.periodStats && a.periodStats.summer_days) || 0) - ((b.periodStats && b.periodStats.summer_days) || 0);
            });
        } else if (sortBy === 'priority_winter') {
            filteredEmployees.sort((a, b) => {
                const scA = (a.periodStats && a.periodStats.winter_score) || 0;
                const scB = (b.periodStats && b.periodStats.winter_score) || 0;
                if (scB !== scA) return scB - scA;
                return ((a.periodStats && a.periodStats.winter_days) || 0) - ((b.periodStats && b.periodStats.winter_days) || 0);
            });
        } else if (sortBy === 'summer_rel_desc') {
            filteredEmployees.sort((a, b) => {
                const sA = (a.periodStats && a.periodStats.summer_pct) || 0;
                const sB = (b.periodStats && b.periodStats.summer_pct) || 0;
                if (sB !== sA) return sB - sA;
                return ((b.periodStats && b.periodStats.summer_days) || 0) - ((a.periodStats && a.periodStats.summer_days) || 0);
            });
        } else if (sortBy === 'summer_rel_asc') {
            filteredEmployees.sort((a, b) => {
                const sA = (a.periodStats && a.periodStats.summer_pct) || 0;
                const sB = (b.periodStats && b.periodStats.summer_pct) || 0;
                if (sA !== sB) return sA - sB;
                return ((a.periodStats && a.periodStats.summer_days) || 0) - ((b.periodStats && b.periodStats.summer_days) || 0);
            });
        } else if (sortBy === 'summer_count_desc') {
            filteredEmployees.sort((a, b) => {
                const sA = (a.periodStats && a.periodStats.summer_count) || 0;
                const sB = (b.periodStats && b.periodStats.summer_count) || 0;
                if (sB !== sA) return sB - sA;
                return ((b.periodStats && b.periodStats.summer_days) || 0) - ((a.periodStats && a.periodStats.summer_days) || 0);
            });
        } else if (sortBy === 'winter_rel_desc') {
            filteredEmployees.sort((a, b) => {
                const wA = (a.periodStats && a.periodStats.winter_pct) || 0;
                const wB = (b.periodStats && b.periodStats.winter_pct) || 0;
                if (wB !== wA) return wB - wA;
                return ((b.periodStats && b.periodStats.winter_days) || 0) - ((a.periodStats && a.periodStats.winter_days) || 0);
            });
        }

        if (filteredEmployees.length === 0) {
            historyTableBody.innerHTML = `<tr><td colspan="${years.length + 6}" style="text-align:center; padding: 20px; color: #64748b;">Сотрудники не найдены</td></tr>`;
            return;
        }

        let bodyHtml = '';

        filteredEmployees.forEach((emp, empIdx) => {
            const empName = escapeHtml(emp.name || emp.full_name || '');
            const isExcluded = Boolean(
                emp.is_excluded || 
                emp.is_quitting_this_year || 
                (emp.exclude_date && String(emp.exclude_date).trim() !== '')
            );
            const excDate = emp.exclude_date ? formatDateRu(emp.exclude_date) : '';
            const empPos = isExcluded 
                ? `<span style="color: #94a3b8; font-style: italic;">${escapeHtml(emp.position || 'Уволен')}</span>`
                : escapeHtml(emp.position || '');
            const vDays = emp.vacation_days || 52;
            const history = emp.history || {};
            const stats = emp.periodStats || {};

            const sCnt = stats.summer_count || 0;
            const sDays = stats.summer_days || 0;
            const sPct = stats.summer_pct || 0;

            const wCnt = stats.winter_count || 0;
            const wDays = stats.winter_days || 0;
            const wPct = stats.winter_pct || 0;

            const oCnt = stats.other_count || 0;
            const oDays = stats.other_days || 0;
            const oPct = stats.other_pct || 0;

            // Правильное склонение слова «раз» (1 раз, 2 раза, 5 раз)
            const fmtTimes = (n) => {
                const mod100 = Math.abs(n) % 100;
                const mod10 = mod100 % 10;
                if (mod100 >= 11 && mod100 <= 14) return `${n} раз`;
                if (mod10 >= 2 && mod10 <= 4) return `${n} раза`;
                return `${n} раз`;
            };

            const rowStyle = isExcluded ? 'background: #f8fafc; border-bottom: 1px solid #e2e8f0;' : 'border-bottom: 1px solid #e2e8f0;';
            const cellBg = isExcluded ? 'background: #f8fafc;' : 'background: #ffffff;';

            bodyHtml += `<tr style="${rowStyle}">`;
            bodyHtml += `
                <td class="col-sticky-1" style="width: 195px; min-width: 185px; max-width: 205px; position: sticky; left: 0; ${cellBg} z-index: 5; border-right: 2px solid #cbd5e1; padding: 7px 10px; font-weight: 500; overflow: hidden;">
                    <div style="font-weight: 600; color: ${isExcluded ? '#64748b' : '#1e293b'}; display: flex; align-items: center; flex-wrap: wrap; gap: 4px; font-size: 0.88rem;">
                        <span>${empName}</span>
                        ${isExcluded ? `<span style="font-size: 0.68rem; background: #fee2e2; color: #b91c1c; padding: 1px 5px; border-radius: 4px; font-weight: 600;">Уволен${excDate && excDate !== 'Архив' ? ' ' + excDate : ''}</span>` : ''}
                    </div>
                    <div style="font-size: 0.74rem; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(emp.position || '')}">${empPos}</div>
                </td>
                <td class="col-sticky-2" style="width: 48px; min-width: 48px; max-width: 52px; position: sticky; left: 195px; ${cellBg} z-index: 5; border-right: 2px solid #cbd5e1; text-align: center; font-weight: 600; color: #334155; padding: 6px 4px;">
                    ${vDays}
                </td>
                <td style="text-align: center; background: #fff5f5; border-right: 1px solid #fee2e2; padding: 6px 4px; white-space: nowrap;" title="Летних дней за ${periodText}: ${sDays} дн. (${fmtTimes(sCnt)}, ${sPct}%)">
                    ${sDays > 0 || sCnt > 0
                        ? `<div style="font-weight: 700; color: #b71c1c; font-size: 0.88rem; line-height: 1.2;">${sDays} дн.</div>
                           <div style="font-size: 0.73rem; color: #991b1b; opacity: 0.85; margin-top: 2px;">${sCnt}р · ${sPct}%</div>`
                        : '<span style="color:#cbd5e1;">—</span>'}
                </td>
                <td style="text-align: center; background: #f0f9ff; border-right: 1px solid #e0f2fe; padding: 6px 4px; white-space: nowrap;" title="Зимних дней за ${periodText}: ${wDays} дн. (${fmtTimes(wCnt)}, ${wPct}%)">
                    ${wDays > 0 || wCnt > 0
                        ? `<div style="font-weight: 700; color: #0369a1; font-size: 0.88rem; line-height: 1.2;">${wDays} дн.</div>
                           <div style="font-size: 0.73rem; color: #075985; opacity: 0.85; margin-top: 2px;">${wCnt}р · ${wPct}%</div>`
                        : '<span style="color:#cbd5e1;">—</span>'}
                </td>
                <td style="text-align: center; background: #fafafa; border-right: 1px solid #e2e8f0; padding: 6px 4px; white-space: nowrap;" title="Демисезонных дней за ${periodText}: ${oDays} дн. (${fmtTimes(oCnt)}, ${oPct}%)">
                    ${oDays > 0 || oCnt > 0
                        ? `<div style="font-weight: 700; color: #334155; font-size: 0.88rem; line-height: 1.2;">${oDays} дн.</div>
                           <div style="font-size: 0.73rem; color: #64748b; margin-top: 2px;">${oCnt}р · ${oPct}%</div>`
                        : '<span style="color:#cbd5e1;">—</span>'}
                </td>
                <td style="text-align: center; background: #ffffff; border-right: 2px solid #cbd5e1; padding: 6px 4px; white-space: nowrap;" title="${escapeHtml(
                    stats.worked_years > 0
                        ? `Балл на лето: ${stats.summer_score} · Балл на зиму: ${stats.winter_score}\n` +
                          `Последнее лето: ${stats.last_summer_year || 'не было'} · Последняя зима: ${stats.last_winter_year || 'не было'}`
                        : 'Нет отпусков в выбранном периоде'
                )}">
                    ${(() => {
                        const rankBadge = (sortBy === 'priority_summer' || sortBy === 'priority_winter')
                            ? `<span style="font-size: 0.72rem; font-weight: 800; color: #64748b; margin-right: 3px;">#${empIdx + 1}</span>`
                            : '';
                        if (stats.rec_type === 'summer') {
                            const subTxt = stats.needs_summer_by_3yr
                                ? `${stats.years_since_summer}г без лета`
                                : (stats.last_summer_year ? 'лето ' + stats.last_summer_year : 'без лета');
                            return `<div>${rankBadge}<span style="color: #b71c1c; font-weight: 700; font-size: 0.82rem;">Лето</span></div>` +
                                   `<div style="font-size: 0.7rem; color: ${stats.needs_summer_by_3yr ? '#b91c1c; font-weight: 600' : '#64748b'}; margin-top: 1px;">${subTxt}</div>`;
                        }
                        if (stats.rec_type === 'winter') {
                            return `<div>${rankBadge}<span style="color: #0369a1; font-weight: 700; font-size: 0.82rem;">Зима</span></div>` +
                                   `<div style="font-size: 0.7rem; color: #64748b; margin-top: 1px;">${stats.last_winter_year ? 'зима ' + stats.last_winter_year : 'без зимы'}</div>`;
                        }
                        if (stats.rec_type === 'balanced') {
                            return `<div>${rankBadge}<span style="color: #15803d; font-weight: 600; font-size: 0.82rem;">Баланс</span></div>`;
                        }
                        return `<span style="color: #94a3b8; font-size: 0.75rem;">Нет данных</span>`;
                    })()}
                </td>
            `;

            const shortMonthMap = {
                'январь': 'янв', 'февраль': 'фев', 'март': 'мар', 'апрель': 'апр',
                'май': 'май', 'июнь': 'июн', 'июль': 'июл', 'август': 'авг',
                'сентябрь': 'сен', 'октябрь': 'окт', 'ноябрь': 'ноя', 'декабрь': 'дек'
            };

            years.forEach(y => {
                const yearItems = history[String(y)] || [];
                bodyHtml += `<td style="padding: 3px; text-align: center; vertical-align: middle; min-width: 64px; border-right: 1px solid #f1f5f9;">`;

                if (yearItems.length === 0) {
                    bodyHtml += `<span style="color: #cbd5e1; font-size: 0.8rem;">—</span>`;
                } else {
                    bodyHtml += `<div style="display: flex; flex-direction: column; gap: 3px; align-items: center; justify-content: center;">`;
                    yearItems.forEach(item => {
                        const rawMName = String(item.month_name || 'отпуск').trim().toLowerCase();
                        const mName = escapeHtml(shortMonthMap[rawMName] || rawMName);
                        const season = item.season;
                        const startDate = formatDateRu(item.start);
                        const endDate = formatDateRu(item.end);
                        const daysNum = item.days ? Number(item.days) : 0;
                        const days = daysNum ? `${daysNum} дн.` : '';
                        const tooltip = `${startDate} — ${endDate} (${days})`.trim();

                        let badgeStyle = 'background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1;';
                        if (season === 'summer') {
                            badgeStyle = 'background: #d32f2f; color: #ffffff; font-weight: 700; border: 1px solid #b71c1c;';
                        } else if (season === 'winter') {
                            badgeStyle = 'background: #0288d1; color: #ffffff; font-weight: 600; border: 1px solid #0277bd;';
                        } else {
                            badgeStyle = 'background: #e8f5e9; color: #1b5e20; border: 1px solid #c8e6c9; font-weight: 500;';
                        }

                        bodyHtml += `
                            <span title="${tooltip}" style="display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 0.8rem; cursor: pointer; text-transform: lowercase; min-width: 54px; text-align: center; white-space: nowrap; box-shadow: 0 1px 2px rgba(0,0,0,0.05); ${badgeStyle}">
                                ${mName}${daysNum ? ` · ${daysNum}` : ''}
                            </span>
                        `;
                    });
                    bodyHtml += `</div>`;
                }

                bodyHtml += `</td>`;
            });

            bodyHtml += `</tr>`;
        });

        historyTableBody.innerHTML = bodyHtml;
        if (typeof window.applyCustomLabels === 'function') {
            window.applyCustomLabels();
            setTimeout(window.applyCustomLabels, 15);
        }
    }

    function formatDateRu(isoStr) {
        if (!isoStr || isoStr === 'Архив') return isoStr || '';
        const parts = isoStr.split('-');
        if (parts.length === 3) {
            const d = String(parts[2]).padStart(2, '0');
            const m = String(parts[1]).padStart(2, '0');
            return `${d}.${m}.${parts[0]}`;
        }
        return isoStr;
    }
});

/* Автоматическая инициализация пользовательских меток таблиц для графика и истории отпусков */
(function initTableCustomLabels() {
  function applyCustomLabels() {
    try {
      const pairs = typeof getEmpReplacementPairs === 'function' ? getEmpReplacementPairs() : [];
      if (!pairs || !pairs.length) return;

      // Безопасная замена метки: если метка заканчивается цифрой, не заменяем её как префикс большего числа
      function replaceSafe(str) {
        if (!str) return str;
        let res = str;
        for (let p = 0; p < pairs.length; p++) {
          const from = pairs[p].from;
          if (res.indexOf(from) !== -1) {
            const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const pattern = /\d$/.test(from) ? escaped + '(?![0-9])' : escaped;
            res = res.replace(new RegExp(pattern, 'g'), pairs[p].to);
          }
        }
        return res;
      }

      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
      let node;
      while ((node = walker.nextNode())) {
        let val = node.nodeValue;
        if (!val || !val.trim()) continue;
        let newVal = replaceSafe(val);
        if (newVal !== val) node.nodeValue = newVal;
      }

      const inputs = document.querySelectorAll('input, select, option, textarea');
      for (let i = 0; i < inputs.length; i++) {
        let el = inputs[i];
        if (el.tagName === 'OPTION' || el.tagName === 'option') {
          if (el.textContent) {
            let newVal = replaceSafe(el.textContent);
            if (newVal !== el.textContent) el.textContent = newVal;
          }
        }
        if (el.value) {
          let newVal = replaceSafe(el.value);
          if (newVal !== el.value) el.value = newVal;
        }
        if (el.title) {
          let newVal = replaceSafe(el.title);
          if (newVal !== el.title) el.title = newVal;
        }
        if (el.placeholder) {
          let newVal = replaceSafe(el.placeholder);
          if (newVal !== el.placeholder) el.placeholder = newVal;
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
    if (!val || /^\d+$/.test(String(val).trim())) return; // Защита от записи табельного номера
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

  // 1. Сначала обрабатываем подробный массив rtps_employees_full_dict
  try {
    const rawFull = localStorage.getItem('rtps_employees_full_dict');
    if (rawFull) {
      const arr = JSON.parse(rawFull);
      if (Array.isArray(arr)) {
        for (let i = 0; i < arr.length; i++) {
          const rec = arr[i];
          if (!rec) continue;
          let num = extractNum(rec.id || rec.tab || rec.tab_num);
          if (num === null) num = i + 1;

          let shortF = rec.shortFio || rec.fio || rec.name || rec.short_name || '';
          let fullF = rec.fullFio || rec.full_name || rec.fio || rec.name || '';
          let pos = rec.pos || rec.position || '';
          let tab = rec.tab || rec.tab_num || rec.id || '';

          if (shortF && /^\d+$/.test(String(shortF).trim())) {
            shortF = (fullF && !/^\d+$/.test(String(fullF).trim())) ? fullF : '';
          }
          if (fullF && /^\d+$/.test(String(fullF).trim())) {
            fullF = (shortF && !/^\d+$/.test(String(shortF).trim())) ? shortF : '';
          }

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
      }
    }
  } catch (e) {}

  // 2. Затем обрабатываем словарь замен rtps_emp_dict
  try {
    const rawDict = localStorage.getItem('rtps_emp_dict');
    if (rawDict) {
      const map = JSON.parse(rawDict);
      if (map && typeof map === 'object') {
        for (let k in map) {
          if (map.hasOwnProperty(k) && k && map[k]) {
            let valStr = String(map[k]).trim();
            let num = extractNum(k);
            if (num !== null) {
              if (k.startsWith("Работник")) {
                if (/^\d+$/.test(valStr)) {
                  const altFio = String(map["СотрудникПолн №" + num] || map["Сотрудник №" + num] || '').trim();
                  if (altFio && !/^\d+$/.test(altFio)) {
                    valStr = altFio;
                  }
                }
                if (!/^\d+$/.test(valStr)) {
                  addFieldVariants("Работник", num, valStr);
                  flatMap[k] = valStr;
                }
              } else if (k.startsWith("СотрудникПолн")) {
                if (!/^\d+$/.test(valStr)) {
                  addFieldVariants("СотрудникПолн", num, valStr);
                  addFieldVariants("Сотрудник", num, valStr);
                  flatMap[k] = valStr;
                }
              } else if (k.startsWith("Сотрудник")) {
                if (!/^\d+$/.test(valStr)) {
                  addFieldVariants("Сотрудник", num, valStr);
                  addFieldVariants("СотрудникПолн", num, valStr);
                  flatMap[k] = valStr;
                }
              } else if (k.startsWith("Должность")) {
                addFieldVariants("Должность", num, valStr);
                flatMap[k] = valStr;
              } else if (k.startsWith("ID_")) {
                addIdVariants(num, valStr);
                flatMap[k] = valStr;
              } else {
                flatMap[k] = valStr;
              }
            } else {
              flatMap[k] = valStr;
            }
          }
        }
      }
    }
  } catch (e) {}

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
 * Поддерживает как GET, так и POST запросы через необязательный параметр fetchOptions.
 */
async function downloadAndUnAnonymizeExcel(url, defaultFilename, fetchOptions = {}) {
  try {
    const response = await fetch(url, fetchOptions);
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

    if (pairs.length > 0 || true) {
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
              // Исключаем замену, если искомая строка состоит только из цифр
              if (!item.from || /^\d+$/.test(item.from.trim())) continue;
              if (content.includes(item.from)) {
                // Экранирование спецсимволов для XML
                const xmlTo = String(item.to)
                  .replace(/&/g, '&amp;')
                  .replace(/</g, '&lt;')
                  .replace(/>/g, '&gt;')
                  .replace(/"/g, '&quot;');
                content = content.split(item.from).join(xmlTo);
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
