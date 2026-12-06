/*
 * Вспомогательный скрипт для закладки подмены ПДн (bm.js).
 * Автоматически подключает библиотеку парсинга Excel и заменяет обезличенные записи на ФИО из Excel.
 */

(function () {
    var STORAGE_KEY = 'rtps_employees_full_dict';

    // 1. Функция замену текста на странице
    function applyReplacements(records) {
        if (!records || !records.length) {
            alert("Список сотрудников пуст! Нажмите OK, чтобы выбрать Excel файл.");
            promptFileLoad(function(newRecords){
                applyReplacements(newRecords);
            });
            return;
        }

        var count = 0;
        var replacements = [];
        
        for (var i = 0; i < records.length; i++) {
            var rec = records[i];
            var anonId = rec.id;
            var realPos = rec.pos;
            var realFio = rec.fio;
            var realFullFio = rec.fullFio || rec.full_name || realFio;
            var realTab = rec.tab;

            var numStr = anonId.replace('ID_', '');
            var num = parseInt(numStr, 10);

            if (!isNaN(num)) {
                replacements.push({ from: "Работник №" + num, to: realFio });
                replacements.push({ from: "СотрудникПолн №" + num, to: realFullFio });
                replacements.push({ from: "Сотрудник №" + num, to: realFullFio });
                replacements.push({ from: "Должность №" + num, to: realPos });
            }

            replacements.push({ from: anonId, to: realTab });
            if (realTab && realTab !== anonId) {
                replacements.push({ from: realTab, to: realFio });
            }
        }

        // Сортируем от длинных шаблонов к коротким, чтобы №10 не заменялся как №1 + 0
        replacements.sort(function (a, b) {
            return (b.from ? b.from.length : 0) - (a.from ? a.from.length : 0);
        });

        function applyToText(src) {
            var res = src;
            for (var r = 0; r < replacements.length; r++) {
                var item = replacements[r];
                if (!item.from || !item.to) continue;
                if (res.indexOf(item.from) !== -1) {
                    res = res.split(item.from).join(item.to);
                    count++;
                }
            }
            return res;
        }

        var walker = document.createTreeWalker(
            document.body,
            NodeFilter.SHOW_TEXT,
            null,
            false
        );

        var node;
        while ((node = walker.nextNode())) {
            var text = node.nodeValue;
            if (!text || !text.trim()) continue;
            var newText = applyToText(text);
            if (newText !== text) {
                node.nodeValue = newText;
            }
        }

        // Заменяем также значения в полях ввода и textarea (используются в таблицах Справочника)
        var fields = document.querySelectorAll('input, select, option, textarea');
        for (var j = 0; j < fields.length; j++) {
            var el = fields[j];
            if (el.value) {
                var newVal = applyToText(el.value);
                if (newVal !== el.value) el.value = newVal;
            }
        }

        alert("Готово! Обновлено элементов: " + count);
    }

    // 2. Подключение библиотеки SheetJS для Excel
    function loadXLSXLibrary(callback) {
        if (window.XLSX) {
            callback();
            return;
        }
        var script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
        script.onload = function () {
            callback();
        };
        script.onerror = function () {
            alert("Не удалось загрузить модуль чтения Excel. Проверьте интернет.");
        };
        document.head.appendChild(script);
    }

    // 3. Выбор файла Excel
    function promptFileLoad(callback) {
        var input = document.createElement('input');
        input.type = 'file';
        input.accept = '.xlsx,.xls,.csv,.txt';
        input.onchange = function (e) {
            var file = e.target.files[0];
            if (!file) return;

            loadXLSXLibrary(function () {
                var reader = new FileReader();
                reader.onload = function (evt) {
                    try {
                        var data = new Uint8Array(evt.target.result);
                        var workbook = XLSX.read(data, { type: 'array' });
                        var firstSheetName = workbook.SheetNames[0];
                        var worksheet = workbook.Sheets[firstSheetName];
                        var rows = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
                        
                        var records = [];
                        for (var i = 0; i < rows.length; i++) {
                            var row = rows[i];
                            if (!row || row.length < 3) continue;
                            var id = String(row[0] || '').trim();
                            var pos = String(row[1] || '').trim();
                            var fullFio = '';
                            var shortFio = '';
                            var tab = '';

                            if (row.length === 4) {
                                fullFio = String(row[2] || '').trim();
                                shortFio = fullFio;
                                tab = String(row[3] || row[0] || '').trim();
                            } else if (row.length >= 5) {
                                fullFio = String(row[2] || '').trim();
                                var col3 = String(row[3] || '').trim();
                                var col4 = String(row[4] || '').trim();
                                if (col3 && /^\d+$/.test(col3) && !col4) {
                                    shortFio = fullFio;
                                    tab = col3;
                                } else {
                                    shortFio = col3 || fullFio;
                                    tab = col4 || col3 || id;
                                }
                            } else {
                                fullFio = String(row[2] || '').trim();
                                shortFio = fullFio;
                                tab = String(row[3] || row[0] || '').trim();
                            }

                            if (shortFio && /^\d+$/.test(shortFio)) {
                                shortFio = (fullFio && !/^\d+$/.test(fullFio)) ? fullFio : '';
                            }
                            if (fullFio && /^\d+$/.test(fullFio)) {
                                fullFio = (shortFio && !/^\d+$/.test(shortFio)) ? shortFio : '';
                            }

                            if (id && fullFio && id.indexOf('ID') !== -1) {
                                records.push({
                                    id: id,
                                    pos: pos,
                                    fio: shortFio || fullFio,
                                    fullFio: fullFio,
                                    shortFio: shortFio,
                                    name: shortFio || fullFio,
                                    full_name: fullFio,
                                    tab: tab,
                                    tab_num: tab
                                });
                            }
                        }

                        if (!records.length) {
                            alert("В файле не найдено записей сотрудников (проверьте наличие столбцов ID_001, Должность, ФИО).");
                            return;
                        }
                        localStorage.removeItem('rtps_emp_dict');
                        localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
                        alert("Загружено сотрудников из Excel: " + records.length);
                        if (typeof window.applyCustomLabels === 'function') {
                            window.applyCustomLabels();
                        }
                        callback(records);
                    } catch (err) {
                        alert("Ошибка обработки файла Excel: " + err.message);
                    }
                };
                reader.readAsArrayBuffer(file);
            });
        };
        input.click();
    }

    // 4. Запуск
    var stored = localStorage.getItem(STORAGE_KEY);
    var records = stored ? JSON.parse(stored) : null;

    if (!records) {
        alert("Выберите ваш файл employees_private.xlsx...");
        promptFileLoad(function (newRecords) {
            applyReplacements(newRecords);
        });
    } else {
        applyReplacements(records);
    }
})();
