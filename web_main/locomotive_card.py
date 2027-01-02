"""
Модуль формирования сводной «Карточки локомотива» на главной странице РТПС.
Собирает в одном месте:
  - паспортные данные из справочника (inventory);
  - последний замер колесных пар (КП) с оценкой по нормам и крайним сроком;
  - ближайшие плановые ремонты (График ремонтов и месячный ППР) + последние выполненные;
  - установленные приборы безопасности АЛСН со сроками поверки.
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
        get_end_of_next_month,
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
        get_end_of_next_month,
        is_diesel_locomotive,
        parse_alsn_date,
    )


def _to_float(val: str | None) -> float | None:
    """Безопасно преобразует строковое число с запятой/точкой во float."""
    if val is None:
        return None
    s = str(val).strip().replace(",", ".")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _fmt_num(val: float | None) -> str:
    """Форматирует число в русском стиле (с запятой, без лишних нулей)."""
    if val is None:
        return "—"
    if abs(val - round(val)) < 1e-9:
        return str(int(round(val)))
    return f"{val:.2f}".rstrip("0").rstrip(".").replace(".", ",")


def list_active_locomotives(db_path: Path | None = None) -> list[dict]:
    """Возвращает список активных локомотивов из справочника inventory."""
    c_db = db_path or DEFAULT_COMMON_DB
    if not c_db.exists():
        return []
    result: list[dict] = []
    seen: set[str] = set()
    with connect_sqlite(c_db) as conn:
        conn.row_factory = None
        rows = conn.execute(
            """
            SELECT ser, num, COALESCE(inv, ''), COALESCE(eight_digit_number, ''),
                   COALESCE(manufacture_year, ''), COALESCE(service_life, ''),
                   COALESCE(wheel_pair_count, 0), COALESCE(section_count, 0)
            FROM inventory
            WHERE TRIM(COALESCE(num, '')) <> '' AND COALESCE(deleted_at, 0) = 0
            ORDER BY COALESCE(sort_order, 0) ASC, rowid ASC
            """
        ).fetchall()
        for r in rows:
            ser = str(r[0] or "").strip()
            num = str(r[1] or "").strip()
            if not num or num in seen:
                continue
            seen.add(num)
            label = f"{ser} №{num}".strip() if ser else f"Локомотив №{num}"
            result.append({
                "series": ser,
                "number": num,
                "label": label,
                "inv": str(r[2] or "").strip(),
                "eight_digit": str(r[3] or "").strip(),
                "manufacture_year": str(r[4] or "").strip(),
                "service_life": str(r[5] or "").strip(),
                "wheel_pair_count": int(r[6] or 0),
                "section_count": int(r[7] or 0),
                "is_diesel": is_diesel_locomotive(ser),
            })
    return result


def _eval_kp_level(vals: list[float], mode: str, yellow: float | None, red: float | None) -> str:
    """Оценивает уровень критичности показателя КП относительно норм: ok / warn / danger."""
    if not vals:
        return "none"
    worst = max(vals) if mode == "max" else min(vals)
    if red is not None:
        if (mode == "max" and worst >= red) or (mode == "min" and worst <= red):
            return "danger"
    if yellow is not None:
        if (mode == "max" and worst >= yellow) or (mode == "min" and worst <= yellow):
            return "warn"
    return "ok"


def get_locomotive_card(number: str, db_path: Path | None = None) -> dict:
    """Собирает полную сводную карточку по номеру локомотива."""
    target_num = str(number or "").strip()
    c_db = db_path or DEFAULT_COMMON_DB
    today = dt.date.today()
    end_of_next_month = get_end_of_next_month(today)

    locos = list_active_locomotives(c_db)
    passport = next((item for item in locos if item["number"] == target_num), None)
    if not passport and locos and not target_num:
        passport = locos[0]
        target_num = passport["number"]
    if not passport:
        passport = {
            "series": "",
            "number": target_num,
            "label": f"Локомотив №{target_num}" if target_num else "Локомотив",
            "inv": "",
            "eight_digit": "",
            "manufacture_year": "",
            "service_life": "",
            "wheel_pair_count": 0,
            "section_count": 0,
            "is_diesel": True,
        }

    kp_block: dict = {
        "has_data": False,
        "last_date_str": "",
        "repair_type": "",
        "limit_date_str": "",
        "deadline_status": "none",
        "deadline_text": "Нет замеров",
        "pairs": [],
        "summary_status": "none",
        "url_input": f"/zamer-kp?locomotive={target_num}",
        "url_wear": f"/zamer-kp?locomotive={target_num}&tab=wear",
    }
    repairs_block: dict = {
        "next_schedule": None,
        "upcoming_monthly": [],
        "recent_facts": [],
        "url": "/grafik-ppr",
    }
    alsn_block: dict = {
        "devices": [],
        "overdue_count": 0,
        "upcoming_count": 0,
        "url": "/alsn",
    }

    if not c_db.exists() or not target_num:
        return {
            "today_str": today.strftime("%d.%m.%Y"),
            "passport": passport,
            "kp": kp_block,
            "repairs": repairs_block,
            "alsn": alsn_block,
        }

    with connect_sqlite(c_db) as conn:
        conn.row_factory = None
        cur = conn.cursor()
        existing_tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}

        # --- 1. Замеры колесных пар (последний замер + оценка по нормам) ---
        if "archive_data" in existing_tables:
            norms: dict[str, tuple[float | None, float | None]] = {
                "max_prokat": (6.0, 7.0),
                "min_greben": (26.0, 25.0),
                "min_krut": (7.0, 6.0),
                "min_bandage_thickness": (None, None),
            }
            if "kp_norms_data" in existing_tables:
                for mk, yv, rv in cur.execute("SELECT metric_key, yellow_value, red_value FROM kp_norms_data").fetchall():
                    norms[str(mk or "").strip()] = (_to_float(yv), _to_float(rv))

            latest = cur.execute(
                """
                SELECT y, measurement_date, repair_type
                FROM archive_data
                WHERE locomotive=? AND TRIM(COALESCE(measurement_date, '')) <> ''
                ORDER BY measurement_date DESC, y DESC
                LIMIT 1
                """,
                (target_num,),
            ).fetchone()

            if latest:
                ly, ldate_raw, lrep = int(latest[0]), str(latest[1]).strip(), str(latest[2] or "").strip()
                last_dt = parse_alsn_date(ldate_raw[:10])
                kp_block["has_data"] = True
                kp_block["repair_type"] = lrep
                if last_dt:
                    kp_block["last_date_str"] = last_dt.strftime("%d.%m.%Y")
                    if passport["is_diesel"]:
                        limit_dt = last_dt + dt.timedelta(days=KP_RECHECK_DAYS)
                        kp_block["limit_date_str"] = limit_dt.strftime("%d.%m.%Y")
                        if limit_dt < today:
                            kp_block["deadline_status"] = "overdue"
                            kp_block["deadline_text"] = f"Просрочен на {(today - limit_dt).days} дн."
                        elif limit_dt <= end_of_next_month:
                            rem = (limit_dt - today).days
                            kp_block["deadline_status"] = "upcoming"
                            kp_block["deadline_text"] = "Сегодня крайний срок" if rem == 0 else f"Осталось {rem} дн."
                        else:
                            kp_block["deadline_status"] = "ok"
                            kp_block["deadline_text"] = f"В норме (до {limit_dt.strftime('%d.%m.%Y')})"
                    else:
                        kp_block["deadline_status"] = "ok"
                        kp_block["deadline_text"] = "Тяговый агрегат (без 30-дн. регламента)"

                cell_rows = cur.execute(
                    """
                    SELECT r, c, v FROM archive_data
                    WHERE y=? AND measurement_date=? AND locomotive=? AND repair_type=?
                    ORDER BY r ASC, c ASC
                    """,
                    (ly, ldate_raw, target_num, lrep),
                ).fetchall()
                by_row: dict[int, dict[int, str]] = {}
                for rr, cc, vv in cell_rows:
                    by_row.setdefault(int(rr), {})[int(cc)] = str(vv or "").strip()

                worst_overall = "ok"
                pairs_out: list[dict] = []
                for rr in sorted(by_row.keys()):
                    cols = by_row[rr]
                    kp_num = cols.get(1, "").strip()
                    prokat_l, prokat_p = _to_float(cols.get(2)), _to_float(cols.get(3))
                    greben_l, greben_p = _to_float(cols.get(4)), _to_float(cols.get(5))
                    krut_l, krut_p = _to_float(cols.get(6)), _to_float(cols.get(7))
                    band_l, band_p = _to_float(cols.get(8)), _to_float(cols.get(9))
                    diam_l, diam_p = _to_float(cols.get(10)), _to_float(cols.get(11))
                    if not kp_num and all(v is None for v in (prokat_l, prokat_p, greben_l, greben_p, krut_l, krut_p, band_l, band_p, diam_l, diam_p)):
                        continue

                    lvl_prokat = _eval_kp_level([v for v in (prokat_l, prokat_p) if v is not None], "max", *norms["max_prokat"])
                    lvl_greben = _eval_kp_level([v for v in (greben_l, greben_p) if v is not None], "min", *norms["min_greben"])
                    lvl_krut = _eval_kp_level([v for v in (krut_l, krut_p) if v is not None], "min", *norms["min_krut"])
                    lvl_band = _eval_kp_level([v for v in (band_l, band_p) if v is not None], "min", *norms["min_bandage_thickness"])

                    levels = [lvl_prokat, lvl_greben, lvl_krut, lvl_band]
                    row_lvl = "danger" if "danger" in levels else ("warn" if "warn" in levels else "ok")
                    if row_lvl == "danger":
                        worst_overall = "danger"
                    elif row_lvl == "warn" and worst_overall != "danger":
                        worst_overall = "warn"

                    pairs_out.append({
                        "kp": kp_num or str(len(pairs_out) + 1),
                        "prokat": f"{_fmt_num(prokat_l)} / {_fmt_num(prokat_p)}",
                        "prokat_lvl": lvl_prokat,
                        "greben": f"{_fmt_num(greben_l)} / {_fmt_num(greben_p)}",
                        "greben_lvl": lvl_greben,
                        "krut": f"{_fmt_num(krut_l)} / {_fmt_num(krut_p)}",
                        "krut_lvl": lvl_krut,
                        "band": f"{_fmt_num(band_l)} / {_fmt_num(band_p)}",
                        "band_lvl": lvl_band,
                        "diam": f"{_fmt_num(diam_l)} / {_fmt_num(diam_p)}",
                        "row_lvl": row_lvl,
                    })

                kp_block["pairs"] = pairs_out
                kp_block["summary_status"] = worst_overall if pairs_out else "none"

        # --- 2. Ремонты (График ремонтов + месячный график ППР) ---
        schedule_facts: list[tuple[dt.date, dt.date, str]] = []
        facts_all: list[tuple[dt.date, dt.date, str]] = []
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
                    num_v = _to_float(rv[ci])
                    return num_v if (num_v and num_v > 0) else 0.0

                for obj in objects.values():
                    if obj["number"].strip() != target_num:
                        continue
                    ser_n = obj["series"].strip() or passport["series"]
                    kr_f = parse_alsn_date(obj["kr_fact"])
                    kr_p = kr_f or parse_alsn_date(obj["kr_plan"])
                    src = kr_f or kr_p
                    steps: list[tuple[str, dt.date | None, dt.date | None]] = [("КР", kr_p, kr_f)]
                    for cidx, code in enumerate(col_codes):
                        pm_val = _pm(code, ser_n)
                        fac = _ppr_code_factor(code)
                        derived = _ppr_add_months(src, pm_val * fac) if (src and pm_val > 0 and fac > 0) else None
                        p_dt = derived or parse_alsn_date(obj["plan"].get(cidx, ""))
                        f_dt = parse_alsn_date(obj["fact"].get(cidx, ""))
                        steps.append((code, p_dt, f_dt))
                        src = f_dt or p_dt or src
                    # Сохраняем фактические даты крупных ремонтов из «Графика ремонтов»
                    for st_code, _p_dt, st_f_dt in steps:
                        if st_f_dt is not None:
                            norm_c = _normalize_ppr_code(st_code) or st_code
                            schedule_facts.append((st_f_dt, st_f_dt, norm_c))
                    last_f = max((si for si, (_, _, fd) in enumerate(steps) if fd is not None), default=-1)
                    for si in range(last_f + 1, len(steps)):
                        code, p_dt, f_dt = steps[si]
                        if p_dt is not None and f_dt is None:
                            diff = (p_dt - today).days
                            status = "overdue" if diff < 0 else ("upcoming" if p_dt <= end_of_next_month else "ok")
                            repairs_block["next_schedule"] = {
                                "code": code,
                                "date_str": p_dt.strftime("%d.%m.%Y"),
                                "status": status,
                                "rel_text": f"просрочен на {abs(diff)} дн." if diff < 0 else (f"через {diff} дн." if diff <= 60 else f"через {round(diff / 30)} мес."),
                            }
                            break
                    break

        if "repairs" in existing_tables:
            check_years = sorted({today.year - 1, today.year, today.year + 1})
            ph = ",".join("?" for _ in check_years)
            rep_rows = cur.execute(
                f"SELECT y, m, t, r, c, v FROM repairs WHERE y IN ({ph}) AND t IN ('plan', 'fact')",
                check_years,
            ).fetchall()
            grid: dict[tuple[int, str, str, int], dict[int, str]] = {}
            for yv, mn, tt, ri, ci, vv in rep_rows:
                grid.setdefault((int(yv), str(mn), str(tt), int(ri)), {})[int(ci)] = str(vv or "")

            plans_to3: list[tuple[dt.date, dt.date, str]] = []

            for (yv, mn, tt, _ri), cols in grid.items():
                if -1 in cols:
                    continue
                if cols.get(2, "").strip() != target_num:
                    continue
                m_num = _PPR_MONTHS_MAP.get(mn)
                if not m_num:
                    continue
                max_d = calendar.monthrange(yv, m_num)[1]
                prev_code, s_d = "", 0

                def _push(c_str: str, sd: int, ed: int) -> None:
                    try:
                        s_dt = dt.date(yv, m_num, sd)
                        e_dt = dt.date(yv, m_num, min(ed, max_d))
                    except ValueError:
                        return
                    if tt == "fact":
                        facts_all.append((s_dt, e_dt, c_str))
                    elif tt == "plan" and c_str in _PPR_TO3_AND_ABOVE:
                        plans_to3.append((s_dt, e_dt, c_str))

                for d in range(1, max_d + 1):
                    cn = _normalize_ppr_code(cols.get(d + 3, ""))
                    if cn in _PPR_TO3_AND_ABOVE or cn in ("ТО2", "ТО", "ТР"):
                        if cn != prev_code:
                            if prev_code:
                                _push(prev_code, s_d, d - 1)
                            prev_code, s_d = cn, d
                    else:
                        if prev_code:
                            _push(prev_code, s_d, d - 1)
                            prev_code = ""
                if prev_code:
                    _push(prev_code, s_d, max_d)

            # Оставляем по одному самому последнему выполненному ремонту каждого вида (из ППР и Графика ремонтов)
            latest_by_code: dict[str, tuple[dt.date, dt.date]] = {}
            for s_dt, e_dt, code in facts_all + schedule_facts:
                prev = latest_by_code.get(code)
                if prev is None or (e_dt, s_dt) > (prev[1], prev[0]):
                    latest_by_code[code] = (s_dt, e_dt)
            code_order = {"ТО2": 1, "ТО": 2, "ТО3": 3, "ТР": 4, "ТР1": 5, "ТР2": 6, "ТР3": 7, "СР": 8, "КР": 9}
            ordered_facts = sorted(latest_by_code.items(), key=lambda kv: (code_order.get(kv[0], 99), kv[0]))
            repairs_block["recent_facts"] = [
                {
                    "code": code,
                    "date_str": s_dt.strftime("%d.%m.%Y") if s_dt == e_dt else f"{s_dt.strftime('%d.%m.%Y')}–{e_dt.strftime('%d.%m.%Y')}",
                }
                for code, (s_dt, e_dt) in ordered_facts
            ]

            # Ближайшие/просроченные плановые ТО3 (без факта ТО3+)
            big_facts = [(s, e) for s, e, c in facts_all if c in _PPR_TO3_AND_ABOVE]
            win_start = min(dt.date(today.year, 1, 1), today - dt.timedelta(days=60))
            plans_to3.sort(key=lambda x: x[0])
            for s_dt, e_dt, code in plans_to3:
                if code != "ТО3" or e_dt < win_start or s_dt > end_of_next_month:
                    continue
                if any(fe >= (s_dt - dt.timedelta(days=15)) for _, fe in big_facts):
                    continue
                diff = (s_dt - today).days
                status = "overdue" if e_dt < today else "upcoming"
                repairs_block["upcoming_monthly"].append({
                    "code": code,
                    "date_str": s_dt.strftime("%d.%m.%Y"),
                    "status": status,
                    "rel_text": f"просрочен на {(today - e_dt).days} дн." if status == "overdue" else (f"через {max(0, diff)} дн."),
                })

        # --- 3. Приборы безопасности АЛСН ---
        loco_tbl = "alsn_locomotives" if "alsn_locomotives" in existing_tables else None
        wh_tbl = "alsn_warehouse" if "alsn_warehouse" in existing_tables else None
        if loco_tbl:
            wh_map: dict[tuple[str, str], tuple] = {}
            if wh_tbl:
                for wr in cur.execute(f"SELECT type, number, verification_date, next_verification_date, in_repair FROM {wh_tbl}").fetchall():
                    wt = str(wr[0] or "").strip().lower()
                    wn = str(wr[1] or "").strip().lower()
                    if wn:
                        wh_map[(wt, wn)] = wr
                        wh_map[("*", wn)] = wr
                        wn_clean = wn.lstrip("0") or "0"
                        wh_map[(wt, wn_clean)] = wr
                        wh_map[("*", wn_clean)] = wr

            alsn_rows = cur.execute(
                f"SELECT devices_json FROM {loco_tbl} WHERE TRIM(COALESCE(number, ''))=?",
                (target_num,),
            ).fetchall()
            devices_out: list[dict] = []
            for (devs_json,) in alsn_rows:
                try:
                    devs = json.loads(devs_json or "[]")
                except Exception:
                    devs = []
                for d in devs:
                    if not isinstance(d, dict):
                        continue
                    dtype = str(d.get("type") or "").strip()
                    dnum = str(d.get("number") or "").strip()
                    if not dtype and not dnum:
                        continue
                    lk_t, lk_n = dtype.lower(), dnum.lower()
                    lk_nc = lk_n.lstrip("0") or "0"
                    wh = wh_map.get((lk_t, lk_n)) or wh_map.get((lk_t, lk_nc)) or wh_map.get(("*", lk_n)) or wh_map.get(("*", lk_nc))
                    ver_str = str(wh[2] or "").strip() if wh else ""
                    next_str = str(wh[3] or "").strip() if wh else ""
                    in_rep = bool(wh[4]) if wh else False
                    next_dt = parse_alsn_date(next_str)

                    if in_rep:
                        st, st_text = "repair", "В ремонте"
                    elif next_dt is None:
                        st, st_text = "none", "Нет даты"
                    elif next_dt < today:
                        st, st_text = "overdue", f"Просрочен {(today - next_dt).days} дн."
                        alsn_block["overdue_count"] += 1
                    elif next_dt <= end_of_next_month:
                        st, st_text = "upcoming", f"Через {(next_dt - today).days} дн."
                        alsn_block["upcoming_count"] += 1
                    else:
                        st, st_text = "ok", "В норме"

                    devices_out.append({
                        "type": dtype or "Прибор",
                        "number": dnum or "—",
                        "verification_date": ver_str or "—",
                        "next_date": next_dt.strftime("%d.%m.%Y") if next_dt else (next_str or "—"),
                        "status": st,
                        "status_text": st_text,
                    })
            alsn_block["devices"] = devices_out

    return {
        "today_str": today.strftime("%d.%m.%Y"),
        "passport": passport,
        "kp": kp_block,
        "repairs": repairs_block,
        "alsn": alsn_block,
    }


def get_fleet_summary(db_path: Path | None = None) -> dict:
    """Формирует сводную таблицу состояния всего парка локомотивов за один проход по БД (без N+1 запросов)."""
    c_db = db_path or DEFAULT_COMMON_DB
    today = dt.date.today()
    end_of_next_month = get_end_of_next_month(today)
    locos = list_active_locomotives(c_db)
    items: list[dict] = []

    kp_overdue = 0
    kp_upcoming = 0
    rep_overdue = 0
    alsn_overdue = 0

    if not c_db.exists() or not locos:
        return {
            "today_str": today.strftime("%d.%m.%Y"),
            "total": 0,
            "kp_overdue": 0,
            "kp_upcoming": 0,
            "repairs_overdue": 0,
            "alsn_overdue": 0,
            "items": [],
        }

    # Словари для однопроходной агрегации по номеру локомотива
    kp_last_by_loco: dict[str, dt.date] = {}
    next_sched_by_loco: dict[str, dict] = {}
    alsn_stats_by_loco: dict[str, dict] = {}

    with connect_sqlite(c_db) as conn:
        conn.row_factory = None
        cur = conn.cursor()
        existing_tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}

        # 1. Последние даты замеров КП по всем локомотивам одним запросом
        if "archive_data" in existing_tables:
            for l_num, l_date in cur.execute(
                """
                SELECT locomotive, MAX(measurement_date)
                FROM archive_data
                WHERE TRIM(COALESCE(locomotive, '')) <> '' AND TRIM(COALESCE(measurement_date, '')) <> ''
                GROUP BY locomotive
                """
            ).fetchall():
                parsed = parse_alsn_date(str(l_date or "").strip()[:10])
                if parsed:
                    kp_last_by_loco[str(l_num).strip()] = parsed

        # 2. Ближайшие плановые ремонты из «Графика ремонтов» (единый проход)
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
                    num_v = _to_float(rv[ci])
                    return num_v if (num_v and num_v > 0) else 0.0

                for obj in objects.values():
                    o_num = obj["number"].strip()
                    if not o_num:
                        continue
                    ser_n = obj["series"].strip()
                    kr_f = parse_alsn_date(obj["kr_fact"])
                    kr_p = kr_f or parse_alsn_date(obj["kr_plan"])
                    src = kr_f or kr_p
                    steps: list[tuple[str, dt.date | None, dt.date | None]] = [("КР", kr_p, kr_f)]
                    for cidx, code in enumerate(col_codes):
                        pm_val = _pm(code, ser_n)
                        fac = _ppr_code_factor(code)
                        derived = _ppr_add_months(src, pm_val * fac) if (src and pm_val > 0 and fac > 0) else None
                        p_dt = derived or parse_alsn_date(obj["plan"].get(cidx, ""))
                        f_dt = parse_alsn_date(obj["fact"].get(cidx, ""))
                        steps.append((code, p_dt, f_dt))
                        src = f_dt or p_dt or src
                    last_f = max((si for si, (_, _, fd) in enumerate(steps) if fd is not None), default=-1)
                    for si in range(last_f + 1, len(steps)):
                        code, p_dt, f_dt = steps[si]
                        if p_dt is not None and f_dt is None:
                            diff = (p_dt - today).days
                            status = "overdue" if diff < 0 else ("upcoming" if p_dt <= end_of_next_month else "ok")
                            next_sched_by_loco[o_num] = {
                                "code": code,
                                "date_str": p_dt.strftime("%d.%m.%Y"),
                                "status": status,
                                "rel_text": f"просрочен на {abs(diff)} дн." if diff < 0 else (f"через {diff} дн." if diff <= 60 else f"через {round(diff / 30)} мес."),
                            }
                            break

        # 3. Приборы безопасности АЛСН (единый проход по складу и привязкам)
        loco_tbl = "alsn_locomotives" if "alsn_locomotives" in existing_tables else ("locomotives" if "locomotives" in existing_tables else "")
        wh_tbl = "alsn_warehouse" if "alsn_warehouse" in existing_tables else ("warehouse" if "warehouse" in existing_tables else "")
        if loco_tbl:
            wh_map: dict[tuple[str, str], tuple[str, int]] = {}
            if wh_tbl:
                wh_cols = [r[1] for r in cur.execute(f"PRAGMA table_info({wh_tbl})").fetchall()]
                has_rep = "in_repair" in wh_cols
                sel = "type, number, COALESCE(next_verification_date, '')" + (", COALESCE(in_repair, 0)" if has_rep else "")
                for wr in cur.execute(f"SELECT {sel} FROM {wh_tbl}").fetchall():
                    dt_t = str(wr[0] or "").strip().lower()
                    dt_n = str(wr[1] or "").strip().lower()
                    if not dt_n:
                        continue
                    cn = dt_n.lstrip("0") or "0"
                    in_r = 1 if (has_rep and wr[3] in (1, "1", True, "true", "True")) else 0
                    val = (str(wr[2] or "").strip(), in_r)
                    if dt_t:
                        wh_map[(dt_t, dt_n)] = val
                        wh_map[(dt_t, cn)] = val
                    wh_map[("*", dt_n)] = val
                    wh_map[("*", cn)] = val

            for l_num_raw, dev_json in cur.execute(f"SELECT number, devices_json FROM {loco_tbl}").fetchall():
                l_num = str(l_num_raw or "").strip()
                if not l_num:
                    continue
                try:
                    devs = json.loads(dev_json or "[]")
                except Exception:
                    devs = []
                tot, over, upc = 0, 0, 0
                for d in devs:
                    if not isinstance(d, dict):
                        continue
                    dtype = str(d.get("type") or "").strip()
                    dnum = str(d.get("number") or "").strip()
                    if not dtype and not dnum:
                        continue
                    tot += 1
                    lk_t, lk_n = dtype.lower(), dnum.lower()
                    lk_nc = lk_n.lstrip("0") or "0"
                    wh = wh_map.get((lk_t, lk_n)) or wh_map.get((lk_t, lk_nc)) or wh_map.get(("*", lk_n)) or wh_map.get(("*", lk_nc))
                    if wh and wh[1]:
                        continue
                    next_dt = parse_alsn_date(wh[0]) if wh else None
                    if next_dt:
                        if next_dt < today:
                            over += 1
                        elif next_dt <= end_of_next_month:
                            upc += 1
                alsn_stats_by_loco[l_num] = {"total": tot, "overdue": over, "upcoming": upc}

    # Собираем итоговые строки по всем активным локомотивам
    for loco in locos:
        num = loco["number"]
        is_diesel = bool(loco.get("is_diesel"))
        last_dt = kp_last_by_loco.get(num)
        kp_date = last_dt.strftime("%d.%m.%Y") if last_dt else "—"
        kp_limit = ""
        if last_dt:
            if is_diesel:
                limit_dt = last_dt + dt.timedelta(days=KP_RECHECK_DAYS)
                kp_limit = limit_dt.strftime("%d.%m.%Y")
                if limit_dt < today:
                    kp_status = "overdue"
                    kp_text = f"Просрочен на {(today - limit_dt).days} дн."
                    kp_overdue += 1
                elif limit_dt <= end_of_next_month:
                    rem = (limit_dt - today).days
                    kp_status = "upcoming"
                    kp_text = "Сегодня крайний срок" if rem == 0 else f"Осталось {rem} дн."
                    kp_upcoming += 1
                else:
                    kp_status = "ok"
                    kp_text = f"В норме (до {kp_limit})"
            else:
                kp_status = "ok"
                kp_text = "Тяговый агрегат (без 30-дн. регламента)"
        else:
            kp_status = "none"
            kp_text = "Нет замеров"

        next_rep = next_sched_by_loco.get(num)
        rep_status = (next_rep or {}).get("status") or "none"
        if rep_status == "overdue":
            rep_overdue += 1

        a_stat = alsn_stats_by_loco.get(num) or {"total": 0, "overdue": 0, "upcoming": 0}
        a_tot, a_over, a_up = a_stat["total"], a_stat["overdue"], a_stat["upcoming"]
        if a_over > 0:
            alsn_overdue += 1
            a_status = "overdue"
            a_text = f"Просрочено: {a_over} из {a_tot}"
        elif a_up > 0:
            a_status = "upcoming"
            a_text = f"Скоро: {a_up} из {a_tot}"
        elif a_tot > 0:
            a_status = "ok"
            a_text = f"В норме ({a_tot})"
        else:
            a_status = "none"
            a_text = "Нет приборов"

        has_issue = (kp_status in ("overdue", "upcoming")) or (rep_status in ("overdue", "upcoming")) or (a_status in ("overdue", "upcoming"))

        items.append({
            "number": num,
            "series": loco["series"],
            "label": loco["label"],
            "inv": loco.get("inv") or "",
            "is_diesel": is_diesel,
            "kp_date": kp_date,
            "kp_limit": kp_limit,
            "kp_status": kp_status,
            "kp_text": kp_text,
            "rep_code": (next_rep or {}).get("code") or "—",
            "rep_date": (next_rep or {}).get("date_str") or "",
            "rep_status": rep_status,
            "rep_text": (next_rep or {}).get("rel_text") or "Не задан",
            "alsn_total": a_tot,
            "alsn_overdue": a_over,
            "alsn_upcoming": a_up,
            "alsn_status": a_status,
            "alsn_text": a_text,
            "has_issue": has_issue,
        })

    return {
        "today_str": today.strftime("%d.%m.%Y"),
        "total": len(items),
        "kp_overdue": kp_overdue,
        "kp_upcoming": kp_upcoming,
        "repairs_overdue": rep_overdue,
        "alsn_overdue": alsn_overdue,
        "items": items,
    }
