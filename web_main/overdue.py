"""
Модуль контроля и отслеживания просрочек по модулям РТПС.
Включает отслеживание:
 1. Просрочки замеров колесных пар (КП) тепловозов (30-дневный межзамерный интервал).
 2. Просрочки периодической поверки приборов безопасности АЛСН (раздел «Список ПБ»).
Подготовлен для дальнейшего расширения новыми категориями контроля.
"""
from __future__ import annotations

import calendar
import datetime as dt
import json
import re
from pathlib import Path
from rtps_common import connect_sqlite

ROOT = Path(__file__).resolve().parent
DEFAULT_COMMON_DB = ROOT.parent / "base" / "common_database.db"
DEFAULT_ALSN_DB = DEFAULT_COMMON_DB
DEFAULT_EQUIPMENT_DB = DEFAULT_COMMON_DB

# Количество дней межзамерного интервала КП для тепловозов
KP_RECHECK_DAYS = 30


def is_diesel_locomotive(ser: str) -> bool:
    """
    Проверяет, относится ли локомотив к тепловозам (маневровые тепловозы ТЭМ и др.).
    Тяговые агрегаты (серии ПЭ-2М / PE-2M) тепловозами не являются и не учитываются при контроле замеров КП.
    """
    s = str(ser or "").strip().upper()
    if "ПЭ" in s or "PE" in s:
        return False
    return True


def parse_alsn_date(date_str: str) -> dt.date | None:
    """Безопасный разбор даты поверки АЛСН из форматов DD.MM.YYYY, YYYY-MM-DD и др."""
    s = str(date_str or "").strip()
    if not s:
        return None
    for fmt in ("%d.%m.%Y", "%Y-%m-%d", "%d/%m/%Y"):
        try:
            return dt.datetime.strptime(s, fmt).date()
        except ValueError:
            pass
    return None


def add_months_to_date(sourcedate: dt.date, months: int) -> dt.date:
    """Прибавление заданного числа месяцев к дате с корректным учетом конца месяца."""
    month = sourcedate.month - 1 + months
    year = sourcedate.year + month // 12
    month = month % 12 + 1
    day = min(sourcedate.day, calendar.monthrange(year, month)[1])
    return dt.date(year, month, day)


def get_end_of_next_month(sourcedate: dt.date) -> dt.date:
    """
    Возвращает последний день следующего календарного месяца.
    Например, для любой даты в ноябре 2026 года вернет 31 декабря 2026 года.
    Это позволяет включить в категорию 'Внимание' как остаток текущего месяца, так и весь следующий месяц.
    """
    if sourcedate.month == 12:
        next_month = 1
        next_year = sourcedate.year + 1
    else:
        next_month = sourcedate.month + 1
        next_year = sourcedate.year
    last_day = calendar.monthrange(next_year, next_month)[1]
    return dt.date(next_year, next_month, last_day)


def get_overdue_summary(
    common_db_path: Path | None = None,
    alsn_db_path: Path | None = None,
    equipment_db_path: Path | None = None,
) -> dict:
    """
    Формирует сводку по всем видам просрочек системы РТПС.
    Возвращает словарь с общим количеством просрочек и детализацией по категориям:
      - Замеры колесных пар (КП)
      - Приборы безопасности АЛСН
      - Оборудование и инструмент (домкраты, электроинструмент, стропы и др.)
    """
    today = dt.date.today()
    categories = []

    c_db = common_db_path or DEFAULT_COMMON_DB
    a_db = alsn_db_path or DEFAULT_ALSN_DB
    e_db = equipment_db_path or DEFAULT_EQUIPMENT_DB

    # 1. Просрочки замеров колесных пар (КП) тепловозов
    kp_category = _check_kp_overdues(c_db, today)
    categories.append(kp_category)

    # 2. Просрочки и приближение сроков ремонтов тепловозов (от ТО3 и выше)
    repairs_category = _check_ppr_overdues(c_db, today)
    categories.append(repairs_category)

    # 3. Просрочки поверки приборов безопасности АЛСН
    alsn_category = _check_alsn_overdues(a_db, today)
    categories.append(alsn_category)

    # 4. Просрочки и приближение сроков обучения сотрудников
    edu_category = _check_edu_overdues(c_db, today)
    categories.append(edu_category)

    # 5. Просрочки проверок и испытаний оборудования и инструмента
    equipment_category = _check_equipment_overdues(e_db, today)
    categories.append(equipment_category)

    # Подсчет общего числа просрочек по всем категориям
    total_overdue = sum(cat.get("count", 0) for cat in categories)
    total_upcoming = sum(cat.get("upcoming_count", 0) for cat in categories)

    return {
        "today": today.isoformat(),
        "today_str": today.strftime("%d.%m.%Y"),
        "total_overdue": total_overdue,
        "has_overdue": total_overdue > 0,
        "total_upcoming": total_upcoming,
        "has_upcoming": total_upcoming > 0,
        "categories": categories,
    }


def _check_kp_overdues(db_path: Path, today: dt.date) -> dict:
    """
    Проверяет просрочки и приближающиеся сроки замеров колесных пар по всем активным локомотивам.
    Крайний срок = дата последнего замера + 30 дней.
    Если крайний срок меньше сегодняшнего числа — замер считается просроченным.
    Если крайний срок наступает в текущем или следующем календарном месяце — замер считается приближающимся.
    """
    overdue_items = []
    upcoming_items = []
    no_data_items = []
    up_to_date_items = []

    if not db_path.exists():
        return {
            "id": "kp",
            "title": "Замеры колесных пар тепловозов",
            "count": 0,
            "upcoming_count": 0,
            "unit_label": "тепловозов",
            "items": [],
            "upcoming_items": [],
            "no_data_items": [],
            "up_to_date_items": [],
        }

    try:
        with connect_sqlite(db_path) as conn:
            conn.row_factory = None
            cur = conn.cursor()

            # Убедимся в наличии индекса для быстродействия запросов к архиву
            cur.execute(
                "CREATE INDEX IF NOT EXISTS idx_archive_loco_date ON archive_data (locomotive, measurement_date)"
            )

            # Получаем список активных локомотивов из инвентарной таблицы
            inv_rows = cur.execute(
                """
                SELECT ser, num, COALESCE(sort_order, 0) as s_ord
                FROM inventory
                WHERE TRIM(COALESCE(num, '')) <> '' AND COALESCE(deleted_at, 0) = 0
                ORDER BY COALESCE(sort_order, 0) ASC, rowid ASC
                """
            ).fetchall()

            # Получаем даты последних замеров из архива и текущих несохраненных замеров
            cur.execute(
                """
                SELECT locomotive, MAX(measurement_date) as last_date
                FROM (
                    SELECT locomotive, measurement_date 
                    FROM archive_data 
                    WHERE measurement_date IS NOT NULL AND measurement_date <> ''
                    UNION ALL
                    SELECT locomotive, measurement_date 
                    FROM input_meta 
                    WHERE measurement_date IS NOT NULL AND measurement_date <> ''
                )
                GROUP BY locomotive
                """
            )
            dates_dict = dict(cur.fetchall())

            for row in inv_rows:
                ser = str(row[0] or "").strip()
                num = str(row[1] or "").strip()
                if not num:
                    continue

                # В контроль просрочки замеров КП попадают только тепловозы (ПЭ-2М исключаются)
                if not is_diesel_locomotive(ser):
                    continue

                full_title = f"{ser} №{num}" if ser else f"Тепловоз №{num}"
                last_date_str = dates_dict.get(num)

                if last_date_str:
                    try:
                        last_date = dt.date.fromisoformat(str(last_date_str).strip()[:10])
                        limit_date = last_date + dt.timedelta(days=KP_RECHECK_DAYS)
                        is_overdue = limit_date < today
                        days_diff = (today - limit_date).days
                        days_remaining = (limit_date - today).days if not is_overdue else 0
                        end_of_next_month = get_end_of_next_month(today)
                        is_upcoming = not is_overdue and limit_date <= end_of_next_month

                        item = {
                            "series": ser,
                            "number": num,
                            "full_title": full_title,
                            "last_date": last_date.isoformat(),
                            "last_date_str": last_date.strftime("%d.%m.%Y"),
                            "limit_date": limit_date.isoformat(),
                            "limit_date_str": limit_date.strftime("%d.%m.%Y"),
                            "days_overdue": days_diff if is_overdue else 0,
                            "days_remaining": days_remaining,
                            "is_overdue": is_overdue,
                            "is_upcoming": is_upcoming,
                            "url": f"/zamer-kp?locomotive={num}",
                        }

                        if is_overdue:
                            overdue_items.append(item)
                        else:
                            if is_upcoming:
                                upcoming_items.append(item)
                            up_to_date_items.append(item)
                    except Exception:
                        # В случае ошибки парсинга даты добавляем в список без данных
                        no_data_items.append({
                            "series": ser,
                            "number": num,
                            "full_title": full_title,
                            "url": f"/zamer-kp?locomotive={num}",
                        })
                else:
                    no_data_items.append({
                        "series": ser,
                        "number": num,
                        "full_title": full_title,
                        "url": f"/zamer-kp?locomotive={num}",
                    })

        # Сортируем просроченные локомотивы по убыванию дней просрочки (наиболее критичные вверху)
        overdue_items.sort(key=lambda x: x["days_overdue"], reverse=True)
        # Сортируем приближающиеся сроки по возрастанию оставшихся дней (скоро наступающие вверху)
        upcoming_items.sort(key=lambda x: x["days_remaining"])

    except Exception as exc:
        print(f"[overdue] Ошибка при проверке замеров КП: {exc}")

    return {
        "id": "kp",
        "title": "Замеры колесных пар тепловозов",
        "count": len(overdue_items),
        "upcoming_count": len(upcoming_items),
        "unit_label": "тепловозов",
        "items": overdue_items,
        "upcoming_items": upcoming_items,
        "no_data_items": no_data_items,
        "up_to_date_items": up_to_date_items,
    }


# Месяцы на русском для разбора таблицы repairs
_PPR_MONTHS_MAP = {
    "Январь": 1, "Февраль": 2, "Март": 3, "Апрель": 4,
    "Май": 5, "Июнь": 6, "Июль": 7, "Август": 8,
    "Сентябрь": 9, "Октябрь": 10, "Ноябрь": 11, "Декабрь": 12,
}

# Коды колонок долгосрочного графика ремонтов (16 шагов после базового КР)
_PPR_SCHEDULE_DEFAULT_CODES = [
    "ТР1", "ТР2", "ТР1", "ТР3", "ТР1", "ТР2", "ТР1", "СР",
    "ТР1", "ТР2", "ТР1", "ТР3", "ТР1", "ТР2", "ТР1", "КР",
]

# Ремонты от ТО3 и выше, закрывающие плановое ТО3
_PPR_TO3_AND_ABOVE = {"ТО3", "ТР1", "ТР2", "ТР3", "СР", "КР"}


def _normalize_ppr_code(value: str) -> str:
    """Нормализует код ремонта (латиница -> кириллица, верхний регистр, без пробелов и дефисов)."""
    text_val = str(value or "").strip().upper().replace(" ", "").replace("-", "")
    latin_map = str.maketrans({
        "A": "А", "B": "В", "C": "С", "E": "Е", "H": "Н", "K": "К",
        "M": "М", "O": "О", "P": "Р", "T": "Т", "X": "Х", "Y": "У",
    })
    return text_val.translate(latin_map)


def _ppr_add_months(base_date: dt.date, months: float) -> dt.date:
    """Прибавляет дробное число месяцев к дате (аналогично web_grafik_ppr)."""
    whole = int(months)
    frac = months - whole
    res = add_months_to_date(base_date, whole)
    if frac:
        res = res + dt.timedelta(days=round(30 * frac))
    return res


def _ppr_code_factor(code: str) -> float:
    """Коэффициент шага в 16-шаговом цикле ремонтов."""
    norm = _normalize_ppr_code(code)
    return {
        "ТР1": 1.0,
        "ТР2": 0.5,
        "ТР3": 0.25,
        "СР": 0.125,
        "КР": 0.0625,
    }.get(norm, 0.0)


def _ppr_series_key(series_name: str) -> str:
    """Нормализованный ключ серии для сопоставления с таблицей периодичности."""
    return re.sub(r"[^А-ЯA-Z0-9]", "", _normalize_ppr_code(series_name))


def _resolve_repair_schedule_year(cur, existing_tables: set[str], today: dt.date) -> int | None:
    """Определяет актуальный год таблицы repair_schedule точно так же, как модуль «График ППР» (через repair_settings.last_year)."""
    years = [
        int(r[0])
        for r in cur.execute("SELECT DISTINCT y FROM repair_schedule ORDER BY y DESC").fetchall()
        if r[0] is not None
    ]
    if not years:
        return None
    if "repair_settings" in existing_tables:
        try:
            row = cur.execute("SELECT v FROM repair_settings WHERE k='last_year'").fetchone()
            if row and str(row[0] or "").strip():
                last_y = int(str(row[0]).strip())
                if last_y in years:
                    return last_y
        except Exception:
            pass
    return today.year if today.year in years else years[0]


def _check_ppr_overdues(db_path: Path, today: dt.date) -> dict:
    """
    Проверяет просрочки и приближающиеся сроки ремонтов тепловозов (от ТО3 и выше):
      - ТР1, ТР2, ТР3, СР, КР — из «Графика ремонтов» (таблица repair_schedule);
      - ТО3 — из месячного графика ППР (таблица repairs: План без Факта).
    Тяговые агрегаты (ПЭ) исключаются — учитываются только тепловозы.
    """
    overdue_items: list[dict] = []
    upcoming_items: list[dict] = []
    end_of_next_month = get_end_of_next_month(today)

    if not db_path.exists():
        return {
            "id": "repairs",
            "title": "Ремонты тепловозов (от ТО3)",
            "count": 0,
            "upcoming_count": 0,
            "unit_label": "ремонтов",
            "items": [],
            "upcoming_items": [],
        }

    try:
        with connect_sqlite(db_path) as conn:
            conn.row_factory = None
            cur = conn.cursor()
            existing_tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}

            # --- 1. ТР1, ТР2, ТР3, СР, КР из долгосрочного «Графика ремонтов» (repair_schedule) ---
            if "repair_schedule" in existing_tables:
                target_year = _resolve_repair_schedule_year(cur, existing_tables, today)
                if target_year is not None:
                    sched_rows = cur.execute(
                        "SELECT r, k, v FROM repair_schedule WHERE y=? ORDER BY r, k",
                        (target_year,),
                    ).fetchall()
                    col_codes = list(_PPR_SCHEDULE_DEFAULT_CODES)
                    per_series: list[str] = []
                    per_values: list[list[str]] = []
                    objects: dict[int, dict] = {}

                    for r_idx_raw, key_raw, val_raw in sched_rows:
                        idx = int(r_idx_raw)
                        key = str(key_raw or "")
                        val = str(val_raw or "")
                        if idx == -1 and key.startswith("col_"):
                            try:
                                cidx = int(key[4:])
                                if 0 <= cidx < len(col_codes) and val:
                                    col_codes[cidx] = _normalize_ppr_code(val)
                            except ValueError:
                                pass
                            continue
                        if idx >= 0 and key.startswith("periodicity_series_"):
                            try:
                                sidx = int(key.rsplit("_", 1)[1])
                                while len(per_series) <= sidx:
                                    per_series.append("")
                                    per_values.append(["", "", "", "", ""])
                                per_series[sidx] = val
                            except Exception:
                                pass
                            continue
                        if idx >= 0 and key.startswith("periodicity_value_"):
                            try:
                                _, _, r_str, c_str = key.split("_", 3)
                                pr, pc = int(r_str), int(c_str)
                                while len(per_values) <= pr:
                                    per_series.append("")
                                    per_values.append(["", "", "", "", ""])
                                while len(per_values[pr]) <= pc:
                                    per_values[pr].append("")
                                per_values[pr][pc] = val
                            except Exception:
                                pass
                            continue
                        if idx < 0:
                            continue
                        obj = objects.setdefault(idx, {"series": "", "number": "", "kr_plan": "", "kr_fact": "", "plan": {}, "fact": {}})
                        if key == "series":
                            obj["series"] = val
                        elif key == "number":
                            obj["number"] = val
                        elif key == "kr_plan":
                            obj["kr_plan"] = val
                        elif key == "kr_fact":
                            obj["kr_fact"] = val
                        elif key.startswith("plan_"):
                            try:
                                obj["plan"][int(key[5:])] = val
                            except ValueError:
                                pass
                        elif key.startswith("fact_"):
                            try:
                                obj["fact"][int(key[5:])] = val
                            except ValueError:
                                pass

                    def _period_months(code: str, ser_name: str) -> float:
                        if not per_values:
                            return 0.0
                        target_k = _ppr_series_key(ser_name)
                        row_i = 0
                        for si, sname in enumerate(per_series):
                            if _ppr_series_key(sname) == target_k and target_k:
                                row_i = si
                                break
                        row_vals = per_values[row_i] if row_i < len(per_values) else []
                        c_map = {"ТР1": 0, "ТР2": 1, "ТР3": 2, "СР": 3, "КР": 4}
                        ci = c_map.get(_normalize_ppr_code(code))
                        if ci is None or ci >= len(row_vals):
                            return 0.0
                        try:
                            v = float(str(row_vals[ci]).replace(",", ".").strip())
                            return v if v > 0 else 0.0
                        except Exception:
                            return 0.0

                    for idx in sorted(objects.keys()):
                        obj = objects[idx]
                        ser = obj["series"].strip()
                        num = obj["number"].strip()
                        if not num or not is_diesel_locomotive(ser):
                            continue

                        # Пересчитываем плановые даты цикла так же, как в «Графике ремонтов»
                        kr_fact = parse_alsn_date(obj["kr_fact"])
                        kr_plan = kr_fact or parse_alsn_date(obj["kr_plan"])
                        source_date = kr_fact or kr_plan

                        steps: list[tuple[str, dt.date | None, dt.date | None]] = [("КР", kr_plan, kr_fact)]
                        for cidx, code in enumerate(col_codes):
                            pm = _period_months(code, ser)
                            factor = _ppr_code_factor(code)
                            derived_plan = _ppr_add_months(source_date, pm * factor) if (source_date and pm > 0 and factor > 0) else None
                            plan_dt = derived_plan or parse_alsn_date(obj["plan"].get(cidx, ""))
                            fact_dt = parse_alsn_date(obj["fact"].get(cidx, ""))
                            steps.append((code, plan_dt, fact_dt))
                            source_date = fact_dt or plan_dt or source_date

                        last_fact_idx = -1
                        for si, (_, _, f_dt) in enumerate(steps):
                            if f_dt is not None:
                                last_fact_idx = si

                        # Ищем ближайший невыполненный плановый ремонт после последнего факта
                        next_step = None
                        for si in range(last_fact_idx + 1, len(steps)):
                            code, p_dt, f_dt = steps[si]
                            if p_dt is not None and f_dt is None:
                                next_step = (code, p_dt)
                                break

                        if not next_step:
                            continue

                        repair_code, plan_date = next_step
                        full_title = f"{ser} №{num}" if ser else f"Тепловоз №{num}"
                        if plan_date < today:
                            overdue_items.append({
                                "series": ser,
                                "number": num,
                                "full_title": full_title,
                                "repair_code": repair_code,
                                "limit_date": plan_date.isoformat(),
                                "limit_date_str": plan_date.strftime("%d.%m.%Y"),
                                "days_overdue": (today - plan_date).days,
                                "days_remaining": 0,
                                "source": "График ремонтов",
                                "url": "/grafik-ppr",
                            })
                        elif plan_date <= end_of_next_month:
                            upcoming_items.append({
                                "series": ser,
                                "number": num,
                                "full_title": full_title,
                                "repair_code": repair_code,
                                "limit_date": plan_date.isoformat(),
                                "limit_date_str": plan_date.strftime("%d.%m.%Y"),
                                "days_overdue": 0,
                                "days_remaining": (plan_date - today).days,
                                "source": "График ремонтов",
                                "url": "/grafik-ppr",
                            })

            # --- 2. ТО3 из месячного графика ППР (таблица repairs: План без Факта) ---
            if "repairs" in existing_tables:
                check_years = sorted({today.year - 1, today.year, today.year + 1})
                placeholders = ",".join("?" for _ in check_years)
                rep_rows = cur.execute(
                    f"SELECT y, m, t, r, c, v FROM repairs WHERE y IN ({placeholders}) AND t IN ('plan', 'fact')",
                    check_years,
                ).fetchall()

                # Группируем ячейки по строкам (y, m, t, r)
                row_grid: dict[tuple[int, str, str, int], dict[int, str]] = {}
                for y_val, m_name, t_type, r_idx, c_idx, v_val in rep_rows:
                    row_grid.setdefault((int(y_val), str(m_name), str(t_type), int(r_idx)), {})[int(c_idx)] = str(v_val or "")

                fact_intervals_by_num: dict[str, list[tuple[dt.date, dt.date]]] = {}
                plan_to3_list: list[tuple[str, str, dt.date, dt.date]] = []

                for (y_val, m_name, t_type, _r_idx), cols in row_grid.items():
                    # Пропускаем исключённые из статистики строки (c == -1)
                    if -1 in cols:
                        continue
                    m_num = _PPR_MONTHS_MAP.get(m_name)
                    if not m_num:
                        continue
                    ser = cols.get(1, "").strip()
                    num = cols.get(2, "").strip()
                    if not num or not is_diesel_locomotive(ser):
                        continue

                    max_day = calendar.monthrange(y_val, m_num)[1]
                    prev_code = ""
                    start_day = 0

                    def _flush(code_str: str, s_d: int, e_d: int) -> None:
                        try:
                            s_dt = dt.date(y_val, m_num, s_d)
                            e_dt = dt.date(y_val, m_num, min(e_d, max_day))
                        except ValueError:
                            return
                        if t_type == "fact" and code_str in _PPR_TO3_AND_ABOVE:
                            fact_intervals_by_num.setdefault(num, []).append((s_dt, e_dt))
                        elif t_type == "plan" and code_str == "ТО3":
                            plan_to3_list.append((ser, num, s_dt, e_dt))

                    for d in range(1, max_day + 1):
                        code_norm = _normalize_ppr_code(cols.get(d + 3, ""))
                        if code_norm in _PPR_TO3_AND_ABOVE:
                            if code_norm != prev_code:
                                if prev_code:
                                    _flush(prev_code, start_day, d - 1)
                                prev_code = code_norm
                                start_day = d
                        else:
                            if prev_code:
                                _flush(prev_code, start_day, d - 1)
                                prev_code = ""
                    if prev_code:
                        _flush(prev_code, start_day, max_day)

                # Контролируем плановые ТО3 за текущий год (или последние 60 дней) и до конца следующего месяца
                overdue_window_start = min(dt.date(today.year, 1, 1), today - dt.timedelta(days=60))
                seen_to3: set[tuple[str, dt.date]] = set()
                for ser, num, s_dt, e_dt in sorted(plan_to3_list, key=lambda x: (x[1], x[2])):
                    if e_dt < overdue_window_start or s_dt > end_of_next_month:
                        continue
                    if (num, s_dt) in seen_to3:
                        continue
                    seen_to3.add((num, s_dt))

                    # Считаем ТО3 выполненным, если по факту есть ТО3 (или более крупный ремонт) не ранее чем за 15 дней до плана
                    facts = fact_intervals_by_num.get(num, [])
                    is_done = any(f_end >= (s_dt - dt.timedelta(days=15)) for _, f_end in facts)
                    if is_done:
                        continue

                    full_title = f"{ser} №{num}" if ser else f"Тепловоз №{num}"
                    if e_dt < today:
                        overdue_items.append({
                            "series": ser,
                            "number": num,
                            "full_title": full_title,
                            "repair_code": "ТО3",
                            "limit_date": s_dt.isoformat(),
                            "limit_date_str": s_dt.strftime("%d.%m.%Y"),
                            "days_overdue": (today - e_dt).days,
                            "days_remaining": 0,
                            "source": "Месячный график",
                            "url": "/grafik-ppr",
                        })
                    elif s_dt <= end_of_next_month:
                        upcoming_items.append({
                            "series": ser,
                            "number": num,
                            "full_title": full_title,
                            "repair_code": "ТО3",
                            "limit_date": s_dt.isoformat(),
                            "limit_date_str": s_dt.strftime("%d.%m.%Y"),
                            "days_overdue": 0,
                            "days_remaining": max(0, (s_dt - today).days),
                            "source": "Месячный график",
                            "url": "/grafik-ppr",
                        })

        overdue_items.sort(key=lambda x: x["days_overdue"], reverse=True)
        upcoming_items.sort(key=lambda x: x["days_remaining"])

    except Exception as exc:
        print(f"[overdue] Ошибка при проверке ремонтов тепловозов: {exc}")

    return {
        "id": "repairs",
        "title": "Ремонты тепловозов (от ТО3)",
        "count": len(overdue_items),
        "upcoming_count": len(upcoming_items),
        "unit_label": "ремонтов",
        "items": overdue_items,
        "upcoming_items": upcoming_items,
    }


def _check_edu_overdues(db_path: Path, today: dt.date) -> dict:
    """
    Проверяет просроченные и приближающиеся сроки обучения/проверки знаний сотрудников
    из таблиц employee_trainings и training_columns (только активные сотрудники без даты выбытия).
    """
    overdue_items: list[dict] = []
    upcoming_items: list[dict] = []
    end_of_next_month = get_end_of_next_month(today)

    if not db_path.exists():
        return {
            "id": "edu",
            "title": "Обучение сотрудников",
            "count": 0,
            "upcoming_count": 0,
            "unit_label": "записей",
            "items": [],
            "upcoming_items": [],
        }

    try:
        with connect_sqlite(db_path) as conn:
            conn.row_factory = None
            cur = conn.cursor()
            existing_tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
            if "employee_trainings" not in existing_tables:
                return {
                    "id": "edu",
                    "title": "Обучение сотрудников",
                    "count": 0,
                    "upcoming_count": 0,
                    "unit_label": "записей",
                    "items": [],
                    "upcoming_items": [],
                }

            # Периодичность по умолчанию для каждого вида обучения
            col_periods: dict[str, int] = {}
            if "training_columns" in existing_tables:
                for name_raw, per_raw in cur.execute("SELECT name, COALESCE(period_months, 12) FROM training_columns").fetchall():
                    if name_raw:
                        col_periods[str(name_raw).strip()] = int(per_raw or 12)

            # Активные сотрудники за последний год (без даты увольнения/перевода)
            active_emps: dict[str, tuple[str, int]] = {}
            if "employees" in existing_tables:
                y_row = cur.execute("SELECT MAX(y) FROM employees").fetchone()
                max_y = int(y_row[0]) if y_row and y_row[0] is not None else today.year
                for tab_raw, name_raw, exc_raw in cur.execute(
                    "SELECT tab_num, name, COALESCE(exclude_date, '') FROM employees WHERE y=?",
                    (max_y,),
                ).fetchall():
                    if str(exc_raw or "").strip():
                        continue
                    t_key = str(tab_raw or "").strip()
                    n_val = str(name_raw or "").strip()
                    if not t_key:
                        continue
                    digits = "".join(ch for ch in (t_key or n_val) if ch.isdigit())
                    num_part = int(digits) if digits else 0
                    anon_name = f"Работник №{num_part}" if num_part else n_val
                    active_emps[t_key] = (anon_name, num_part)

            rows = cur.execute(
                "SELECT tab_num, training_type, last_date, period_months, COALESCE(cert_num, '') FROM employee_trainings WHERE TRIM(COALESCE(last_date, '')) <> ''"
            ).fetchall()

            for tab_raw, ttype_raw, ldate_raw, per_raw, cert_raw in rows:
                t_key = str(tab_raw or "").strip()
                if active_emps and t_key not in active_emps:
                    continue
                # Исключаем записи со статусами «не годен» и «не требуется» (даже если ранее была дата сдачи)
                norm_cert = str(cert_raw or "").strip().lower().rstrip(".")
                norm_last = str(ldate_raw or "").strip().lower().rstrip(".")
                if norm_cert in ("не годен", "не требуется") or norm_last in ("не годен", "не требуется"):
                    continue
                ttype = str(ttype_raw or "").strip().replace("\n", " ")
                last_dt = parse_alsn_date(str(ldate_raw or "").strip()[:10])
                if not last_dt:
                    continue
                period_m = int(per_raw or 0) if per_raw is not None else 0
                if period_m <= 0:
                    period_m = col_periods.get(str(ttype_raw or "").strip(), 12)
                if period_m <= 0:
                    continue

                next_dt = add_months_to_date(last_dt, period_m)
                emp_label, emp_num = active_emps.get(t_key, (t_key, 0))

                if next_dt < today:
                    overdue_items.append({
                        "tab_num": t_key,
                        "emp_num": emp_num,
                        "emp_name": emp_label,
                        "training_type": ttype,
                        "last_date_str": last_dt.strftime("%d.%m.%Y"),
                        "limit_date": next_dt.isoformat(),
                        "limit_date_str": next_dt.strftime("%d.%m.%Y"),
                        "days_overdue": (today - next_dt).days,
                        "days_remaining": 0,
                        "url": "/edu",
                    })
                elif next_dt <= end_of_next_month:
                    upcoming_items.append({
                        "tab_num": t_key,
                        "emp_num": emp_num,
                        "emp_name": emp_label,
                        "training_type": ttype,
                        "last_date_str": last_dt.strftime("%d.%m.%Y"),
                        "limit_date": next_dt.isoformat(),
                        "limit_date_str": next_dt.strftime("%d.%m.%Y"),
                        "days_overdue": 0,
                        "days_remaining": (next_dt - today).days,
                        "url": "/edu",
                    })

        overdue_items.sort(key=lambda x: x["days_overdue"], reverse=True)
        upcoming_items.sort(key=lambda x: x["days_remaining"])
    except Exception as exc:
        print(f"[overdue] Ошибка при проверке обучения: {exc}")

    return {
        "id": "edu",
        "title": "Обучение сотрудников",
        "count": len(overdue_items),
        "upcoming_count": len(upcoming_items),
        "unit_label": "записей",
        "items": overdue_items,
        "upcoming_items": upcoming_items,
    }


def _check_alsn_overdues(db_path: Path, today: dt.date) -> dict:
    """
    Проверяет просрочки и приближающиеся сроки поверки приборов безопасности АЛСН из базы данных alsn.db.
    Прибор считается просроченным, если следующая дата поверки меньше сегодняшней даты.
    Прибор считается приближающимся к просрочке, если срок поверки наступает в текущем или следующем календарном месяце.
    """
    overdue_items = []
    upcoming_items = []
    no_data_items = []
    up_to_date_items = []
    repair_items = []

    if not db_path.exists():
        return {
            "id": "alsn",
            "title": "Приборы безопасности АЛСН",
            "count": 0,
            "upcoming_count": 0,
            "unit_label": "приборов",
            "items": [],
            "upcoming_items": [],
            "no_data_items": [],
            "up_to_date_items": [],
            "repair_items": [],
        }

    try:
        with connect_sqlite(db_path) as conn:
            conn.row_factory = None
            cur = conn.cursor()

            # Определяем имена таблиц АЛСН (единая БД использует alsn_locomotives/alsn_warehouse)
            existing_tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
            loco_table = "alsn_locomotives" if "alsn_locomotives" in existing_tables else "locomotives"
            wh_table = "alsn_warehouse" if "alsn_warehouse" in existing_tables else "warehouse"

            # Индекс принадлежности приборов локомотивам для определения местонахождения
            loco_map = {}
            try:
                for row in cur.execute(f"SELECT series, number, devices_json FROM {loco_table}").fetchall():
                    ser = str(row[0] or "").strip()
                    num = str(row[1] or "").strip()
                    loco_label = f"{ser} №{num}".strip() if ser and num else (num or ser)
                    try:
                        devs = json.loads(row[2] or "[]")
                        for d in devs:
                            if isinstance(d, dict):
                                dt_type = str(d.get("type") or "").strip().lower()
                                dt_num = str(d.get("number") or "").strip().lower()
                                if dt_num:
                                    c_num = dt_num.lstrip("0") or "0"
                                    if dt_type:
                                        loco_map[(dt_type, dt_num)] = loco_label
                                        loco_map[(dt_type, c_num)] = loco_label
                                    loco_map[("*", dt_num)] = loco_label
                                    loco_map[("*", c_num)] = loco_label
                    except Exception:
                        pass
            except Exception:
                pass

            # Проверяем структуру таблицы склада АЛСН и наличие столбца in_repair
            cur = conn.cursor()
            wh_cols = [r[1] for r in cur.execute(f"PRAGMA table_info({wh_table})").fetchall()]
            has_in_repair = "in_repair" in wh_cols
            cols_query = "type, number, verification_date, periodicity, next_verification_date, location"
            if has_in_repair:
                cols_query += ", in_repair"

            # Выбираем приборы безопасности со склада
            wh_rows = cur.execute(
                f"""
                SELECT {cols_query}
                FROM {wh_table}
                ORDER BY sort_order ASC, id ASC
                """
            ).fetchall()

            repair_items = []

            for row in wh_rows:
                dev_type = str(row[0] or "").strip()
                dev_num = str(row[1] or "").strip()
                # Пропускаем пустые строки
                if not dev_type and not dev_num:
                    continue

                # Определение текущего местонахождения (на локомотиве или в депо)
                dt_l = dev_type.lower()
                dn_l = dev_num.lower()
                cn_l = dn_l.lstrip("0") or "0"
                loc = (
                    loco_map.get((dt_l, dn_l))
                    or loco_map.get((dt_l, cn_l))
                    or loco_map.get(("*", dn_l))
                    or loco_map.get(("*", cn_l))
                    or str(row[5] or "").strip()
                    or "Депо"
                )

                # Проверка признака нахождения в ремонте
                raw_repair = row[6] if (has_in_repair and len(row) > 6) else 0
                in_repair = raw_repair in (1, "1", True, "true", "True")

                full_title = f"{dev_type} №{dev_num}".strip() if dev_type and dev_num else (dev_num or dev_type)

                # Приборы, находящиеся в ремонте, не учитываются в просрочках
                if in_repair:
                    repair_items.append({
                        "type": dev_type,
                        "number": dev_num,
                        "full_title": full_title,
                        "location": loc,
                        "in_repair": True,
                        "url": "/alsn",
                    })
                    continue

                ver_date_str = str(row[2] or "").strip()
                periodicity_str = str(row[3] or "").strip()
                next_date_str = str(row[4] or "").strip()

                ver_date = parse_alsn_date(ver_date_str)
                next_date = parse_alsn_date(next_date_str)

                # Если следующая дата поверки не указана, но есть дата поверки и периодичность — вычисляем
                if not next_date and ver_date and periodicity_str:
                    try:
                        p_months = int(periodicity_str)
                        if p_months > 0:
                            next_date = add_months_to_date(ver_date, p_months)
                    except Exception:
                        pass

                full_title = f"{dev_type} №{dev_num}".strip() if dev_type and dev_num else (dev_num or dev_type)

                if next_date:
                    is_overdue = next_date < today
                    days_diff = (today - next_date).days
                    days_remaining = (next_date - today).days if not is_overdue else 0
                    end_of_next_month = get_end_of_next_month(today)
                    is_upcoming = not is_overdue and next_date <= end_of_next_month

                    item = {
                        "type": dev_type,
                        "number": dev_num,
                        "full_title": full_title,
                        "location": loc,
                        "verification_date": ver_date.isoformat() if ver_date else "",
                        "verification_date_str": ver_date.strftime("%d.%m.%Y") if ver_date else ver_date_str,
                        "limit_date": next_date.isoformat(),
                        "limit_date_str": next_date.strftime("%d.%m.%Y"),
                        "days_overdue": days_diff if is_overdue else 0,
                        "days_remaining": days_remaining,
                        "is_overdue": is_overdue,
                        "is_upcoming": is_upcoming,
                        "url": "/alsn",
                    }

                    if is_overdue:
                        overdue_items.append(item)
                    else:
                        if is_upcoming:
                            upcoming_items.append(item)
                        up_to_date_items.append(item)
                else:
                    no_data_items.append({
                        "type": dev_type,
                        "number": dev_num,
                        "full_title": full_title,
                        "location": loc,
                        "url": "/alsn",
                    })

        # Сортируем просроченные приборы по убыванию дней просрочки (наиболее критичные вверху)
        overdue_items.sort(key=lambda x: x["days_overdue"], reverse=True)
        # Сортируем приближающиеся сроки по возрастанию оставшихся дней (скоро наступающие вверху)
        upcoming_items.sort(key=lambda x: x["days_remaining"])

    except Exception as exc:
        print(f"[overdue] Ошибка при проверке приборов АЛСН: {exc}")

    return {
        "id": "alsn",
        "title": "Приборы безопасности АЛСН",
        "count": len(overdue_items),
        "upcoming_count": len(upcoming_items),
        "unit_label": "приборов",
        "items": overdue_items,
        "upcoming_items": upcoming_items,
        "no_data_items": no_data_items,
        "up_to_date_items": up_to_date_items,
        "repair_items": repair_items,
    }


def _check_equipment_overdues(db_path: Path, today: dt.date) -> dict:
    """
    Проверяет просрочки и приближающиеся сроки проверок и испытаний оборудования и инструмента из equipment.db.
    Оборудование считается просроченным, если следующая дата проверки меньше сегодняшней даты.
    Оборудование считается приближающимся к просрочке, если срок проверки наступает в текущем или следующем календарном месяце.
    Оборудование с отметкой 'В ремонте' исключается из подсчета просрочек.
    """
    overdue_items = []
    upcoming_items = []
    no_data_items = []
    up_to_date_items = []
    repair_items = []

    if not db_path.exists():
        return {
            "id": "equipment",
            "title": "Оборудование и инструмент",
            "count": 0,
            "upcoming_count": 0,
            "unit_label": "единиц",
            "items": [],
            "upcoming_items": [],
            "no_data_items": [],
            "up_to_date_items": [],
            "repair_items": [],
        }

    try:
        with connect_sqlite(db_path) as conn:
            conn.row_factory = None
            cur = conn.cursor()

            # Проверяем наличие таблиц jacks и tools
            existing_tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
            all_records = []

            # 1. Загрузка домкратов
            if "jacks" in existing_tables:
                j_rows = cur.execute(
                    """
                    SELECT 'Домкраты', name, inv_number, 'Участок РТПС', inspector,
                           'Техническое освидетельствование', '12', test_date, next_test_date,
                           in_repair, capacity, notes
                    FROM jacks
                    ORDER BY sort_order ASC, id ASC
                    """
                ).fetchall()
                all_records.extend(j_rows)

            # 2. Загрузка электроинструмента и прочего оборудования
            if "tools" in existing_tables:
                t_rows = cur.execute(
                    """
                    SELECT category, name, inv_number, location, responsible,
                           test_type, periodicity, last_test_date, next_test_date,
                           in_repair, protocol_num, notes
                    FROM tools
                    ORDER BY sort_order ASC, id ASC
                    """
                ).fetchall()
                all_records.extend(t_rows)
            elif "equipment" in existing_tables and not all_records:
                e_rows = cur.execute(
                    """
                    SELECT category, name, inv_number, location, responsible,
                           test_type, periodicity, last_test_date, next_test_date,
                           in_repair, protocol_num, notes
                    FROM equipment
                    ORDER BY sort_order ASC, id ASC
                    """
                ).fetchall()
                all_records.extend(e_rows)

            for row in all_records:
                cat = str(row[0] or "Прочее").strip()
                name = str(row[1] or "").strip()
                inv_num = str(row[2] or "").strip()
                location = str(row[3] or "").strip() or "Участок РТПС"
                responsible = str(row[4] or "").strip()
                test_type = str(row[5] or "").strip()
                periodicity_str = str(row[6] or "").strip()
                last_date_str = str(row[7] or "").strip()
                next_date_str = str(row[8] or "").strip()
                raw_repair = row[9]
                in_repair = raw_repair in (1, "1", True, "true", "True")
                protocol_num = str(row[10] or "").strip()
                notes = str(row[11] or "").strip()

                if not name and not inv_num:
                    continue

                full_title = f"{name} (инв. №{inv_num})" if inv_num else name

                # Оборудование в ремонте не учитывается в просрочках
                if in_repair:
                    repair_items.append({
                        "category": cat,
                        "name": name,
                        "number": inv_num,
                        "full_title": full_title,
                        "location": location,
                        "responsible": responsible,
                        "in_repair": True,
                        "url": "/equipment",
                    })
                    continue

                last_date = parse_alsn_date(last_date_str)
                next_date = parse_alsn_date(next_date_str)

                # Если следующая дата проверки не указана явно, но есть последняя дата и периодичность
                if not next_date and last_date and periodicity_str:
                    try:
                        p_months = int(periodicity_str)
                        if p_months > 0:
                            next_date = add_months_to_date(last_date, p_months)
                    except Exception:
                        pass

                if next_date:
                    is_overdue = next_date < today
                    days_diff = (today - next_date).days
                    days_remaining = (next_date - today).days if not is_overdue else 0
                    end_of_next_month = get_end_of_next_month(today)
                    is_upcoming = not is_overdue and next_date <= end_of_next_month

                    item = {
                        "category": cat,
                        "name": name,
                        "number": inv_num,
                        "full_title": full_title,
                        "location": location,
                        "responsible": responsible,
                        "test_type": test_type,
                        "verification_date": last_date.isoformat() if last_date else "",
                        "verification_date_str": last_date.strftime("%d.%m.%Y") if last_date else last_date_str,
                        "limit_date": next_date.isoformat(),
                        "limit_date_str": next_date.strftime("%d.%m.%Y"),
                        "days_overdue": days_diff if is_overdue else 0,
                        "days_remaining": days_remaining,
                        "is_overdue": is_overdue,
                        "is_upcoming": is_upcoming,
                        "protocol_num": protocol_num,
                        "notes": notes,
                        "url": "/equipment",
                    }

                    if is_overdue:
                        overdue_items.append(item)
                    else:
                        if is_upcoming:
                            upcoming_items.append(item)
                        up_to_date_items.append(item)
                else:
                    no_data_items.append({
                        "category": cat,
                        "name": name,
                        "number": inv_num,
                        "full_title": full_title,
                        "location": location,
                        "url": "/equipment",
                    })

        # Сортируем просроченное оборудование по убыванию дней просрочки
        overdue_items.sort(key=lambda x: x["days_overdue"], reverse=True)
        # Сортируем приближающиеся сроки по возрастанию оставшихся дней
        upcoming_items.sort(key=lambda x: x["days_remaining"])

    except Exception as exc:
        print(f"[overdue] Ошибка при проверке оборудования: {exc}")

    return {
        "id": "equipment",
        "title": "Оборудование и инструмент",
        "count": len(overdue_items),
        "upcoming_count": len(upcoming_items),
        "unit_label": "единиц",
        "items": overdue_items,
        "upcoming_items": upcoming_items,
        "no_data_items": no_data_items,
        "up_to_date_items": up_to_date_items,
        "repair_items": repair_items,
    }


