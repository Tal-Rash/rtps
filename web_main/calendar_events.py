"""
Модуль формирования «Календаря участка» на ближайшие N дней (по умолчанию 30 дней).
Объединяет в единую хронологическую ленту предстоящие события из всех модулей комплекса:
  - плановые ремонты тепловозов (от ТО3 и выше) из Графика ремонтов и месячного ППР;
  - крайние сроки замеров колёсных пар (КП) тепловозов;
  - поверки приборов безопасности АЛСН;
  - сроки обучения и проверки знаний сотрудников (обезличенно, ПДн расшифровываются на клиенте);
  - проверки и освидетельствования оборудования и инструмента;
  - уход и выход сотрудников из отпуска.
"""
from __future__ import annotations

import calendar
import datetime as dt
import json
from pathlib import Path

from rtps_common import connect_sqlite

try:
    from .overdue import (
        DEFAULT_COMMON_DB,
        KP_RECHECK_DAYS,
        _PPR_MONTHS_MAP,
        _PPR_SCHEDULE_DEFAULT_CODES,
        _PPR_TO3_AND_ABOVE,
        _normalize_ppr_code,
        _ppr_add_months,
        _ppr_code_factor,
        _ppr_series_key,
        _resolve_repair_schedule_year,
        add_months_to_date,
        is_diesel_locomotive,
        parse_alsn_date,
    )
except ImportError:
    from overdue import (
        DEFAULT_COMMON_DB,
        KP_RECHECK_DAYS,
        _PPR_MONTHS_MAP,
        _PPR_SCHEDULE_DEFAULT_CODES,
        _PPR_TO3_AND_ABOVE,
        _normalize_ppr_code,
        _ppr_add_months,
        _ppr_code_factor,
        _ppr_series_key,
        _resolve_repair_schedule_year,
        add_months_to_date,
        is_diesel_locomotive,
        parse_alsn_date,
    )

# Сокращённые названия дней недели на русском
WEEKDAYS_RU = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]


def _to_float(val: str | None) -> float | None:
    if val is None:
        return None
    s = str(val).strip().replace(",", ".")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _extract_emp_num(raw: str) -> int:
    digits = "".join(ch for ch in str(raw or "") if ch.isdigit())
    return int(digits) if digits else 0


def get_upcoming_calendar(days: int = 30, db_path: Path | None = None) -> dict:
    """Собирает все предстоящие события участка в окне [today .. today + days]."""
    horizon_days = max(1, min(int(days or 30), 120))
    c_db = db_path or DEFAULT_COMMON_DB
    today = dt.date.today()
    end_date = today + dt.timedelta(days=horizon_days)

    events: list[dict] = []

    if not c_db.exists():
        return {
            "today_str": today.strftime("%d.%m.%Y"),
            "end_str": end_date.strftime("%d.%m.%Y"),
            "days": horizon_days,
            "total": 0,
            "counts": {},
            "groups": [],
        }

    def _add_event(
        ev_date: dt.date,
        category: str,
        cat_label: str,
        title: str,
        subtitle: str = "",
        url: str = "/",
        loco_num: str = "",
        emp_num: int = 0,
        emp_key: str = "",
        emp_name: str = "",
    ) -> None:
        if ev_date < today or ev_date > end_date:
            return
        events.append({
            "date": ev_date.isoformat(),
            "date_str": ev_date.strftime("%d.%m.%Y"),
            "days_left": (ev_date - today).days,
            "category": category,
            "cat_label": cat_label,
            "title": title,
            "subtitle": subtitle,
            "url": url,
            "loco_num": loco_num,
            "emp_num": emp_num,
            "emp_key": emp_key,
            "emp_name": emp_name,
        })

    with connect_sqlite(c_db) as conn:
        conn.row_factory = None
        cur = conn.cursor()
        existing_tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}

        # Карта активных локомотивов (только тепловозы для КП и ремонтов)
        diesel_locos: dict[str, str] = {}
        if "inventory" in existing_tables:
            for ser_r, num_r in cur.execute(
                """
                SELECT ser, num FROM inventory
                WHERE TRIM(COALESCE(num, '')) <> '' AND COALESCE(deleted_at, 0) = 0
                ORDER BY COALESCE(sort_order, 0) ASC, rowid ASC
                """
            ).fetchall():
                ser = str(ser_r or "").strip()
                num = str(num_r or "").strip()
                if num and is_diesel_locomotive(ser):
                    diesel_locos[num] = f"{ser} №{num}" if ser else f"Тепловоз №{num}"

        # Активные сотрудники (обезличенные)
        active_emps: dict[str, tuple[str, int]] = {}
        if "employees" in existing_tables:
            y_row = cur.execute("SELECT MAX(y) FROM employees").fetchone()
            max_y = int(y_row[0]) if y_row and y_row[0] is not None else today.year
            for tab_r, name_r, exc_r in cur.execute(
                "SELECT tab_num, name, COALESCE(exclude_date, '') FROM employees WHERE y=?",
                (max_y,),
            ).fetchall():
                if str(exc_r or "").strip():
                    continue
                t_key = str(tab_r or "").strip()
                if not t_key:
                    continue
                n_part = _extract_emp_num(t_key or str(name_r or ""))
                anon = f"Работник №{n_part}" if n_part else str(name_r or t_key)
                active_emps[t_key] = (anon, n_part)

        # --- 1. Крайние сроки замеров КП тепловозов ---
        if "archive_data" in existing_tables and diesel_locos:
            dates_dict = dict(
                cur.execute(
                    """
                    SELECT locomotive, MAX(measurement_date)
                    FROM (
                        SELECT locomotive, measurement_date FROM archive_data WHERE TRIM(COALESCE(measurement_date, '')) <> ''
                        UNION ALL
                        SELECT locomotive, measurement_date FROM input_meta WHERE TRIM(COALESCE(measurement_date, '')) <> ''
                    )
                    GROUP BY locomotive
                    """
                ).fetchall()
            )
            for num, full_lbl in diesel_locos.items():
                ld_raw = dates_dict.get(num)
                ld = parse_alsn_date(str(ld_raw or "").strip()[:10]) if ld_raw else None
                if ld:
                    limit_dt = ld + dt.timedelta(days=KP_RECHECK_DAYS)
                    _add_event(
                        limit_dt,
                        "kp",
                        "Замер КП",
                        full_lbl,
                        f"Крайний срок замера (предыдущий {ld.strftime('%d.%m.%Y')})",
                        url=f"/zamer-kp?locomotive={num}",
                        loco_num=num,
                    )

        # --- 2. Плановые ремонты тепловозов (от ТО3 и выше) ---
        seen_repairs: set[tuple[str, str, str]] = set()
        if "repair_schedule" in existing_tables:
            target_y = _resolve_repair_schedule_year(cur, existing_tables, today)
            if target_y is not None:
                sched_rows = cur.execute("SELECT r, k, v FROM repair_schedule WHERE y=? ORDER BY r, k", (target_y,)).fetchall()
                col_codes = list(_PPR_SCHEDULE_DEFAULT_CODES)
                per_series: list[str] = []
                per_values: list[list[str]] = []
                objects: dict[int, dict] = {}
                for r_raw, k_raw, v_raw in sched_rows:
                    idx = int(r_raw)
                    key, val = str(k_raw or ""), str(v_raw or "")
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
                            pi = int(key.split("_")[-1])
                            while len(per_series) <= pi:
                                per_series.append("")
                            per_series[pi] = val
                        except ValueError:
                            pass
                        continue
                    if idx >= 0 and key.startswith("periodicity_val_"):
                        parts = key.split("_")
                        if len(parts) == 4:
                            try:
                                pr, pc = int(parts[2]), int(parts[3])
                                while len(per_values) <= pr:
                                    per_values.append([""] * 5)
                                if 0 <= pc < 5:
                                    per_values[pr][pc] = val
                            except ValueError:
                                pass
                        continue
                    if idx < 0:
                        continue
                    obj = objects.setdefault(idx, {"series": "", "number": "", "kr_plan": "", "kr_fact": "", "plan": {}, "fact": {}})
                    if key in ("series", "number", "kr_plan", "kr_fact"):
                        obj[key] = val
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

                def _pm(code: str, ser_name: str) -> float:
                    if not per_values:
                        return 0.0
                    tk = _ppr_series_key(ser_name)
                    ri = 0
                    for si, sn in enumerate(per_series):
                        if _ppr_series_key(sn) == tk and tk:
                            ri = si
                            break
                    rv = per_values[ri] if ri < len(per_values) else []
                    ci = {"ТР1": 0, "ТР2": 1, "ТР3": 2, "СР": 3, "КР": 4}.get(_normalize_ppr_code(code))
                    if ci is None or ci >= len(rv):
                        return 0.0
                    nv = _to_float(rv[ci])
                    return nv if (nv and nv > 0) else 0.0

                for obj in objects.values():
                    num = obj["number"].strip()
                    ser = obj["series"].strip()
                    if not num or not is_diesel_locomotive(ser):
                        continue
                    full_lbl = diesel_locos.get(num) or (f"{ser} №{num}" if ser else f"Тепловоз №{num}")
                    kr_f = parse_alsn_date(obj["kr_fact"])
                    kr_p = kr_f or parse_alsn_date(obj["kr_plan"])
                    src = kr_f or kr_p
                    steps: list[tuple[str, dt.date | None, dt.date | None]] = [("КР", kr_p, kr_f)]
                    for cidx, code in enumerate(col_codes):
                        pm_v = _pm(code, ser)
                        fac = _ppr_code_factor(code)
                        derived = _ppr_add_months(src, pm_v * fac) if (src and pm_v > 0 and fac > 0) else None
                        p_dt = derived or parse_alsn_date(obj["plan"].get(cidx, ""))
                        f_dt = parse_alsn_date(obj["fact"].get(cidx, ""))
                        steps.append((code, p_dt, f_dt))
                        src = f_dt or p_dt or src
                    last_f = max((si for si, (_, _, fd) in enumerate(steps) if fd is not None), default=-1)
                    for si in range(last_f + 1, len(steps)):
                        code, p_dt, f_dt = steps[si]
                        if p_dt is not None and f_dt is None:
                            if today <= p_dt <= end_date:
                                rkey = (num, code, p_dt.isoformat())
                                if rkey not in seen_repairs:
                                    seen_repairs.add(rkey)
                                    _add_event(
                                        p_dt,
                                        "repairs",
                                        "Ремонт",
                                        f"{full_lbl} — {code}",
                                        "По Графику ремонтов",
                                        url="/grafik-ppr",
                                        loco_num=num,
                                    )
                            break

        # Плановые ТО3+ из месячного графика ППР
        if "repairs" in existing_tables:
            check_years = sorted({today.year, end_date.year})
            ph = ",".join("?" for _ in check_years)
            rows = cur.execute(
                f"SELECT y, m, t, r, c, v FROM repairs WHERE y IN ({ph}) AND t='plan'",
                check_years,
            ).fetchall()
            grid: dict[tuple[int, str, int], dict[int, str]] = {}
            for yv, mn, _tt, ri, ci, vv in rows:
                grid.setdefault((int(yv), str(mn), int(ri)), {})[int(ci)] = str(vv or "")
            for (yv, mn, _ri), cols in grid.items():
                if -1 in cols:
                    continue
                ser = cols.get(1, "").strip()
                num = cols.get(2, "").strip()
                if not num or not is_diesel_locomotive(ser):
                    continue
                m_num = _PPR_MONTHS_MAP.get(mn)
                if not m_num:
                    continue
                full_lbl = diesel_locos.get(num) or (f"{ser} №{num}" if ser else f"Тепловоз №{num}")
                max_d = calendar.monthrange(yv, m_num)[1]
                prev_c = ""
                for d in range(1, max_d + 1):
                    cn = _normalize_ppr_code(cols.get(d + 3, ""))
                    if cn in _PPR_TO3_AND_ABOVE and cn != prev_c:
                        try:
                            s_dt = dt.date(yv, m_num, d)
                        except ValueError:
                            s_dt = None
                        if s_dt and today <= s_dt <= end_date:
                            rkey = (num, cn, s_dt.isoformat())
                            if rkey not in seen_repairs:
                                seen_repairs.add(rkey)
                                _add_event(
                                    s_dt,
                                    "repairs",
                                    "Ремонт",
                                    f"{full_lbl} — {cn}",
                                    "По месячному графику ППР",
                                    url="/grafik-ppr",
                                    loco_num=num,
                                )
                    prev_c = cn

        # --- 3. Поверки приборов безопасности АЛСН ---
        wh_tbl = "alsn_warehouse" if "alsn_warehouse" in existing_tables else ("warehouse" if "warehouse" in existing_tables else "")
        loco_tbl = "alsn_locomotives" if "alsn_locomotives" in existing_tables else ("locomotives" if "locomotives" in existing_tables else "")
        if wh_tbl:
            loco_map: dict[tuple[str, str], str] = {}
            if loco_tbl:
                for ser_r, num_r, d_json in cur.execute(f"SELECT series, number, devices_json FROM {loco_tbl}").fetchall():
                    lbl = f"{str(ser_r or '').strip()} №{str(num_r or '').strip()}".strip()
                    try:
                        for d in json.loads(d_json or "[]"):
                            if isinstance(d, dict):
                                dt_t = str(d.get("type") or "").strip().lower()
                                dt_n = str(d.get("number") or "").strip().lower()
                                if dt_n:
                                    cn = dt_n.lstrip("0") or "0"
                                    if dt_t:
                                        loco_map[(dt_t, dt_n)] = lbl
                                        loco_map[(dt_t, cn)] = lbl
                                    loco_map[("*", dt_n)] = lbl
                                    loco_map[("*", cn)] = lbl
                    except Exception:
                        pass
            wh_cols = [r[1] for r in cur.execute(f"PRAGMA table_info({wh_tbl})").fetchall()]
            has_rep = "in_repair" in wh_cols
            q = "type, number, COALESCE(verification_date, ''), COALESCE(periodicity, ''), COALESCE(next_verification_date, ''), COALESCE(location, '')" + (", COALESCE(in_repair, 0)" if has_rep else "")
            for wr in cur.execute(f"SELECT {q} FROM {wh_tbl}").fetchall():
                if has_rep and wr[6] in (1, "1", True, "true", "True"):
                    continue
                d_type = str(wr[0] or "").strip()
                d_num = str(wr[1] or "").strip()
                if not d_type and not d_num:
                    continue
                next_dt = parse_alsn_date(wr[4])
                if not next_dt:
                    v_dt = parse_alsn_date(wr[2])
                    try:
                        pm = int(str(wr[3] or "").strip() or 0)
                    except ValueError:
                        pm = 0
                    if v_dt and pm > 0:
                        next_dt = add_months_to_date(v_dt, pm)
                if next_dt and today <= next_dt <= end_date:
                    dt_l, dn_l = d_type.lower(), d_num.lower()
                    cn_l = dn_l.lstrip("0") or "0"
                    loc = loco_map.get((dt_l, dn_l)) or loco_map.get((dt_l, cn_l)) or loco_map.get(("*", dn_l)) or loco_map.get(("*", cn_l)) or str(wr[5] or "").strip() or "Депо"
                    full_t = f"{d_type} №{d_num}".strip() if d_type and d_num else (d_num or d_type)
                    _add_event(
                        next_dt,
                        "alsn",
                        "АЛСН",
                        full_t,
                        f"Поверка прибора · {loc}",
                        url="/alsn",
                    )

        # --- 4. Обучение сотрудников ---
        if "employee_trainings" in existing_tables:
            col_periods: dict[str, int] = {}
            if "training_columns" in existing_tables:
                for n_r, p_r in cur.execute("SELECT name, COALESCE(period_months, 12) FROM training_columns").fetchall():
                    if n_r:
                        col_periods[str(n_r).strip()] = int(p_r or 12)
            for tab_r, tt_r, ld_r, per_r, cert_r in cur.execute(
                "SELECT tab_num, training_type, last_date, period_months, COALESCE(cert_num, '') FROM employee_trainings WHERE TRIM(COALESCE(last_date, '')) <> ''"
            ).fetchall():
                t_key = str(tab_r or "").strip()
                if active_emps and t_key not in active_emps:
                    continue
                nc = str(cert_r or "").strip().lower().rstrip(".")
                nl = str(ld_r or "").strip().lower().rstrip(".")
                if nc in ("не годен", "не требуется") or nl in ("не годен", "не требуется"):
                    continue
                last_dt = parse_alsn_date(str(ld_r or "").strip()[:10])
                if not last_dt:
                    continue
                pm = int(per_r or 0) if per_r is not None else 0
                if pm <= 0:
                    pm = col_periods.get(str(tt_r or "").strip(), 12)
                if pm <= 0:
                    continue
                next_dt = add_months_to_date(last_dt, pm)
                if today <= next_dt <= end_date:
                    e_name, e_num = active_emps.get(t_key, (t_key, _extract_emp_num(t_key)))
                    _add_event(
                        next_dt,
                        "edu",
                        "Обучение",
                        e_name,
                        str(tt_r or "").strip().replace("\n", " "),
                        url="/edu",
                        emp_num=e_num,
                        emp_key=t_key,
                        emp_name=e_name,
                    )

        # --- 5. Оборудование и инструмент ---
        eq_rows: list[tuple[str, str, str, str, str, object]] = []
        if "jacks" in existing_tables:
            for r in cur.execute(
                "SELECT COALESCE(name, ''), COALESCE(inv_number, ''), 'Домкраты', COALESCE(test_date, ''), COALESCE(next_test_date, ''), COALESCE(in_repair, 0) FROM jacks"
            ).fetchall():
                eq_rows.append((r[0], r[1], r[2], r[3], r[4], r[5]))
        if "tools" in existing_tables:
            for r in cur.execute(
                "SELECT COALESCE(name, ''), COALESCE(inv_number, ''), COALESCE(category, 'Оборудование'), COALESCE(last_test_date, ''), COALESCE(next_test_date, ''), COALESCE(in_repair, 0) FROM tools"
            ).fetchall():
                eq_rows.append((r[0], r[1], r[2], r[3], r[4], r[5]))
        for e_name, e_inv, e_cat, _l_d, n_d, in_rep in eq_rows:
            if in_rep in (1, "1", True, "true", "True"):
                continue
            nd = parse_alsn_date(n_d)
            if nd and today <= nd <= end_date:
                title = f"{e_name} (инв. №{e_inv})" if e_inv else e_name
                _add_event(
                    nd,
                    "equipment",
                    "Оборудование",
                    title,
                    f"Проверка · {e_cat}",
                    url="/equipment",
                )

        # --- 6. Отпуска сотрудников (уход в отпуск и выход из отпуска) ---
        vac_years = sorted({today.year, end_date.year})
        seen_vacs: set[tuple[str, str, str]] = set()
        if "vacations_schedule" in existing_tables:
            ph = ",".join("?" for _ in vac_years)
            for _yv, tab_r, v_json in cur.execute(
                f"SELECT y, tab_num, vacations_json FROM vacations_schedule WHERE y IN ({ph})",
                vac_years,
            ).fetchall():
                t_key = str(tab_r or "").strip()
                if active_emps and t_key not in active_emps:
                    continue
                e_name, e_num = active_emps.get(t_key, (t_key, _extract_emp_num(t_key)))
                try:
                    arr = json.loads(v_json or "[]")
                except Exception:
                    arr = []
                for p in arr:
                    if not isinstance(p, dict):
                        continue
                    sd = parse_alsn_date(p.get("start") or p.get("start_date") or "")
                    ed = parse_alsn_date(p.get("end") or p.get("end_date") or "")
                    d_cnt = int(p.get("days") or 0)
                    if sd and today <= sd <= end_date:
                        vk = (t_key, "start", sd.isoformat())
                        if vk not in seen_vacs:
                            seen_vacs.add(vk)
                            sub = f"Уходит в отпуск до {ed.strftime('%d.%m.%Y')}" if ed else "Уходит в отпуск"
                            if d_cnt:
                                sub += f" ({d_cnt} дн.)"
                            _add_event(sd, "vacation", "Отпуск", e_name, sub, url="/otpusk", emp_num=e_num, emp_key=t_key, emp_name=e_name)
                    if ed and today <= ed <= end_date:
                        vk = (t_key, "end", ed.isoformat())
                        if vk not in seen_vacs:
                            seen_vacs.add(vk)
                            _add_event(ed, "vacation", "Отпуск", e_name, "Последний день отпуска", url="/otpusk", emp_num=e_num, emp_key=t_key, emp_name=e_name)

    # Сортируем по дате и категории, затем группируем по датам
    cat_order = {"repairs": 1, "kp": 2, "alsn": 3, "edu": 4, "equipment": 5, "vacation": 6}
    events.sort(key=lambda e: (e["date"], cat_order.get(e["category"], 9), e["title"]))

    counts: dict[str, int] = {}
    for ev in events:
        counts[ev["category"]] = counts.get(ev["category"], 0) + 1

    groups_map: dict[str, dict] = {}
    for ev in events:
        d_iso = ev["date"]
        if d_iso not in groups_map:
            d_obj = dt.date.fromisoformat(d_iso)
            diff = (d_obj - today).days
            wd = WEEKDAYS_RU[d_obj.weekday()]
            if diff == 0:
                rel = "Сегодня"
            elif diff == 1:
                rel = "Завтра"
            else:
                rel = f"через {diff} дн."
            groups_map[d_iso] = {
                "date": d_iso,
                "date_str": ev["date_str"],
                "weekday": wd,
                "rel": rel,
                "is_today": diff == 0,
                "items": [],
            }
        groups_map[d_iso]["items"].append(ev)

    return {
        "today_str": today.strftime("%d.%m.%Y"),
        "end_str": end_date.strftime("%d.%m.%Y"),
        "days": horizon_days,
        "total": len(events),
        "counts": counts,
        "groups": list(groups_map.values()),
    }
