/*
 * Автономный JavaScript код для закладки браузера.
 * 
 * Точное сопоставление по столбцам:
 * - "Работник №X" -> ФИО сокращённое (Иванов И. И.)
 * - "СотрудникПолн №X" / "Сотрудник №X" -> ФИО полное (Иванов Иван Иванович)
 * - "Должность №X" -> Должность
 * - "ID_00X" -> Табельный номер (1234567)
 */

(function () {
    var KEY = 'rtps_emp_dict';

    function replaceText(map, silent) {
        if (!map) return;
        var count = 0;

        var pairs = [];
        for (var k in map) {
            if (map.hasOwnProperty(k) && k && map[k]) {
                pairs.push({ from: k, to: map[k] });
            }
        }

        pairs.sort(function (a, b) {
            return b.from.length - a.from.length;
        });

        // 1. Текстовые узлы
        var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
        var node;

        while ((node = walker.nextNode())) {
            var val = node.nodeValue;
            if (!val || !val.trim()) continue;

            var newVal = val;
            for (var p = 0; p < pairs.length; p++) {
                var item = pairs[p];
                if (newVal.indexOf(item.from) !== -1) {
                    newVal = newVal.split(item.from).join(item.to);
                    count++;
                }
            }

            if (newVal !== val) {
                node.nodeValue = newVal;
            }
        }

        // 2. Инпуты и списки
        var inputs = document.querySelectorAll('input, select, option, textarea');
        for (var i = 0; i < inputs.length; i++) {
            var el = inputs[i];
            if (el.value) {
                var val = el.value, newVal = val;
                for (var p = 0; p < pairs.length; p++) {
                    var item = pairs[p];
                    if (newVal.indexOf(item.from) !== -1) {
                        newVal = newVal.split(item.from).join(item.to);
                        count++;
                    }
                }
                if (newVal !== val) el.value = newVal;
            }
        }

        if (!silent && count > 0) {
            alert("Подстановка успешно выполнена! Изменено элементов: " + count);
        }
    }

    // Общий разбор одной строки таблицы (массив ячеек) в словарь замен
    function processRow(parts, map) {
        if (!parts || parts.length < 2) return false;
        var id = parts[0] != null ? String(parts[0]).trim() : '';
        var pos = parts[1] != null ? String(parts[1]).trim() : '';
        var fullFio = '';
        var shortFio = '';
        var tab = '';

        if (parts.length === 4) {
            fullFio = parts[2] != null ? String(parts[2]).trim() : '';
            shortFio = fullFio;
            tab = parts[3] != null ? String(parts[3]).trim() : id;
        } else if (parts.length >= 5) {
            fullFio = parts[2] != null ? String(parts[2]).trim() : '';
            var col3 = parts[3] != null ? String(parts[3]).trim() : '';
            var col4 = parts[4] != null ? String(parts[4]).trim() : '';
            if (col3 && /^\d+$/.test(col3) && !col4) {
                shortFio = fullFio;
                tab = col3;
            } else {
                shortFio = col3 || fullFio;
                tab = col4 || col3 || id;
            }
        } else {
            fullFio = parts[2] != null ? String(parts[2]).trim() : (parts[1] != null ? String(parts[1]).trim() : '');
            shortFio = fullFio;
            tab = parts[3] != null ? String(parts[3]).trim() : id;
        }

        if (shortFio && /^\d+$/.test(shortFio.trim())) {
            shortFio = (fullFio && !/^\d+$/.test(fullFio.trim())) ? fullFio : '';
        }
        if (fullFio && /^\d+$/.test(fullFio.trim())) {
            fullFio = (shortFio && !/^\d+$/.test(shortFio.trim())) ? shortFio : '';
        }

        if (id && fullFio && id.indexOf('Код') === -1 && id.indexOf('Табельный') === -1) {
            var numStr = id.replace('ID_', '');
            var num = parseInt(numStr, 10);

            if (!isNaN(num)) {
                map["Работник №" + num] = shortFio || fullFio;
                map["СотрудникПолн №" + num] = fullFio;
                map["Сотрудник №" + num] = fullFio;
                if (pos) map["Должность №" + num] = pos;
                map[id] = tab || id;
            }
            return true;
        }
        return false;
    }

    function loadXLSXLib(cb) {
        if (window.XLSX) { cb(); return; }
        var s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
        s.onload = cb;
        s.onerror = function () { alert("Не удалось загрузить библиотеку Excel (SheetJS)."); };
        document.head.appendChild(s);
    }

    function finishLoad(map, loaded, callback) {
        if (loaded === 0) {
            alert("Не найдено записей сотрудников в файле! Проверьте формат столбцов (ID_001, Должность, ФИО...).");
            return;
        }
        localStorage.setItem(KEY, JSON.stringify(map));
        alert("Новый файл загружен! Записей сотрудников: " + loaded);
        if (typeof window.applyCustomLabels === 'function') {
            window.applyCustomLabels();
        }
        callback(map);
    }

    function loadFile(callback) {
        var inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = '.csv,.txt,.xlsx,.xls';
        inp.onchange = function (e) {
            var f = e.target.files[0];
            if (!f) return;

            var nameLower = (f.name || '').toLowerCase();
            if (nameLower.endsWith('.xlsx') || nameLower.endsWith('.xls')) {
                loadXLSXLib(function () {
                    var reader = new FileReader();
                    reader.onload = function (evt) {
                        try {
                            var data = new Uint8Array(evt.target.result);
                            var wb = XLSX.read(data, { type: 'array' });
                            var ws = wb.Sheets[wb.SheetNames[0]];
                            var rows = XLSX.utils.sheet_to_json(ws, { header: 1 });
                            var map = {};
                            var loaded = 0;
                            for (var i = 0; i < rows.length; i++) {
                                if (processRow(rows[i], map)) loaded++;
                            }
                            finishLoad(map, loaded, callback);
                        } catch (err) {
                            alert("Ошибка чтения Excel файла: " + err.message);
                        }
                    };
                    reader.readAsArrayBuffer(f);
                });
                return;
            }

            var reader = new FileReader();
            reader.onload = function (evt) {
                var txt = evt.target.result;
                var lines = txt.split(/\r?\n/);
                var map = {};
                var loaded = 0;

                for (var i = 0; i < lines.length; i++) {
                    var line = lines[i].trim();
                    if (!line || line.indexOf('#') === 0) continue;

                    var parts = line.split(';');
                    if (parts.length < 2) parts = line.split(',');

                    if (processRow(parts, map)) {
                        loaded++;
                    }
                }

                finishLoad(map, loaded, callback);
            };
            reader.readAsText(f, 'UTF-8');
        };
        inp.click();
    }

    loadFile(function (newMap) {
        replaceText(newMap, false);
    });
})();
