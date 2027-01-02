"""
Модуль формирования сводной «Карточки сотрудника» на главной странице РТПС.
Собирает в одном месте (без передачи реальных ПДн с сервера — расшифровка идёт на клиенте):
  - базовые параметры сотрудника из справочника (employees);
  - отпуска за текущий год (из vacations_schedule / vacation_versions / vacations_archive / vacations);
  - обучение и удостоверения (employee_trainings + training_columns) со статусами сроков;
  - сводку по табелю за текущий месяц (часы, смены, молоко «М», отпуска, больничные, командировки).
"""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path

from rtps_common import connect_sqlite

try:
    from .overdue import (
        DEFAULT_COMMON_DB,
        add_months_to_date,
        get_end_of_next_month,
        parse_alsn_date,
    )
except ImportError:
    from overdue import (
        DEFAULT_COMMON_DB,
        add_months_to_date,
        get_end_of_next_month,
        parse_alsn_date,
    )

# Названия месяцев в том виде, в котором они хранятся в таблице timesheet
MONTH_NAMES = [
    "",
    "Январь",
    "Февраль",
    "Март",
    "Апрель",
    "Май",
    "Июнь",
    "Июль",
    "Август",
    "Сентябрь",
    "Октябрь",
    "Ноябрь",
    "Декабрь",
]


def _extract_num(raw: str) -> int:
    """Извлекает числовой индекс сотрудника из табельного ID (например, ID_012 -> 12)."""
    digits = "".join(ch for ch in str(raw or "") if ch.isdigit())
    return int(digits) if digits else 0


def _normalize_tab_key(raw: str) -> str:
    """Нормализует табельный ключ к единому формату ID_XXX."""
    s = str(raw or "").strip()
    if not s:
        return ""
    num = _extract_num(s)
    if num > 0:
        return f"ID_{num:03d}"
    return s


def _fmt_hours(val: float) -> str:
    """Форматирует часы без лишних нулей после запятой."""
    if abs(val - round(val)) < 1e-6:
        return str(int(round(val)))
    return f"{val:.2f}".rstrip("0").rstrip(".").replace(".", ",")


def _parse_timesheet_cell(raw_val: str) -> dict:
    """Разбирает значение ячейки табеля (часы, отметка молока М, буквенные коды)."""
    s = str(raw_val or "").strip()
    if not s:
        return {"hours": 0.0, "shift": False, "milk": False, "code": ""}
    upper = s.upper()
    # Числовые часы с возможным суффиксом М (молоко)
    m = re.match(r"^(\d+(?:[.,]\d+)?)\s*([МM])?$", upper)
    if m:
        hrs = float(m.group(1).replace(",", "."))
        has_milk = bool(m.group(2))
        return {"hours": hrs, "shift": hrs > 0, "milk": has_milk, "code": ""}
    return {"hours": 0.0, "shift": False, "milk": False, "code": upper}


def _load_vacations_for_year(
    cur,
    existing_tables: set[str],
    year: int,
    tab_keys: set[str],
    today: dt.date,
) -> list[dict]:
    """Собирает периоды отпусков сотрудника за указанный год из доступных таблиц."""
    periods: list[dict] = []

    # 1. Приоритет — утверждённый график vacations_schedule
    if "vacations_schedule" in existing_tables:
        rows = cur.execute(
            "SELECT tab_num, vacations_json FROM vacations_schedule WHERE y=?",
            (year,),
        ).fetchall()
        for tab_num, v_json in rows:
            if _normalize_tab_key(tab_num) not in tab_keys and str(tab_num or "").strip() not in tab_keys:
                continue
            try:
                arr = json.loads(v_json or "[]")
            except Exception:
                arr = []
            for p in arr:
                if not isinstance(p, dict):
                    continue
                sd = parse_alsn_date(p.get("start") or p.get("start_date") or "")
                ed = parse_alsn_date(p.get("end") or p.get("end_date") or "")
                days = int(p.get("days") or 0)
                if sd and ed and days <= 0:
                    days = (ed - sd).days + 1
                if sd or ed:
                    periods.append({"start": sd, "end": ed, "days": days, "source": "График отпусков"})

    # 2. Если в vacations_schedule пусто — пробуем таблицу vacations (модуль Табель)
    if not periods and "vacations" in existing_tables:
        rows = cur.execute(
            "SELECT tab_num, c, v FROM vacations WHERE y=?",
            (year,),
        ).fetchall()
        by_col: dict[int, str] = {}
        for tab_num, c, v in rows:
            if _normalize_tab_key(tab_num) in tab_keys or str(tab_num or "").strip() in tab_keys:
                by_col[int(c)] = str(v or "").strip()
        # В таблице vacations до 3 периодов: колонки (1,2,3), (5,6,7), (9,10,11)
        for c_start, c_end, c_days in ((1, 2, 3), (5, 6, 7), (9, 10, 11)):
            sd = parse_alsn_date(by_col.get(c_start, ""))
            ed = parse_alsn_date(by_col.get(c_end, ""))
            try:
                days = int(float(str(by_col.get(c_days, "0")).replace(",", ".") or 0))
            except ValueError:
                days = 0
            if sd and ed and days <= 0:
                days = (ed - sd).days + 1
            if sd or ed:
                periods.append({"start": sd, "end": ed, "days": days, "source": "Табель"})

    # 3. Если и там пусто — проверяем архив vacations_archive
    if not periods and "vacations_archive" in existing_tables:
        rows = cur.execute(
            "SELECT tab_num, start_date, end_date, days FROM vacations_archive WHERE y=?",
            (year,),
        ).fetchall()
        for tab_num, s_raw, e_raw, d_raw in rows:
            if _normalize_tab_key(tab_num) not in tab_keys and str(tab_num or "").strip() not in tab_keys:
                continue
            sd = parse_alsn_date(s_raw)
            ed = parse_alsn_date(e_raw)
            try:
                days = int(d_raw or 0)
            except (TypeError, ValueError):
                days = 0
            if sd and ed and days <= 0:
                days = (ed - sd).days + 1
            if sd or ed:
                periods.append({"start": sd, "end": ed, "days": days, "source": "Архив"})

    # Сортируем по дате начала и проставляем статус относительно сегодняшнего дня
    periods.sort(key=lambda x: x["start"] or dt.date(year, 12, 31))
    formatted: list[dict] = []
    for p in periods:
        sd: dt.date | None = p["start"]
        ed: dt.date | None = p["end"]
        status = "upcoming"
        if sd and ed:
            if sd <= today <= ed:
                status = "active"
            elif ed < today:
                status = "past"
        elif sd and sd < today:
            status = "past"
        formatted.append({
            "year": year,
            "start_str": sd.strftime("%d.%m.%Y") if sd else "—",
            "end_str": ed.strftime("%d.%m.%Y") if ed else "—",
            "days": p["days"],
            "status": status,
            "source": p["source"],
        })
    return formatted


def get_employee_card(tab_or_id: str, db_path: Path | None = None) -> dict:
    """Собирает сводную карточку сотрудника по ID_XXX или табельному номеру."""
    raw_key = str(tab_or_id or "").strip()
    norm_key = _normalize_tab_key(raw_key)
    num_part = _extract_num(norm_key or raw_key)
    c_db = db_path or DEFAULT_COMMON_DB
    today = dt.date.today()
    end_of_next_month = get_end_of_next_month(today)

    passport: dict = {
        "id": norm_key or raw_key,
        "num": num_part,
        "tab_num": norm_key or raw_key,
        "name": f"Работник №{num_part}" if num_part else raw_key,
        "pos": f"Должность №{num_part}" if num_part else "",
        "hire_date": "",
        "exclude_date": "",
        "vacation_days": 0,
        "milk": False,
        "milk_issue": False,
        "year": today.year,
    }
    vacations_block: dict = {
        "year": today.year,
        "items": [],
        "total_days": 0,
        "url": "/otpusk",
    }
    trainings_block: dict = {
        "items": [],
        "overdue_count": 0,
        "upcoming_count": 0,
        "url": "/edu",
    }
    timesheet_block: dict = {
        "year": today.year,
        "month_name": MONTH_NAMES[today.month],
        "has_data": False,
        "shifts": 0,
        "hours": 0.0,
        "hours_str": "0",
        "milk_shifts": 0,
        "vacation_days": 0,
        "sick_days": 0,
        "trip_days": 0,
        "unpaid_days": 0,
        "url": "/tabel",
    }

    if not c_db.exists() or not raw_key:
        return {
            "today_str": today.strftime("%d.%m.%Y"),
            "passport": passport,
            "vacations": vacations_block,
            "trainings": trainings_block,
            "timesheet": timesheet_block,
        }

    # Набор возможных строковых ключей сотрудника в разных таблицах
    tab_keys = {raw_key}
    if norm_key:
        tab_keys.add(norm_key)
    if num_part > 0:
        tab_keys.add(str(num_part))

    with connect_sqlite(c_db) as conn:
        conn.row_factory = None
        cur = conn.cursor()
        existing_tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}

        # --- 1. Базовые данные сотрудника из employees (самый свежий год) ---
        if "employees" in existing_tables:
            emp_rows = cur.execute(
                """
                SELECT y, tab_num, COALESCE(hire_date, ''), COALESCE(exclude_date, ''),
                       COALESCE(vacation_days, 0), COALESCE(milk, 0), COALESCE(milk_issue, 0)
                FROM employees
                ORDER BY y DESC, rowid ASC
                """
            ).fetchall()
            matched = None
            for r in emp_rows:
                r_tab = str(r[1] or "").strip()
                if r_tab in tab_keys or _normalize_tab_key(r_tab) in tab_keys:
                    matched = r
                    tab_keys.add(r_tab)
                    break
            if matched:
                m_num = _extract_num(matched[1]) or num_part
                passport["year"] = int(matched[0] or today.year)
                passport["tab_num"] = str(matched[1] or norm_key)
                passport["id"] = f"ID_{m_num:03d}" if m_num else passport["tab_num"]
                passport["num"] = m_num
                passport["name"] = f"Работник №{m_num}" if m_num else passport["tab_num"]
                passport["pos"] = f"Должность №{m_num}" if m_num else ""
                passport["hire_date"] = str(matched[2] or "").strip()
                passport["exclude_date"] = str(matched[3] or "").strip()
                passport["vacation_days"] = int(matched[4] or 0)
                passport["milk"] = str(matched[5] or "").strip().lower() in ("1", "true", "да", "yes")
                passport["milk_issue"] = str(matched[6] or "").strip().lower() in ("1", "true", "да", "yes")

        # --- 2. Отпуска за текущий год (а если нет — пробуем год из карточки сотрудника) ---
        vac_items = _load_vacations_for_year(cur, existing_tables, today.year, tab_keys, today)
        vac_year = today.year
        if not vac_items and passport["year"] != today.year:
            vac_items = _load_vacations_for_year(cur, existing_tables, passport["year"], tab_keys, today)
            vac_year = passport["year"]
        vacations_block["year"] = vac_year
        vacations_block["items"] = vac_items
        vacations_block["total_days"] = sum(int(i.get("days") or 0) for i in vac_items)

        # --- 3. Обучение и удостоверения (employee_trainings + training_columns) ---
        if "employee_trainings" in existing_tables:
            col_periods: dict[str, int] = {}
            col_order: dict[str, int] = {}
            if "training_columns" in existing_tables:
                for idx, (cname, s_ord, p_mon) in enumerate(
                    cur.execute(
                        "SELECT name, COALESCE(sort_order, 0), COALESCE(period_months, 0) FROM training_columns ORDER BY sort_order ASC, rowid ASC"
                    ).fetchall()
                ):
                    cname_s = str(cname or "").strip()
                    if cname_s:
                        col_periods[cname_s] = int(p_mon or 0)
                        col_order[cname_s] = int(s_ord or idx)

            tr_rows = cur.execute(
                """
                SELECT tab_num, training_type, COALESCE(last_date, ''), COALESCE(period_months, 0),
                       COALESCE(protocol_num, ''), COALESCE(cert_num, '')
                FROM employee_trainings
                """
            ).fetchall()
            tr_items: list[dict] = []
            for r in tr_rows:
                r_tab = str(r[0] or "").strip()
                if r_tab not in tab_keys and _normalize_tab_key(r_tab) not in tab_keys:
                    continue
                t_type = str(r[1] or "").strip()
                if not t_type:
                    continue
                last_raw = str(r[2] or "").strip()
                p_months = int(r[3] or 0) or col_periods.get(t_type, 0)
                proto = str(r[4] or "").strip()
                cert = str(r[5] or "").strip()

                # Особые статусы «не годен» и «не требуется» не считаются просрочкой даже при наличии старой даты
                norm_cert = cert.lower().rstrip(".")
                norm_last = last_raw.lower().rstrip(".")
                special_st = ""
                if norm_cert in ("не годен", "не требуется"):
                    special_st = "Не годен" if norm_cert == "не годен" else "Не требуется"
                elif norm_last in ("не годен", "не требуется"):
                    special_st = "Не годен" if norm_last == "не годен" else "Не требуется"

                if special_st:
                    tr_items.append({
                        "training_type": t_type,
                        "last_date_str": "—",
                        "next_date_str": "—",
                        "period_months": p_months,
                        "protocol_num": "",
                        "cert_num": "",
                        "status": "none",
                        "status_text": special_st,
                        "days_overdue": 0,
                        "days_remaining": 0,
                        "_order": col_order.get(t_type, 999),
                    })
                    continue

                last_dt = parse_alsn_date(last_raw)
                next_dt = add_months_to_date(last_dt, p_months) if (last_dt and p_months > 0) else None

                status = "none"
                status_text = "Без срока"
                days_overdue = 0
                days_remaining = 0
                if next_dt:
                    if next_dt < today:
                        status = "overdue"
                        days_overdue = (today - next_dt).days
                        status_text = f"Просрочено на {days_overdue} дн."
                    elif next_dt <= end_of_next_month:
                        status = "upcoming"
                        days_remaining = (next_dt - today).days
                        status_text = "Сегодня срок" if days_remaining == 0 else f"Через {days_remaining} дн."
                    else:
                        status = "ok"
                        days_remaining = (next_dt - today).days
                        status_text = "В норме"
                elif last_dt:
                    status = "ok"
                    status_text = "Бессрочно"

                tr_items.append({
                    "training_type": t_type,
                    "last_date_str": last_dt.strftime("%d.%m.%Y") if last_dt else (last_raw or "—"),
                    "next_date_str": next_dt.strftime("%d.%m.%Y") if next_dt else "—",
                    "period_months": p_months,
                    "protocol_num": proto,
                    "cert_num": cert,
                    "status": status,
                    "status_text": status_text,
                    "days_overdue": days_overdue,
                    "days_remaining": days_remaining,
                    "_order": col_order.get(t_type, 999),
                })

            # Сортируем: сначала просроченные, затем скорые, затем остальные по порядку колонок
            rank = {"overdue": 0, "upcoming": 1, "ok": 2, "none": 3}
            tr_items.sort(key=lambda x: (rank.get(x["status"], 9), x["_order"], x["training_type"]))
            for item in tr_items:
                item.pop("_order", None)

            trainings_block["items"] = tr_items
            trainings_block["overdue_count"] = sum(1 for i in tr_items if i["status"] == "overdue")
            trainings_block["upcoming_count"] = sum(1 for i in tr_items if i["status"] == "upcoming")

        # --- 4. Сводка по табелю за текущий (или ближайший заполненный) месяц ---
        if "timesheet" in existing_tables:
            ts_year = today.year
            ts_month_name = MONTH_NAMES[today.month]

            def _fetch_month_cells(y_val: int, m_name: str) -> list[str]:
                rows_m = cur.execute(
                    "SELECT tab_num, v FROM timesheet WHERE y=? AND m=?",
                    (y_val, m_name),
                ).fetchall()
                return [
                    str(v or "").strip()
                    for tn, v in rows_m
                    if (str(tn or "").strip() in tab_keys or _normalize_tab_key(tn) in tab_keys)
                    and str(v or "").strip() != ""
                ]

            cells = _fetch_month_cells(ts_year, ts_month_name)
            # Если за текущий месяц данных ещё нет — берём самый свежий месяц <= текущего (с приоритетом рабочих часов)
            if not cells:
                avail = cur.execute(
                    "SELECT DISTINCT y, m FROM timesheet ORDER BY y DESC"
                ).fetchall()
                month_idx = {name: i for i, name in enumerate(MONTH_NAMES) if name}
                cur_ym = (today.year, today.month)
                avail_with_ym = [(int(ay or 0), month_idx.get(str(am or ""), 0), str(am or "")) for ay, am in avail]
                past_or_cur = [x for x in avail_with_ym if (x[0], x[1]) <= cur_ym]
                future = [x for x in avail_with_ym if (x[0], x[1]) > cur_ym]
                past_or_cur.sort(key=lambda x: (x[0], x[1]), reverse=True)
                future.sort(key=lambda x: (x[0], x[1]))

                fallback_match = None
                for ay, _m_i, am in past_or_cur + future:
                    cand = _fetch_month_cells(ay, am)
                    if not cand:
                        continue
                    has_work = any(_parse_timesheet_cell(v)["shift"] for v in cand)
                    if has_work:
                        ts_year, ts_month_name, cells = ay, am, cand
                        break
                    if fallback_match is None:
                        fallback_match = (ay, am, cand)
                if not cells and fallback_match is not None:
                    ts_year, ts_month_name, cells = fallback_match

            if cells:
                shifts = 0
                hours = 0.0
                milk_shifts = 0
                vac_days = 0
                sick_days = 0
                trip_days = 0
                unpaid_days = 0
                for raw_v in cells:
                    parsed = _parse_timesheet_cell(raw_v)
                    if parsed["shift"]:
                        shifts += 1
                        hours += parsed["hours"]
                    if parsed["milk"]:
                        milk_shifts += 1
                    code = parsed["code"]
                    if code in ("О", "ОВ", "ОТ"):
                        vac_days += 1
                    elif code in ("Б", "БН"):
                        sick_days += 1
                    elif code == "К":
                        trip_days += 1
                    elif code in ("ДО", "А", "Б/С"):
                        unpaid_days += 1

                timesheet_block.update({
                    "year": ts_year,
                    "month_name": ts_month_name,
                    "has_data": True,
                    "shifts": shifts,
                    "hours": round(hours, 2),
                    "hours_str": _fmt_hours(hours),
                    "milk_shifts": milk_shifts,
                    "vacation_days": vac_days,
                    "sick_days": sick_days,
                    "trip_days": trip_days,
                    "unpaid_days": unpaid_days,
                })

    return {
        "today_str": today.strftime("%d.%m.%Y"),
        "passport": passport,
        "vacations": vacations_block,
        "trainings": trainings_block,
        "timesheet": timesheet_block,
    }
