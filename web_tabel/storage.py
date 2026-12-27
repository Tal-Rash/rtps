from __future__ import annotations

import datetime as dt
import json
import re
import sqlite3
from contextlib import contextmanager
from typing import Generator

import sys
from pathlib import Path

# Обеспечиваем доступность путей модуля и корня проекта для импортов
_ROOT = Path(__file__).resolve().parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))
if str(_ROOT.parent) not in sys.path:
    sys.path.insert(0, str(_ROOT.parent))

# Импорт констант и системных утилит
try:
    from .constants import (
        DB_FILE,
        DB_LOCK,
        MONTH_NAMES,
        ROOT,
    )
except (ImportError, ValueError):
    from constants import (
        DB_FILE,
        DB_LOCK,
        MONTH_NAMES,
        ROOT,
    )

from rtps_common import connect_sqlite

# Базовые праздничные дни РФ
FIXED_HOLIDAYS = {
    (1, 1), (1, 2), (1, 3), (1, 4), (1, 5), (1, 6), (1, 7), (1, 8),
    (2, 23), (3, 8), (5, 1), (5, 9), (6, 12), (11, 4),
}


@contextmanager
def conn() -> Generator[sqlite3.Connection, None, None]:
    """Безопасный контекстный менеджер соединения SQLite с гарантированным закрытием."""
    connection = connect_sqlite(DB_FILE)
    connection.row_factory = sqlite3.Row
    try:
        yield connection
    finally:
        connection.close()


def text(value) -> str:
    """Безопасное приведение значения к строке."""
    return "" if value is None else str(value)


def init_db() -> None:
    """Инициализация таблиц базы данных и выполнение миграций структуры."""
    DB_FILE.parent.mkdir(parents=True, exist_ok=True)
    with conn() as connection:
        cur = connection.cursor()
        with connection:
            cur.execute("CREATE TABLE IF NOT EXISTS month_hints (y INT, m TEXT, hint TEXT, PRIMARY KEY(y,m))")

            # Добавляем колонку is_excluded в таблицу сотрудников при необходимости
            cur.execute("PRAGMA table_info('employees')")
            emp_cols = [c["name"] for c in cur.fetchall()]
            if "is_excluded" not in emp_cols:
                cur.execute("ALTER TABLE employees ADD COLUMN is_excluded INT DEFAULT 0")

            # Проверяем необходимость миграции табелей и отпусков со старой структуры (r -> tab_num)
            cur.execute("PRAGMA table_info('timesheet')")
            cols = [c["name"] for c in cur.fetchall()]
            if "tab_num" not in cols and "r" in cols:
                print("Автомиграция табеля и отпусков на tab_num...")
                years = cur.execute("SELECT DISTINCT y FROM employees").fetchall()
                for y_row in years:
                    year = y_row["y"]

                    # 1. Миграция табеля
                    ts_rows = cur.execute("SELECT m, r, c, v FROM timesheet WHERE y=?", (year,)).fetchall()
                    ts_r_to_tab = {}
                    for row in ts_rows:
                        if row["c"] == 3 and len(str(row["v"])) > 3:
                            ts_r_to_tab[(row["m"], row["r"])] = str(row["v"])

                    cur.execute(
                        "CREATE TABLE IF NOT EXISTS timesheet_new (y INT, m TEXT, tab_num TEXT, c INT, v TEXT, PRIMARY KEY(y,m,tab_num,c))"
                    )
                    for row in ts_rows:
                        m = row["m"]
                        r = row["r"]
                        c = row["c"]
                        v = row["v"]
                        if c >= 4:
                            tab_num = ts_r_to_tab.get((m, r))
                            if tab_num:
                                cur.execute(
                                    "INSERT OR REPLACE INTO timesheet_new (y, m, tab_num, c, v) VALUES (?, ?, ?, ?, ?)",
                                    (year, m, tab_num, c - 3, v),
                                )

                    # 2. Миграция отпусков
                    vac_rows = cur.execute("SELECT r, c, v FROM vacations WHERE y=?", (year,)).fetchall()
                    vac_r_to_tab = {}
                    for row in vac_rows:
                        if row["c"] == 0 and len(str(row["v"])) > 3:
                            vac_r_to_tab[row["r"]] = str(row["v"])

                    cur.execute(
                        "CREATE TABLE IF NOT EXISTS vacations_new (y INT, tab_num TEXT, c INT, v TEXT, PRIMARY KEY(y,tab_num,c))"
                    )
                    for row in vac_rows:
                        r = row["r"]
                        c = row["c"]
                        v = row["v"]
                        if c >= 1:
                            tab_num = vac_r_to_tab.get(r)
                            if tab_num:
                                cur.execute(
                                    "INSERT OR REPLACE INTO vacations_new (y, tab_num, c, v) VALUES (?, ?, ?, ?)",
                                    (year, tab_num, c - 1, v),
                                )

                cur.execute("DROP TABLE IF EXISTS timesheet")
                cur.execute("ALTER TABLE timesheet_new RENAME TO timesheet")
                cur.execute("DROP TABLE IF EXISTS vacations")
                cur.execute("ALTER TABLE vacations_new RENAME TO vacations")


def load_system_dates(year: int) -> dict[str, list[tuple[int, int]]]:
    """Загрузка производственного календаря: праздничные и перенесенные выходные дни."""
    transfer_dates: set[tuple[int, int]] = set()
    holiday_dates: set[tuple[int, int]] = set(FIXED_HOLIDAYS)
    if not DB_FILE.exists():
        return {
            "transfer": sorted(transfer_dates),
            "holiday": sorted(holiday_dates),
        }

    try:
        with conn() as connection:
            cur = connection.cursor()
            rows = cur.execute(
                "SELECT c, v FROM ts_norms_data WHERE y=? AND c IN (6, 7)",
                (year,),
            ).fetchall()
            for col_idx, raw_text in rows:
                if not raw_text:
                    continue
                parsed_text = str(raw_text).replace(";", "\n").replace(",", "\n")
                for line in parsed_text.splitlines():
                    line = line.strip()
                    if not line:
                        continue
                    parts = line.split(".")
                    if len(parts) >= 2:
                        try:
                            d, m = int(parts[0]), int(parts[1])
                            if col_idx == 6:
                                transfer_dates.add((m, d))
                            elif col_idx == 7:
                                holiday_dates.add((m, d))
                        except ValueError:
                            pass
    except Exception:
        pass

    return {
        "transfer": sorted(transfer_dates),
        "holiday": sorted(holiday_dates),
    }


def _canonical_emp_id(raw_tab, raw_name="") -> str:
    """Приводит идентификатор сотрудника к единому формату ID_XXX."""
    t = text(raw_tab).strip()
    if t.upper().startswith("ID_"):
        digits = "".join(ch for ch in t if ch.isdigit())
        if digits:
            return f"ID_{int(digits):03d}"
    # Если ID не указан в tab_num, пробуем извлечь номер из обезличенного имени
    n = text(raw_name).strip()
    if n.startswith("Работник №") or n.startswith("СотрудникПолн №"):
        digits = "".join(ch for ch in n if ch.isdigit())
        if digits:
            return f"ID_{int(digits):03d}"
    return ""


def fetch_employees_for_year(cur: sqlite3.Cursor, year: int) -> list[sqlite3.Row]:
    """Загрузка списка сотрудников за указанный год с резервным переходом на ближайший доступный год."""
    query = (
        "SELECT pos, name, tab_num, milk, milk_issue, full_name, milk_note, "
        "is_excluded, hire_date, exclude_date, vacation_days "
        "FROM employees WHERE y=? ORDER BY rowid"
    )
    emp_rows = cur.execute(query, (year,)).fetchall()
    if emp_rows:
        return emp_rows

    # Если за выбранный год записей нет, берем последний доступный год до запрошенного (например, 2027 -> 2026)
    fallback_row = cur.execute(
        "SELECT MAX(y) AS y FROM employees WHERE y <= ?",
        (year,),
    ).fetchone()
    fallback_year = fallback_row["y"] if fallback_row and fallback_row["y"] is not None else None

    # Если и более ранних лет нет (например, открыт 2025 при наличии только 2026), берем ближайший последующий год
    if fallback_year is None:
        fallback_row = cur.execute("SELECT MIN(y) AS y FROM employees").fetchone()
        fallback_year = fallback_row["y"] if fallback_row and fallback_row["y"] is not None else None

    if fallback_year is None:
        return []

    return cur.execute(query, (fallback_year,)).fetchall()


def load_state(year: int, month: int) -> dict:
    """Загрузка полного состояния табеля за указанный год и месяц."""
    with DB_LOCK, conn() as connection:
        cur = connection.cursor()

        # Автоматическая миграция дополнительных колонок
        try:
            cur.execute("SELECT exclude_date FROM employees LIMIT 1")
        except sqlite3.OperationalError:
            try:
                cur.execute("ALTER TABLE employees ADD COLUMN exclude_date TEXT DEFAULT ''")
                connection.commit()
            except Exception:
                pass
            try:
                cur.execute("ALTER TABLE employees ADD COLUMN hire_date TEXT DEFAULT ''")
                connection.commit()
            except Exception:
                pass
        try:
            cur.execute("SELECT vacation_days FROM employees LIMIT 1")
        except sqlite3.OperationalError:
            try:
                cur.execute("ALTER TABLE employees ADD COLUMN vacation_days INT DEFAULT 28")
                connection.commit()
            except Exception:
                pass

        employees = []
        try:
            emp_rows = fetch_employees_for_year(cur, year)
            for idx, r in enumerate(emp_rows, start=1):
                emp_id = _canonical_emp_id(r["tab_num"], r["name"])
                if emp_id:
                    num_part = int(emp_id.split("_", 1)[1])
                else:
                    num_part = idx
                    emp_id = f"ID_{num_part:03d}"

                anon_short = f"Работник №{num_part}"
                anon_full = f"СотрудникПолн №{num_part}"
                anon_pos = f"Должность №{num_part}"

                row_dict = dict(r)
                v_days = int(row_dict.get("vacation_days") or 28) if row_dict.get("vacation_days") is not None else 28

                employees.append(
                    {
                        "id": emp_id,
                        "pos": anon_pos,
                        "name": anon_short,
                        "tab_num": emp_id,
                        "milk": int(r["milk"] or 0),
                        "milk_issue": int(r["milk_issue"] or 0),
                        "full_name": anon_full,
                        "milk_note": text(r["milk_note"]),
                        "is_excluded": int(row_dict.get("is_excluded", 0) or 0),
                        "hire_date": text(row_dict.get("hire_date", "")),
                        "exclude_date": text(row_dict.get("exclude_date", "")),
                        "vacation_days": v_days,
                    }
                )
        except Exception:
            pass

        timesheet = {}
        try:
            m_str = MONTH_NAMES[month] if 1 <= month <= 12 else str(month)
            ts_rows = cur.execute(
                "SELECT tab_num, c, v FROM timesheet WHERE y=? AND m=?",
                (year, m_str),
            ).fetchall()
            for r in ts_rows:
                timesheet.setdefault(text(r["tab_num"]), {})[int(r["c"])] = text(r["v"])
        except Exception:
            pass

        vacations = {}
        try:
            vac_rows = cur.execute("SELECT tab_num, c, v FROM vacations WHERE y=?", (year,)).fetchall()
            for r in vac_rows:
                vacations.setdefault(text(r["tab_num"]), {})[int(r["c"])] = text(r["v"])
        except Exception:
            pass

        # Вспомогательное приведение даты (YYYY-MM-DD или DD.MM.YYYY) к ISO-формату YYYY-MM-DD
        def _to_iso_date(raw_val: str) -> str:
            s_val = text(raw_val).strip()
            if not s_val:
                return ""
            m_iso = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})", s_val)
            if m_iso:
                return f"{int(m_iso.group(1)):04d}-{int(m_iso.group(2)):02d}-{int(m_iso.group(3)):02d}"
            m_ru = re.match(r"^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$", s_val)
            if m_ru:
                d_num, m_num, y_num = int(m_ru.group(1)), int(m_ru.group(2)), int(m_ru.group(3))
                if y_num < 100:
                    y_num += 2000
                return f"{y_num:04d}-{m_num:02d}-{d_num:02d}"
            return ""

        # Загружаем отпуска за год по ID сотрудника с приоритетом:
        # 1) vacations_schedule, 2) активная версия vacation_versions, 3) vacations_archive, 4) таблица vacations (опционально)
        def _load_year_vacations(target_y: int, include_manual_table: bool = False) -> dict[str, list[dict]]:
            by_emp: dict[str, list[dict]] = {}

            # 1. Таблица vacations_schedule (текущий график отпусков)
            try:
                sched_rows = cur.execute(
                    "SELECT tab_num, name, vacations_json FROM vacations_schedule WHERE y=?",
                    (target_y,),
                ).fetchall()
                for r in sched_rows:
                    try:
                        v_list = json.loads(r["vacations_json"] or "[]")
                    except Exception:
                        v_list = []
                    if not isinstance(v_list, list) or not v_list:
                        continue
                    emp_id = _canonical_emp_id(r["tab_num"], r["name"])
                    if emp_id:
                        by_emp.setdefault(emp_id, []).extend(v_list)
            except Exception:
                pass

            # 2. Активная версия в vacation_versions (для сотрудников, которых нет в vacations_schedule)
            try:
                ver_row = cur.execute(
                    "SELECT data_json FROM vacation_versions WHERE y=? AND COALESCE(is_active, 0) = 1 ORDER BY id DESC LIMIT 1",
                    (target_y,),
                ).fetchone()
                if ver_row and ver_row["data_json"]:
                    ver_data = json.loads(ver_row["data_json"] or "[]")
                    if isinstance(ver_data, list):
                        for item in ver_data:
                            if not isinstance(item, dict):
                                continue
                            v_list = item.get("vacations") or []
                            if not isinstance(v_list, list) or not v_list:
                                continue
                            emp_id = _canonical_emp_id(item.get("tab_num"), item.get("name"))
                            if emp_id and emp_id not in by_emp:
                                by_emp[emp_id] = list(v_list)
            except Exception:
                pass

            # 3. Архив фактических отпусков vacations_archive (для сотрудников без записей в графике)
            try:
                arc_rows = cur.execute(
                    "SELECT tab_num, name, start_date, end_date, days FROM vacations_archive WHERE y=?",
                    (target_y,),
                ).fetchall()
                arc_by_emp: dict[str, list[dict]] = {}
                for r in arc_rows:
                    s_iso = _to_iso_date(r["start_date"])
                    e_iso = _to_iso_date(r["end_date"])
                    if not s_iso or not e_iso:
                        continue
                    emp_id = _canonical_emp_id(r["tab_num"], r["name"])
                    if emp_id:
                        arc_by_emp.setdefault(emp_id, []).append(
                            {"start": s_iso, "end": e_iso, "days": int(r["days"] or 0)}
                        )
                for emp_id, v_list in arc_by_emp.items():
                    if emp_id not in by_emp:
                        by_emp[emp_id] = v_list
            except Exception:
                pass

            # 4. Вкладка «Отпуска» табеля (таблица vacations) — используется как резерв для переходящих отпусков прошлого года
            if include_manual_table:
                try:
                    man_rows = cur.execute(
                        "SELECT tab_num, c, v FROM vacations WHERE y=?",
                        (target_y,),
                    ).fetchall()
                    man_cols: dict[str, dict[int, str]] = {}
                    for r in man_rows:
                        emp_id = _canonical_emp_id(r["tab_num"], "")
                        if emp_id:
                            man_cols.setdefault(emp_id, {})[int(r["c"])] = text(r["v"])
                    for emp_id, cols_map in man_cols.items():
                        if emp_id in by_emp:
                            continue
                        v_list: list[dict] = []
                        for c_start, c_end, c_days in ((1, 2, 3), (5, 6, 7), (9, 10, 11)):
                            s_iso = _to_iso_date(cols_map.get(c_start, ""))
                            e_iso = _to_iso_date(cols_map.get(c_end, ""))
                            if s_iso and e_iso:
                                try:
                                    d_cnt = int(cols_map.get(c_days, "0") or 0)
                                except ValueError:
                                    d_cnt = 0
                                v_list.append({"start": s_iso, "end": e_iso, "days": d_cnt})
                        if v_list:
                            by_emp[emp_id] = v_list
                except Exception:
                    pass

            return by_emp

        # Отпуска текущего года из Графика отпусков / архива
        schedule_vacations: dict[str, list[dict]] = _load_year_vacations(year, include_manual_table=False)

        # Переходящие отпуска с прошлого года (оканчивающиеся в текущем году, например декабрь 2026 -> январь 2027)
        carryover_vacations: dict[str, list[dict]] = {}
        year_start_iso = f"{year:04d}-01-01"
        prev_year_vacs = _load_year_vacations(year - 1, include_manual_table=True)
        for emp_id, v_list in prev_year_vacs.items():
            seen_periods: set[tuple[str, str]] = set()
            carried: list[dict] = []
            for vac in v_list:
                if not isinstance(vac, dict):
                    continue
                s_iso = _to_iso_date(vac.get("start", ""))
                e_iso = _to_iso_date(vac.get("end", ""))
                if not s_iso or not e_iso:
                    continue
                if e_iso >= year_start_iso:
                    key = (s_iso, e_iso)
                    if key not in seen_periods:
                        seen_periods.add(key)
                        carried.append({"start": s_iso, "end": e_iso, "days": int(vac.get("days") or 0)})
            if carried:
                carryover_vacations[emp_id] = carried

        # Загружаем больничные дни ('Б', 'БН') за весь год для продления отпусков между месяцами
        sick_days: dict[str, list[str]] = {}
        try:
            month_to_num = {name: idx for idx, name in enumerate(MONTH_NAMES) if idx > 0}
            sick_rows = cur.execute(
                "SELECT tab_num, m, c FROM timesheet WHERE y=? AND UPPER(TRIM(v)) IN ('Б', 'БН')",
                (year,),
            ).fetchall()
            for r in sick_rows:
                m_idx = month_to_num.get(text(r["m"]))
                if m_idx:
                    t_num = text(r["tab_num"])
                    sick_days.setdefault(t_num, []).append(f"{m_idx}-{int(r['c'])}")
        except Exception:
            pass

        ts_norms_data = {}
        try:
            norms_rows = cur.execute("SELECT r, c, v FROM ts_norms_data WHERE y=?", (year,)).fetchall()
            for r in norms_rows:
                ts_norms_data.setdefault(int(r["r"]), {})[int(r["c"])] = text(r["v"])
        except Exception:
            pass

        month_hint = ""
        try:
            hint_row = cur.execute("SELECT v FROM ts_settings WHERE k='month_hint'").fetchone()
            if hint_row:
                month_hint = str(hint_row["v"])
        except Exception:
            pass

    return {
        "system_dates": load_system_dates(year),
        "year": year,
        "month": month,
        "employees": employees,
        "timesheet": timesheet,
        "vacations": vacations,
        "schedule_vacations": schedule_vacations,
        "carryover_vacations": carryover_vacations,
        "sick_days": sick_days,
        "ts_norms_data": ts_norms_data,
        "month_hint": month_hint,
    }


def save_state(payload: dict) -> dict:
    """Сохранение состояния табеля, сотрудников, отпусков и норм в базу данных."""
    year = int(payload.get("year", dt.date.today().year))
    month = int(payload.get("month", dt.date.today().month))
    timesheet = payload.get("timesheet")
    employees = payload.get("employees")
    vacations = payload.get("vacations")
    ts_norms_data = payload.get("ts_norms_data")
    month_hint = payload.get("month_hint")

    with DB_LOCK, conn() as connection:
        cur = connection.cursor()
        with connection:
            if timesheet is not None:
                m_str = MONTH_NAMES[month] if 1 <= month <= 12 else str(month)
                cur.execute("DELETE FROM timesheet WHERE y=? AND m=?", (year, m_str))
                insert_ts = []
                if isinstance(timesheet, dict):
                    for tab_num, row_data in timesheet.items():
                        if not row_data:
                            continue
                        for c, v in row_data.items():
                            if v:
                                # После числа в ячейке табеля разрешается только буква М (убираем Э и другие символы)
                                cleaned = str(v).strip()
                                num_match = re.match(r"^(\d+(?:[.,]\d*)?)(.*)$", cleaned)
                                if num_match:
                                    num_part = num_match.group(1).replace(".", ",")
                                    suffix = num_match.group(2)
                                    m_match = re.match(r"^\s*([МмMm])", suffix) if suffix else None
                                    cleaned = f"{num_part}{m_match.group(1)}" if m_match else num_part
                                if cleaned:
                                    insert_ts.append((year, m_str, str(tab_num), int(c), cleaned))
                cur.executemany("INSERT INTO timesheet(y, m, tab_num, c, v) VALUES(?,?,?,?,?)", insert_ts)

            if employees is not None:
                # Читаем существующие метаданные (отпуск, признак исключения) из БД,
                # чтобы не потерять дни отпуска, настроенные в Справочнике
                existing_meta = {}
                for er in cur.execute("SELECT tab_num, name, vacation_days, is_excluded FROM employees WHERE y=?", (year,)).fetchall():
                    t_key = text(er["tab_num"]).strip()
                    n_key = text(er["name"]).strip()
                    row_data = (er["vacation_days"], er["is_excluded"])
                    if t_key:
                        existing_meta[t_key] = row_data
                    if n_key:
                        existing_meta[n_key] = row_data

                cur.execute("DELETE FROM employees WHERE y=?", (year,))
                insert_emp = []
                for emp in employees:
                    tab_val = text(emp.get("tab_num", "")).strip()
                    name_val = text(emp.get("name", "")).strip()

                    # Сохраняем vacation_days (из переданного объекта или сохраняем текущее из БД)
                    v_days = emp.get("vacation_days")
                    if v_days is None:
                        meta = existing_meta.get(tab_val) or existing_meta.get(name_val)
                        if meta and meta[0] is not None:
                            v_days = meta[0]
                        else:
                            v_days = 28
                    try:
                        v_days = int(v_days)
                    except Exception:
                        v_days = 28

                    # Сохраняем is_excluded
                    is_exc = emp.get("is_excluded")
                    if is_exc is None:
                        meta = existing_meta.get(tab_val) or existing_meta.get(name_val)
                        if meta and meta[1] is not None:
                            is_exc = meta[1]
                        else:
                            is_exc = 0
                    try:
                        is_exc = int(is_exc)
                    except Exception:
                        is_exc = 0

                    insert_emp.append(
                        (
                            year,
                            emp.get("pos", ""),
                            emp.get("name", ""),
                            emp.get("tab_num", ""),
                            emp.get("milk", 0),
                            emp.get("milk_issue", 0),
                            emp.get("full_name", ""),
                            emp.get("milk_note", ""),
                            emp.get("hire_date", ""),
                            emp.get("exclude_date", ""),
                            v_days,
                            is_exc,
                        )
                    )
                cur.executemany(
                    "INSERT INTO employees(y, pos, name, tab_num, milk, milk_issue, full_name, milk_note, hire_date, exclude_date, vacation_days, is_excluded) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    insert_emp,
                )

            if vacations is not None:
                cur.execute("DELETE FROM vacations WHERE y=?", (year,))
                insert_vac = []
                if isinstance(vacations, dict):
                    for tab_num, row_data in vacations.items():
                        if not row_data:
                            continue
                        for c, v in row_data.items():
                            if v:
                                insert_vac.append((year, str(tab_num), int(c), str(v)))
                cur.executemany("INSERT INTO vacations(y, tab_num, c, v) VALUES(?,?,?,?)", insert_vac)

            if ts_norms_data is not None:
                cur.execute("DELETE FROM ts_norms_data WHERE y=?", (year,))
                insert_norms = []
                if isinstance(ts_norms_data, (dict, list)):
                    items = ts_norms_data.items() if isinstance(ts_norms_data, dict) else enumerate(ts_norms_data)
                    for r_idx, row_data in items:
                        if not row_data:
                            continue
                        for c, v in row_data.items():
                            if v:
                                insert_norms.append((year, int(r_idx), int(c), str(v)))
                cur.executemany("INSERT INTO ts_norms_data(y, r, c, v) VALUES(?,?,?,?)", insert_norms)

            if month_hint is not None:
                cur.execute("INSERT OR REPLACE INTO ts_settings (k, v) VALUES ('month_hint', ?)", (str(month_hint),))

    return {"status": "ok"}
