from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time
import sys
from http import HTTPStatus
from pathlib import Path
import re

from fastapi import FastAPI, Request, Response, Form, Depends, HTTPException, Cookie, status
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates
import uvicorn

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
if str(ROOT.parent) not in sys.path:
    sys.path.insert(0, str(ROOT.parent))
from rtps_common import connect_sqlite, resolve_user_access, module_has_access, module_role
from overdue import get_overdue_summary
from locomotive_card import list_active_locomotives, get_locomotive_card, get_fleet_summary
from employee_card import get_employee_card
from calendar_events import get_upcoming_calendar

DATA_DIR = ROOT / "data"
SHARED_DATA_DIR = ROOT.parent / "data"
AUTH_FILE = SHARED_DATA_DIR / "web_auth.json"
ACCESS_STATE_FILE = SHARED_DATA_DIR / "web_access.json"
WEB_SECRET_FILE = SHARED_DATA_DIR / "web_secret.txt"
LEGACY_WEB_SECRET_FILE = DATA_DIR / "web_secret.txt"
SESSION_COOKIE = "rtps_session"
SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
MAIN_SITE_URL = os.environ.get("MAIN_SITE_URL", "http://yrtps.ru")
# Адрес АЛСН теперь унифицирован с общим порталом через обратный прокси Nginx
ALSN_SITE_URL = os.environ.get("ALSN_SITE_URL", MAIN_SITE_URL)
OTPUSK_SITE_URL = os.environ.get("OTPUSK_SITE_URL", "http://yrtps.ru/otpusk")

FAILED_ATTEMPTS: dict[str, list[float]] = {}
DB_FILE = ROOT.parent / "base" / "web_users.db"
COMMON_DB_FILE = ROOT.parent / "base" / "common_database.db"
# Все рабочие модули (включая АЛСН и Оборудование) используют единую базу base/common_database.db
ALSN_DB_FILE = COMMON_DB_FILE
EQUIPMENT_DB_FILE = COMMON_DB_FILE
# Идентификатор сборки веб-сервиса
BUILD_ID = "web-main-2026-11-19"

app = FastAPI(title="RTPS Web Main")
templates = Jinja2Templates(directory=str(ROOT / "templates"))

def normalize_admin_modules(modules_str: str) -> str:
    modules = [m.strip() for m in str(modules_str or "").split(",") if m.strip()]
    by_name = {m.split(":", 1)[0]: i for i, m in enumerate(modules)}
    for module_name in ("grafik_ppr", "zamer_kp", "spravochnik", "tabel", "edu", "alsn", "otpusk", "equipment"):
        if module_name in by_name:
            modules[by_name[module_name]] = f"{module_name}:edit"
        else:
            modules.append(f"{module_name}:edit")
    if "admin" not in modules:
        modules.append("admin")
    return ",".join(modules)

def load_web_secret() -> str:
    if WEB_SECRET_FILE.exists():
        return WEB_SECRET_FILE.read_text(encoding="utf-8").strip()
    SHARED_DATA_DIR.mkdir(parents=True, exist_ok=True)
    sec = secrets.token_urlsafe(32)
    WEB_SECRET_FILE.write_text(sec, encoding="utf-8")
    return sec

def load_legacy_web_secret() -> str:
    if LEGACY_WEB_SECRET_FILE.exists():
        return LEGACY_WEB_SECRET_FILE.read_text(encoding="utf-8").strip()
    return ""

def load_auth_config() -> tuple[str, str, str]:
    if not AUTH_FILE.exists():
        SHARED_DATA_DIR.mkdir(parents=True, exist_ok=True)
        AUTH_FILE.write_text(json.dumps({"user": "user", "view_password": "123", "edit_password": "456"}, indent=2), encoding="utf-8")
    try:
        cfg = json.loads(AUTH_FILE.read_text(encoding="utf-8"))
        return cfg.get("user", "user"), cfg.get("view_password", "123"), cfg.get("edit_password", "456")
    except Exception:
        return "user", "123", "456"

WEB_USER, WEB_VIEW_PASSWORD, WEB_EDIT_PASSWORD = load_auth_config()

def init_db() -> None:
    try:
        DB_FILE.parent.mkdir(parents=True, exist_ok=True)
        with connect_sqlite(DB_FILE) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    password TEXT UNIQUE NOT NULL,
                    full_name TEXT NOT NULL,
                    role TEXT NOT NULL,
                    allowed_modules TEXT NOT NULL
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS login_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_name TEXT NOT NULL,
                    login_time TEXT NOT NULL,
                    event_type TEXT NOT NULL DEFAULT 'Авторизация',
                    module_name TEXT NOT NULL DEFAULT ''
                )
            """)
            # Безопасная миграция старой таблицы login_logs (добавляем тип события и модуль)
            log_cols = {row[1] for row in conn.execute("PRAGMA table_info(login_logs)").fetchall()}
            if "event_type" not in log_cols:
                conn.execute("ALTER TABLE login_logs ADD COLUMN event_type TEXT NOT NULL DEFAULT 'Авторизация'")
            if "module_name" not in log_cols:
                conn.execute("ALTER TABLE login_logs ADD COLUMN module_name TEXT NOT NULL DEFAULT ''")
            # Таблица текущего онлайна и времени последнего визита пользователей
            conn.execute("""
                CREATE TABLE IF NOT EXISTS user_presence (
                    user_name TEXT PRIMARY KEY,
                    last_seen TEXT NOT NULL,
                    last_seen_ts INTEGER NOT NULL,
                    current_module TEXT NOT NULL DEFAULT '',
                    last_visit_logged_ts INTEGER NOT NULL DEFAULT 0
                )
            """)
            # Таблица аудита сохранений по всем модулям комплекса
            conn.execute("""
                CREATE TABLE IF NOT EXISTS save_audit_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_name TEXT NOT NULL,
                    module_name TEXT NOT NULL,
                    details TEXT NOT NULL DEFAULT '',
                    saved_at TEXT NOT NULL
                )
            """)
            cur = conn.cursor()
            cur.execute("SELECT COUNT(*) FROM users")
            if cur.fetchone()[0] == 0:
                conn.execute(
                    "INSERT INTO users (password, full_name, role, allowed_modules) VALUES (?, ?, ?, ?)",
                    ("12345", "Администратор (Главный)", "admin", "zamer_kp,grafik_ppr,spravochnik,tabel,edu,alsn,otpusk,equipment,admin")
                )
                print("Создан администратор по умолчанию. Пароль: 12345")
            else:
                cur.execute("SELECT id, allowed_modules FROM users WHERE role='admin'")
                for user_id, allowed_modules in cur.fetchall():
                    conn.execute(
                        "UPDATE users SET allowed_modules=? WHERE id=?",
                        (normalize_admin_modules(allowed_modules), user_id),
                    )
            # Автоочистка старых записей журналов при старте (храним последние 5000 записей)
            _prune_old_logs_conn(conn, max_rows=5000)
    except Exception as e:
        print("Ошибка инициализации БД:", e)


def _prune_old_logs_conn(conn: sqlite3.Connection, max_rows: int = 5000) -> None:
    """Удаляет самые старые записи из login_logs и save_audit_logs сверх лимита max_rows."""
    for tbl in ("login_logs", "save_audit_logs"):
        try:
            cnt = conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]
            if cnt and cnt > max_rows:
                conn.execute(
                    f"DELETE FROM {tbl} WHERE id NOT IN (SELECT id FROM {tbl} ORDER BY id DESC LIMIT ?)",
                    (max_rows,),
                )
        except Exception:
            pass


def ensure_common_db_indexes() -> None:
    """Создаёт индексы в common_database.db для ускорения выборок просрочек, сводок и карточек."""
    if not COMMON_DB_FILE.exists():
        return
    try:
        with connect_sqlite(COMMON_DB_FILE) as conn:
            tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
            index_defs = [
                ("archive_data", "CREATE INDEX IF NOT EXISTS idx_archive_loco_date ON archive_data (locomotive, measurement_date)"),
                ("repairs", "CREATE INDEX IF NOT EXISTS idx_repairs_yt ON repairs (y, t)"),
                ("timesheet", "CREATE INDEX IF NOT EXISTS idx_timesheet_ym_tab ON timesheet (y, m, tab_num)"),
                ("employees", "CREATE INDEX IF NOT EXISTS idx_employees_ytab ON employees (y, tab_num)"),
                ("employee_trainings", "CREATE INDEX IF NOT EXISTS idx_emp_trainings_tab ON employee_trainings (tab_num)"),
            ]
            for tbl, ddl in index_defs:
                if tbl in tables:
                    conn.execute(ddl)
    except Exception as exc:
        print(f"[indexes] Ошибка создания индексов: {exc}")


init_db()
ensure_common_db_indexes()

@app.get("/_version")
async def version():
    return {"app": "web_main", "build": BUILD_ID}


# Общий клиентский скрипт открытия окна «Помощь» поверх любого модуля без перехода на главную
HELP_MODAL_JS = """
(function () {
  if (window.openRtpsHelpModal) return;

  let overlay = null;
  let iframe = null;

  // Закрытие оверлея с окном помощи
  function closeHelpOverlay() {
    if (overlay) {
      overlay.style.display = 'none';
    }
  }

  // Ленивое создание оверлея и iframe при первом открытии помощи
  function ensureOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = 'rtpsHelpOverlay';
    overlay.style.cssText = [
      'display:none',
      'position:fixed',
      'inset:0',
      'z-index:999999',
      'background:rgba(16,32,51,0.48)',
      'backdrop-filter:blur(4px)',
      'align-items:center',
      'justify-content:center'
    ].join(';');

    iframe = document.createElement('iframe');
    iframe.title = 'Помощь';
    iframe.style.cssText = 'width:100%;height:100%;border:0;background:transparent;';
    overlay.appendChild(iframe);
    document.body.appendChild(overlay);

    window.addEventListener('message', function (ev) {
      if (ev && ev.data && ev.data.type === 'rtps-close-help') {
        closeHelpOverlay();
      }
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && overlay && overlay.style.display !== 'none') {
        closeHelpOverlay();
      }
    });
  }

  window.openRtpsHelpModal = function (section, event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    ensureOverlay();
    const secName = section || 'access';
    const sec = encodeURIComponent(secName);
    if (iframe.getAttribute('data-loaded') === '1' && iframe.contentWindow) {
      iframe.contentWindow.postMessage({ type: 'rtps-open-help', section: secName }, '*');
    } else {
      iframe.setAttribute('data-loaded', '1');
      iframe.src = '/?help=' + sec + '&embed=1';
    }
    overlay.style.display = 'flex';
    return false;
  };

  // Отправка пульса активности (heartbeat) для отслеживания онлайна и повторных визитов
  function sendRtpsHeartbeat() {
    if (document.visibilityState === 'hidden') return;
    try {
      const path = (window.location && window.location.pathname) ? window.location.pathname : '/';
      fetch('/api/heartbeat?path=' + encodeURIComponent(path), {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true
      }).catch(function () {});
    } catch (_) {}
  }
  if (!window.__rtpsHeartbeatStarted) {
    window.__rtpsHeartbeatStarted = true;
    sendRtpsHeartbeat();
    setInterval(sendRtpsHeartbeat, 60000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') sendRtpsHeartbeat();
    });
  }

  // Аккуратная подсказка в модулях с сотрудниками, если локальный файл ПДн не загружен в браузер
  function checkLocalPdnNotice() {
    try {
      const path = (window.location && window.location.pathname) ? window.location.pathname.toLowerCase() : '/';
      const needsPdn = path.startsWith('/tabel') || path.startsWith('/otpusk') || path.startsWith('/edu');
      if (!needsPdn) return;
      if (sessionStorage.getItem('rtps_pdn_banner_dismissed') === '1') return;
      const raw1 = localStorage.getItem('rtps_emp_dict');
      const raw2 = localStorage.getItem('rtps_employees_full_dict');
      const hasPdn = (raw1 && raw1.length > 4) || (raw2 && raw2.length > 4);
      if (hasPdn || document.getElementById('rtpsPdnNoticeBanner')) return;

      const bar = document.createElement('div');
      bar.id = 'rtpsPdnNoticeBanner';
      bar.style.cssText = [
        'position:sticky',
        'top:0',
        'z-index:9990',
        'display:flex',
        'align-items:center',
        'justify-content:center',
        'gap:10px',
        'flex-wrap:wrap',
        'padding:7px 14px',
        'background:#fffbeb',
        'border-bottom:1px solid #fde68a',
        'color:#92400e',
        'font-family:Segoe UI, Arial, sans-serif',
        'font-size:13px',
        'line-height:1.35'
      ].join(';');
      bar.innerHTML = [
        '<span>⚠️ Локальный файл ПДн не загружен в этот браузер — вместо ФИО отображаются коды.</span>',
        '<a href="/spravochnik" style="color:#1d4ed8;font-weight:700;text-decoration:none;padding:2px 9px;border-radius:6px;background:#eff6ff;border:1px solid #bfdbfe;">Загрузить в Справочнике &rarr;</a>',
        '<button type="button" aria-label="Скрыть" style="background:none;border:0;color:#92400e;font-size:18px;line-height:1;cursor:pointer;padding:0 4px;">&times;</button>'
      ].join('');
      const closeBtn = bar.querySelector('button');
      if (closeBtn) {
        closeBtn.addEventListener('click', function () {
          sessionStorage.setItem('rtps_pdn_banner_dismissed', '1');
          bar.remove();
        });
      }
      if (document.body) {
        document.body.insertBefore(bar, document.body.firstChild);
      }
    } catch (_) {}
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', checkLocalPdnNotice);
  } else {
    checkLocalPdnNotice();
  }
})();
"""


@app.get("/help-modal.js")
async def help_modal_js():
    """Общий скрипт показа окна «Помощь» поверх текущего модуля без перехода на главную."""
    return Response(
        content=HELP_MODAL_JS,
        media_type="application/javascript; charset=utf-8",
        headers={"Cache-Control": "no-cache"},
    )


# Манифест, иконка и Service Worker для установки РТПС на телефон как PWA-приложение
PWA_MANIFEST_JSON = json.dumps(
    {
        "name": "Участок РТПС",
        "short_name": "РТПС",
        "description": "Комплекс учёта и планирования участка РТПС",
        "start_url": "/",
        "scope": "/",
        "display": "standalone",
        "background_color": "#f4f7fb",
        "theme_color": "#276ef1",
        "icons": [
            {
                "src": "/pwa-icon.svg",
                "sizes": "any",
                "type": "image/svg+xml",
                "purpose": "any maskable",
            }
        ],
    },
    ensure_ascii=False,
)

PWA_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#276ef1"/>
      <stop offset="100%" stop-color="#1d4ed8"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <text x="256" y="290" text-anchor="middle" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="146" font-weight="800" letter-spacing="4">РТПС</text>
  <rect x="96" y="346" width="320" height="18" rx="9" fill="rgba(255,255,255,0.35)"/>
</svg>"""

PWA_SW_JS = """// Service Worker для установки РТПС как PWA (всегда сеть-приоритет, без устаревшего кэша данных)
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', (event) => {
  // Пропускаем запросы напрямую в сеть, чтобы всегда отображать актуальные данные из БД
  event.respondWith(fetch(event.request));
});
"""


@app.get("/manifest.json")
async def pwa_manifest():
    """Веб-манифест PWA для установки на экран смартфона."""
    return Response(content=PWA_MANIFEST_JSON, media_type="application/manifest+json; charset=utf-8")


@app.get("/pwa-icon.svg")
async def pwa_icon():
    """Векторная иконка приложения РТПС для PWA и вкладок браузера."""
    return Response(content=PWA_ICON_SVG, media_type="image/svg+xml; charset=utf-8", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/sw.js")
async def pwa_service_worker():
    """Service Worker для поддержки установки PWA."""
    return Response(content=PWA_SW_JS, media_type="application/javascript; charset=utf-8", headers={"Cache-Control": "no-cache"})

def _cookie_value(user_id: str, role: str, modules: str, full_name: str) -> str:
    import urllib.parse
    sec = load_web_secret()
    enc_id = urllib.parse.quote(user_id)
    enc_r = urllib.parse.quote(role)
    enc_m = urllib.parse.quote(modules)
    enc_f = urllib.parse.quote(full_name)
    raw = f"{enc_id}|{enc_r}|{enc_m}|{enc_f}"
    sig = hmac.new(sec.encode(), raw.encode(), hashlib.sha256).hexdigest()
    return f"{raw}|{sig}"

MSK_TZ = dt.timezone(dt.timedelta(hours=3))


def msk_now() -> dt.datetime:
    """Возвращает текущее время в часовом поясе Москвы (UTC+3)."""
    return dt.datetime.now(MSK_TZ).replace(tzinfo=None)


# Интервал (сек), в течение которого пользователь считается онлайн, и пауза между записями визитов
ONLINE_WINDOW_SECONDS = 180
VISIT_LOG_COOLDOWN_SECONDS = 1800
_LAST_LOG_PRUNE_TS = 0


def _resolve_module_name(path_str: str) -> str:
    """Определяет человекочитаемое название модуля по URL-пути."""
    p = str(path_str or "/").strip().lower()
    if p.startswith("/grafik-ppr"):
        return "График ППР"
    if p.startswith("/zamer-kp"):
        return "Замер КП"
    if p.startswith("/tabel"):
        return "Табель учета"
    if p.startswith("/otpusk"):
        return "График отпусков"
    if p.startswith("/edu"):
        return "Обучение"
    if p.startswith("/alsn"):
        return "АЛСН"
    if p.startswith("/equipment"):
        return "Оборудование"
    if p.startswith("/spravochnik"):
        return "Справочник"
    if p.startswith("/logs"):
        return "Журнал"
    if p.startswith("/users"):
        return "Управление доступом"
    return "Главная"


def _record_user_activity(user_name: str, module_name: str, force_event_type: str | None = None) -> None:
    """Обновляет статус онлайна пользователя и при необходимости добавляет запись в журнал входов/визитов."""
    clean_name = str(user_name or "").strip()
    if not clean_name:
        return
    now_dt = msk_now()
    now_str = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    now_ts = int(time.time())
    mod = str(module_name or "Главная").strip()
    try:
        with connect_sqlite(DB_FILE) as conn:
            row = conn.execute(
                "SELECT last_visit_logged_ts FROM user_presence WHERE user_name=?",
                (clean_name,),
            ).fetchone()
            prev_logged_ts = int(row[0] or 0) if row else 0
            should_log = bool(force_event_type) or (now_ts - prev_logged_ts >= VISIT_LOG_COOLDOWN_SECONDS)
            new_logged_ts = now_ts if should_log else prev_logged_ts

            conn.execute(
                """
                INSERT INTO user_presence (user_name, last_seen, last_seen_ts, current_module, last_visit_logged_ts)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(user_name) DO UPDATE SET
                    last_seen = excluded.last_seen,
                    last_seen_ts = excluded.last_seen_ts,
                    current_module = excluded.current_module,
                    last_visit_logged_ts = excluded.last_visit_logged_ts
                """,
                (clean_name, now_str, now_ts, mod, new_logged_ts),
            )
            if should_log:
                ev_type = force_event_type or "Визит"
                conn.execute(
                    "INSERT INTO login_logs (user_name, login_time, event_type, module_name) VALUES (?, ?, ?, ?)",
                    (clean_name, now_str, ev_type, mod),
                )
                # Периодическая автоочистка журналов (не чаще раза в час)
                global _LAST_LOG_PRUNE_TS
                if now_ts - _LAST_LOG_PRUNE_TS >= 3600:
                    _LAST_LOG_PRUNE_TS = now_ts
                    _prune_old_logs_conn(conn, max_rows=5000)
    except Exception as exc:
        print(f"[presence] Ошибка записи активности: {exc}")


def _get_online_users(window_seconds: int = ONLINE_WINDOW_SECONDS) -> list[dict]:
    """Возвращает список пользователей, проявлявших активность за последние window_seconds секунд."""
    cutoff_ts = int(time.time()) - int(window_seconds)
    online: list[dict] = []
    try:
        with connect_sqlite(DB_FILE) as conn:
            rows = conn.execute(
                """
                SELECT user_name, last_seen, last_seen_ts, current_module
                FROM user_presence
                WHERE last_seen_ts >= ?
                ORDER BY last_seen_ts DESC
                """,
                (cutoff_ts,),
            ).fetchall()
            now_ts = int(time.time())
            for r in rows:
                ago_sec = max(0, now_ts - int(r[2] or 0))
                ago_text = "только что" if ago_sec < 30 else f"{max(1, ago_sec // 60)} мин. назад"
                online.append({
                    "user_name": r[0],
                    "last_seen": r[1],
                    "time_short": str(r[1] or "")[11:16],
                    "current_module": r[3] or "Главная",
                    "ago_text": ago_text,
                })
    except Exception as exc:
        print(f"[presence] Ошибка чтения онлайна: {exc}")
    return online


def _get_recent_logs(limit: int = 150) -> list[dict]:
    """Возвращает последние записи журнала входов и визитов."""
    logs: list[dict] = []
    with connect_sqlite(DB_FILE) as conn:
        rows = conn.execute(
            """
            SELECT id, user_name, login_time, COALESCE(event_type, 'Авторизация'), COALESCE(module_name, '')
            FROM login_logs
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        for l in rows:
            logs.append({
                "id": l[0],
                "user_name": l[1],
                "login_time": l[2],
                "event_type": l[3] or "Авторизация",
                "module_name": l[4] or "",
            })
    return logs


@app.post("/api/heartbeat")
@app.get("/api/heartbeat")
async def api_heartbeat(request: Request, path: str = "/"):
    """Принимает пульс активности пользователя из любого модуля для онлайна и журнала визитов."""
    session = get_current_session(request)
    if not session:
        return Response(status_code=204)
    _record_user_activity(session["full_name"], _resolve_module_name(path))
    return Response(status_code=204)


@app.get("/api/quick-search-index")
async def api_quick_search_index(request: Request):
    """Возвращает облегчённый индекс локомотивов, сотрудников, приборов АЛСН и оборудования для быстрого поиска."""
    session = get_current_session(request)
    if not session:
        return Response(content='{"error":"Unauthorized"}', status_code=401, media_type="application/json")

    locomotives = list_active_locomotives(COMMON_DB_FILE)
    employees: list[dict] = []
    alsn_devices: list[dict] = []
    equipment_items: list[dict] = []

    if COMMON_DB_FILE.exists():
        try:
            with connect_sqlite(COMMON_DB_FILE) as conn:
                conn.row_factory = None
                cur = conn.cursor()
                existing_tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}

                # 1. Сотрудники (обезличенные — ПДн расшифровываются на клиенте)
                if "employees" in existing_tables:
                    y_row = cur.execute("SELECT MAX(y) FROM employees").fetchone()
                    max_y = int(y_row[0]) if y_row and y_row[0] is not None else dt.date.today().year
                    rows = cur.execute(
                        """
                        SELECT DISTINCT tab_num, name, COALESCE(pos, ''), COALESCE(exclude_date, '')
                        FROM employees
                        WHERE y=? AND TRIM(COALESCE(name, '')) <> ''
                        ORDER BY rowid ASC
                        """,
                        (max_y,),
                    ).fetchall()
                    seen_tabs: set[str] = set()
                    for r in rows:
                        tab_num = str(r[0] or "").strip()
                        name = str(r[1] or "").strip()
                        pos = str(r[2] or "").strip()
                        exc = str(r[3] or "").strip()
                        if exc:
                            continue
                        key = tab_num or name
                        if key in seen_tabs:
                            continue
                        seen_tabs.add(key)
                        digits = "".join(ch for ch in (tab_num or name) if ch.isdigit())
                        num_part = int(digits) if digits else 0
                        employees.append({
                            "id": f"ID_{num_part:03d}" if num_part else tab_num,
                            "num": num_part,
                            "tab_num": tab_num,
                            "name": f"Работник №{num_part}" if num_part else name,
                            "pos": f"Должность №{num_part}" if num_part else pos,
                        })

                # 2. Приборы безопасности АЛСН (сопоставляем с локомотивами для точного местонахождения)
                wh_table = "alsn_warehouse" if "alsn_warehouse" in existing_tables else ("warehouse" if "warehouse" in existing_tables else "")
                loco_table = "alsn_locomotives" if "alsn_locomotives" in existing_tables else ("locomotives" if "locomotives" in existing_tables else "")
                if wh_table:
                    loco_map: dict[tuple[str, str], str] = {}
                    if loco_table:
                        try:
                            for lr in cur.execute(f"SELECT series, number, devices_json FROM {loco_table}").fetchall():
                                ser = str(lr[0] or "").strip()
                                num = str(lr[1] or "").strip()
                                loco_lbl = f"{ser} №{num}".strip() if ser and num else (num or ser)
                                for d in json.loads(lr[2] or "[]"):
                                    if isinstance(d, dict):
                                        dt_t = str(d.get("type") or "").strip().lower()
                                        dt_n = str(d.get("number") or "").strip().lower()
                                        if dt_n:
                                            cn = dt_n.lstrip("0") or "0"
                                            if dt_t:
                                                loco_map[(dt_t, dt_n)] = loco_lbl
                                                loco_map[(dt_t, cn)] = loco_lbl
                                            loco_map[("*", dt_n)] = loco_lbl
                                            loco_map[("*", cn)] = loco_lbl
                        except Exception:
                            pass

                    wh_cols = [c[1] for c in cur.execute(f"PRAGMA table_info({wh_table})").fetchall()]
                    has_rep = "in_repair" in wh_cols
                    q_cols = "type, number, COALESCE(next_verification_date, ''), COALESCE(location, '')" + (", COALESCE(in_repair, 0)" if has_rep else "")
                    for wr in cur.execute(f"SELECT {q_cols} FROM {wh_table} ORDER BY sort_order ASC, id ASC").fetchall():
                        d_type = str(wr[0] or "").strip()
                        d_num = str(wr[1] or "").strip()
                        if not d_type and not d_num:
                            continue
                        dt_l = d_type.lower()
                        dn_l = d_num.lower()
                        cn_l = dn_l.lstrip("0") or "0"
                        loc = (
                            loco_map.get((dt_l, dn_l))
                            or loco_map.get((dt_l, cn_l))
                            or loco_map.get(("*", dn_l))
                            or loco_map.get(("*", cn_l))
                            or str(wr[3] or "").strip()
                            or "Депо"
                        )
                        in_rep = bool(wr[4] in (1, "1", True, "true", "True")) if has_rep else False
                        label = f"{d_type} №{d_num}".strip() if d_type and d_num else (d_num or d_type)
                        alsn_devices.append({
                            "type": d_type,
                            "number": d_num,
                            "label": label,
                            "location": loc,
                            "next_date": str(wr[2] or "").strip(),
                            "in_repair": in_rep,
                        })

                # 3. Оборудование и инструмент (домкраты + инструмент)
                if "jacks" in existing_tables:
                    for jr in cur.execute(
                        "SELECT COALESCE(name, ''), COALESCE(inv_number, ''), COALESCE(next_test_date, ''), COALESCE(in_repair, 0) FROM jacks ORDER BY sort_order ASC, id ASC"
                    ).fetchall():
                        j_name = str(jr[0] or "").strip()
                        j_inv = str(jr[1] or "").strip()
                        if not j_name and not j_inv:
                            continue
                        equipment_items.append({
                            "category": "Домкраты",
                            "name": j_name,
                            "inv_number": j_inv,
                            "location": "Участок РТПС",
                            "next_date": str(jr[2] or "").strip(),
                            "in_repair": bool(jr[3] in (1, "1", True, "true", "True")),
                        })
                if "tools" in existing_tables:
                    for tr in cur.execute(
                        "SELECT COALESCE(category, ''), COALESCE(name, ''), COALESCE(inv_number, ''), COALESCE(location, ''), COALESCE(next_test_date, ''), COALESCE(in_repair, 0) FROM tools ORDER BY sort_order ASC, id ASC"
                    ).fetchall():
                        t_cat = str(tr[0] or "Оборудование").strip()
                        t_name = str(tr[1] or "").strip()
                        t_inv = str(tr[2] or "").strip()
                        if not t_name and not t_inv:
                            continue
                        equipment_items.append({
                            "category": t_cat,
                            "name": t_name,
                            "inv_number": t_inv,
                            "location": str(tr[3] or "").strip() or "Участок РТПС",
                            "next_date": str(tr[4] or "").strip(),
                            "in_repair": bool(tr[5] in (1, "1", True, "true", "True")),
                        })
        except Exception as exc:
            print(f"[quick-search] Ошибка чтения индекса: {exc}")

    return Response(
        content=json.dumps(
            {
                "locomotives": locomotives,
                "employees": employees,
                "alsn": alsn_devices,
                "equipment": equipment_items,
            },
            ensure_ascii=False,
        ),
        media_type="application/json",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/locomotives")
async def api_locomotives(request: Request):
    """Возвращает список активных локомотивов для «Карточки локомотива»."""
    session = get_current_session(request)
    if not session:
        return Response(content='{"error":"Unauthorized"}', status_code=401, media_type="application/json")
    return Response(
        content=json.dumps({"locomotives": list_active_locomotives(COMMON_DB_FILE)}, ensure_ascii=False),
        media_type="application/json",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/calendar")
async def api_calendar(request: Request, days: int = 30):
    """Возвращает единую ленту предстоящих событий участка на ближайшие N дней."""
    session = get_current_session(request)
    if not session:
        return Response(content='{"error":"Unauthorized"}', status_code=401, media_type="application/json")
    data = get_upcoming_calendar(days, COMMON_DB_FILE)
    return Response(
        content=json.dumps(data, ensure_ascii=False),
        media_type="application/json",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/fleet-summary")
async def api_fleet_summary(request: Request):
    """Возвращает сводную таблицу состояния всего парка локомотивов."""
    session = get_current_session(request)
    if not session:
        return Response(content='{"error":"Unauthorized"}', status_code=401, media_type="application/json")
    data = get_fleet_summary(COMMON_DB_FILE)
    return Response(
        content=json.dumps(data, ensure_ascii=False),
        media_type="application/json",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/locomotive-card")
async def api_locomotive_card(request: Request, number: str = ""):
    """Возвращает сводную карточку локомотива (паспорт, КП, ремонты, АЛСН)."""
    session = get_current_session(request)
    if not session:
        return Response(content='{"error":"Unauthorized"}', status_code=401, media_type="application/json")
    data = get_locomotive_card(number.strip(), COMMON_DB_FILE)
    return Response(
        content=json.dumps(data, ensure_ascii=False),
        media_type="application/json",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/employee-card")
async def api_employee_card(request: Request, tab: str = ""):
    """Возвращает сводную карточку сотрудника (обезличенную — ПДн расшифровываются на клиенте)."""
    session = get_current_session(request)
    if not session:
        return Response(content='{"error":"Unauthorized"}', status_code=401, media_type="application/json")
    data = get_employee_card(tab.strip(), COMMON_DB_FILE)
    return Response(
        content=json.dumps(data, ensure_ascii=False),
        media_type="application/json",
        headers={"Cache-Control": "no-store"},
    )


def _get_recent_save_logs(limit: int = 150) -> list[dict]:
    """Возвращает последние записи аудита сохранений по всем модулям."""
    saves: list[dict] = []
    try:
        with connect_sqlite(DB_FILE) as conn:
            rows = conn.execute(
                """
                SELECT id, user_name, module_name, COALESCE(details, ''), saved_at
                FROM save_audit_logs
                ORDER BY id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
            for r in rows:
                saves.append({
                    "id": r[0],
                    "user_name": r[1],
                    "module_name": r[2],
                    "details": r[3] or "",
                    "saved_at": r[4],
                })
    except Exception:
        pass
    return saves


@app.get("/api/backup-db")
async def api_backup_db(request: Request):
    """Формирует и отдаёт администратору актуальный ZIP-бэкап баз данных (common_database.db и web_users.db)."""
    session = get_current_session(request)
    if not session or (session["role"] != "admin" and "admin" not in session["modules"]):
        return Response(content='{"error":"Forbidden"}', status_code=403, media_type="application/json")

    import io
    import tempfile
    import zipfile

    ts = msk_now().strftime("%Y-%m-%d_%H-%M")
    buf = io.BytesIO()
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for db_src in (COMMON_DB_FILE, DB_FILE):
                if not db_src.exists():
                    continue
                tmp_copy = tmp_path / db_src.name
                # Безопасное копирование через встроенный механизм SQLite backup (без блокировок и битых транзакций)
                with sqlite3.connect(db_src) as src_conn, sqlite3.connect(tmp_copy) as dst_conn:
                    src_conn.backup(dst_conn)
                zf.write(tmp_copy, arcname=db_src.name)

    filename = f"rtps_backup_{ts}.zip"
    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


def _fmt_bytes(num_bytes: int) -> str:
    """Форматирует размер файла в читаемый вид (Б / КБ / МБ)."""
    size = float(max(0, int(num_bytes or 0)))
    if size < 1024:
        return f"{int(size)} Б"
    if size < 1024 * 1024:
        return f"{size / 1024:.1f} КБ"
    return f"{size / (1024 * 1024):.2f} МБ"


def _fmt_mtime_msk(path: Path) -> str:
    """Возвращает дату и время изменения файла в часовом поясе МСК."""
    try:
        ts = path.stat().st_mtime
        return dt.datetime.fromtimestamp(ts, tz=MSK_TZ).strftime("%d.%m.%Y %H:%M")
    except Exception:
        return "—"


def _get_system_status() -> dict:
    """Собирает диагностическую сводку: размеры БД, последний бэкап и доступность сервисов модулей."""
    import concurrent.futures
    import socket

    # 1. Базы данных
    databases = []
    for label, db_path in (("Основная БД (common_database.db)", COMMON_DB_FILE), ("БД пользователей и логов (web_users.db)", DB_FILE)):
        if db_path.exists():
            st = db_path.stat()
            databases.append({
                "label": label,
                "name": db_path.name,
                "exists": True,
                "size_bytes": st.st_size,
                "size_str": _fmt_bytes(st.st_size),
                "updated_at": _fmt_mtime_msk(db_path),
            })
        else:
            databases.append({
                "label": label,
                "name": db_path.name,
                "exists": False,
                "size_bytes": 0,
                "size_str": "—",
                "updated_at": "Не найден",
            })

    # 2. Резервные копии в папке backups/
    backups_dir = ROOT.parent / "backups"
    backup_info = {
        "dir": str(backups_dir),
        "count": 0,
        "latest_name": "",
        "latest_size": "",
        "latest_date": "",
        "exists": False,
    }
    if backups_dir.exists() and backups_dir.is_dir():
        zips = sorted(
            [p for p in backups_dir.iterdir() if p.is_file() and p.suffix.lower() in (".zip", ".db", ".gz")],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        backup_info["count"] = len(zips)
        if zips:
            latest = zips[0]
            backup_info["exists"] = True
            backup_info["latest_name"] = latest.name
            backup_info["latest_size"] = _fmt_bytes(latest.stat().st_size)
            backup_info["latest_date"] = _fmt_mtime_msk(latest)

    # 3. Доступность модулей комплекса по портам из deploy/modules.json
    modules_cfg_path = ROOT.parent / "deploy" / "modules.json"
    mod_defs = []
    if modules_cfg_path.exists():
        try:
            raw_cfg = json.loads(modules_cfg_path.read_text(encoding="utf-8"))
            for key, item in raw_cfg.items():
                mod_defs.append({
                    "key": key,
                    "title": str(item.get("title") or key).replace("RTPS ", "").replace(" web app", ""),
                    "service": str(item.get("service") or ""),
                    "port": int(item.get("port") or 0),
                    "path": str((item.get("route") or {}).get("path") or "/"),
                })
        except Exception:
            pass

    def _probe(mod: dict) -> dict:
        port = mod["port"]
        if not port:
            return {**mod, "online": False, "latency_ms": None}
        t0 = time.perf_counter()
        ok = False
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.35):
                ok = True
        except OSError:
            ok = False
        ms = int(round((time.perf_counter() - t0) * 1000))
        return {**mod, "online": ok, "latency_ms": ms if ok else None}

    services = []
    if mod_defs:
        mod_defs.sort(key=lambda m: (m["port"] or 99999, m["title"]))
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(10, len(mod_defs))) as pool:
            services = list(pool.map(_probe, mod_defs))

    return {
        "checked_at": msk_now().strftime("%d.%m.%Y %H:%M:%S"),
        "databases": databases,
        "backup": backup_info,
        "services": services,
        "online_services": sum(1 for s in services if s.get("online")),
        "total_services": len(services),
    }


@app.get("/api/system-status")
async def api_system_status(request: Request):
    """Возвращает статус БД, бэкапов и доступности всех веб-модулей (только для администратора)."""
    session = get_current_session(request)
    if not session or (session["role"] != "admin" and "admin" not in session["modules"]):
        return Response(content='{"error":"Forbidden"}', status_code=403, media_type="application/json")
    data = _get_system_status()
    return Response(
        content=json.dumps(data, ensure_ascii=False),
        media_type="application/json",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/online-status")
async def api_online_status(request: Request):
    """Возвращает текущий список онлайн-пользователей, журнал входов и аудит сохранений (только для администратора)."""
    session = get_current_session(request)
    if not session or (session["role"] != "admin" and "admin" not in session["modules"]):
        return Response(content='{"error":"Forbidden"}', status_code=403, media_type="application/json")
    return Response(
        content=json.dumps(
            {
                "online": _get_online_users(),
                "logs": _get_recent_logs(150),
                "saves": _get_recent_save_logs(150),
                "server_time": msk_now().strftime("%H:%M:%S"),
            },
            ensure_ascii=False,
        ),
        media_type="application/json",
        headers={"Cache-Control": "no-store"},
    )


def _session_max_age(role: str, modules: str) -> int:
    tokens = {part.strip() for part in str(modules or "").split(",") if part.strip()}
    if role == "admin" or "admin" in tokens:
        return SESSION_TTL_SECONDS
    now = msk_now()
    tomorrow = now.date() + dt.timedelta(days=1)
    midnight = dt.datetime.combine(tomorrow, dt.time.min)
    return max(60, int((midnight - now).total_seconds()))

def _verify_cookie(value: str) -> tuple[str, str, str, str] | None:
    if not value: return None
    import urllib.parse
    parts = value.split("|")
    if len(parts) != 5:
        # Check legacy web_main formats (3 or 4 parts)
        # This part handles backward compatibility if needed, omitting for brevity or simplifying
        pass
    if len(parts) == 5:
        sec = load_web_secret()
        raw = "|".join(parts[:4])
        sig = parts[4]
        exp_sig = hmac.new(sec.encode(), raw.encode(), hashlib.sha256).hexdigest()
        if secrets.compare_digest(sig, exp_sig):
            return urllib.parse.unquote(parts[0]), urllib.parse.unquote(parts[1]), urllib.parse.unquote(parts[2]), urllib.parse.unquote(parts[3])
    # Also support legacy secrets
    legacy_sec = load_legacy_web_secret()
    if legacy_sec and len(parts) == 4:
        raw = "|".join(parts[:3])
        sig = parts[3]
        exp_sig = hmac.new(legacy_sec.encode(), raw.encode(), hashlib.sha256).hexdigest()
        if secrets.compare_digest(sig, exp_sig):
             return urllib.parse.unquote(parts[0]), urllib.parse.unquote(parts[1]), urllib.parse.unquote(parts[2]), ""
    return None

def get_current_session(request: Request):
    cookie = request.cookies.get(SESSION_COOKIE)
    if cookie:
        session = _verify_cookie(cookie)
        if session:
            user_id = session[0]
            role = session[1]
            modules = session[2]
            if user_id == "legacy":
                return None
            if user_id != "legacy":
                resolved = resolve_user_access(DB_FILE, user_id, role, modules)
                if not resolved:
                    return None # User deleted, invalidate session
                role, modules = resolved
            return {"user_id": user_id, "role": role, "modules": modules, "full_name": session[3]}
    return None

# Helpers for users template
def parse_mods(modules_str):
    mods = {}
    for part in modules_str.split(","):
        part = part.strip()
        if not part: continue
        if ":" in part:
            k, v = part.split(":", 1)
            mods[k] = v
        else:
            mods[part] = "legacy"
    return mods

def get_mod_role(mods, mod_name, user_role):
    # Определение роли пользователя для отдельного модуля
    r = mods.get(mod_name, None)
    if r is not None:
        if r == "legacy":
            return "edit" if user_role in ("edit", "editor", "admin") else "view"
        return r
    # Если в mods нет явного правила для модуля, доступ наследуется от глобальной роли
    if user_role in ("edit", "editor"):
        return "edit"
    if user_role in ("view", "viewer"):
        return "view"
    return "none"

def get_client_ip(request: Request):
    x_real = request.headers.get("X-Real-IP")
    if x_real: return x_real.split(",")[0].strip()
    x_fwd = request.headers.get("X-Forwarded-For")
    if x_fwd: return x_fwd.split(",")[0].strip()
    return request.client.host if request.client else "127.0.0.1"


@app.get("/debug_logs")
def debug_logs():
    import subprocess
    try:
        res = subprocess.run(["cat", "/etc/nginx/sites-enabled/default"], capture_output=True, text=True)
        return Response(content=res.stdout + "\nSTDERR:\n" + res.stderr, media_type="text/plain")
    except Exception as e:
        return Response(content=str(e), media_type="text/plain")


@app.get("/", response_class=HTMLResponse)
async def home_page(request: Request):
    session = get_current_session(request)
    if not session:
        return RedirectResponse("/login", status_code=303)
    
    role_label = {
        "admin": "Администратор", "editor": "Редактор", "viewer": "Зритель", "pending": "Ожидает"
    }.get(session["role"], session["role"])
    
    auth_badge = f"{session['full_name']} ({role_label})"
    
    # Фиксируем активность текущего пользователя на главной странице
    _record_user_activity(session["full_name"], "Главная")

    is_admin = session["role"] == "admin" or "admin" in session["modules"]
    pending_users_count = 0
    online_count = 0
    if is_admin:
        with sqlite3.connect(DB_FILE) as conn:
            cur = conn.cursor()
            cur.execute("SELECT COUNT(*) FROM users WHERE role='pending'")
            pending_users_count = int(cur.fetchone()[0] or 0)
        online_count = len(_get_online_users())
        
    # Формируем кнопки контроля приближающихся сроков и просрочек
    overdue_summary = get_overdue_summary(COMMON_DB_FILE, ALSN_DB_FILE, EQUIPMENT_DB_FILE)

    if overdue_summary["has_upcoming"]:
        upcoming_button = (
            f'<button id="upcomingBtn" class="badge badge-warning-btn" type="button" '
            f'onclick="openOverdueModal(\'upcoming\')" title="Срок поверки/замера наступает в текущем или следующем месяце">'
            f'Внимание <span class="badge-warning-counter">{overdue_summary["total_upcoming"]}</span>'
            f'</button>'
        )
    else:
        upcoming_button = (
            f'<button id="upcomingBtn" class="badge badge-warning-ok-btn" type="button" '
            f'onclick="openOverdueModal(\'upcoming\')" title="Сроков до конца следующего месяца нет">'
            f'Внимание: 0'
            f'</button>'
        )

    if overdue_summary["has_overdue"]:
        overdue_button = (
            f'<button id="overdueBtn" class="badge badge-alert-btn" type="button" '
            f'onclick="openOverdueModal(\'overdue\')" title="Есть просрочки! Нажмите для просмотра">'
            f'Просрочки <span class="badge-counter">{overdue_summary["total_overdue"]}</span>'
            f'</button>'
        )
    else:
        overdue_button = (
            f'<button id="overdueBtn" class="badge badge-ok-btn" type="button" '
            f'onclick="openOverdueModal(\'overdue\')" title="Все показатели в норме, просрочек нет">'
            f'Просрочки: 0'
            f'</button>'
        )

    def has_access_to(mod_name):
        mods = session.get("modules", "")
        role = session.get("role", "")
        return module_has_access(role, mods, mod_name)

    def link_for(mod_name, url):
        if has_access_to(mod_name):
            # Все модули открываются через единый Nginx прокси на главном домене портала
            return f'<a href="{MAIN_SITE_URL}{url}">Открыть модуль</a>'
        return '<a class="disabled" href="#">Нет доступа</a>'
        
    context = {
        "request": request,
        "STARTED_AT": msk_now().strftime("%d.%m.%Y %H:%M"),
        "AUTH_BADGE": auth_badge,
        "IS_ADMIN": is_admin,
        "PENDING_USERS_COUNT": pending_users_count,
        "ONLINE_COUNT": online_count,
        "UPCOMING_BUTTON": upcoming_button,
        "OVERDUE_BUTTON": overdue_button,
        "OVERDUE_SUMMARY": overdue_summary,
        "OVERDUE_SUMMARY_JSON": json.dumps(overdue_summary, ensure_ascii=False),
        "HIDE_GRAFIK_PPR": "hide_grafik_ppr:yes" in session.get("modules", ""),
        "HIDE_ZAMER_KP": "hide_zamer_kp:yes" in session.get("modules", ""),
        "HIDE_SPRAVOCHNIK": "hide_spravochnik:yes" in session.get("modules", ""),
        "HIDE_TABEL": "hide_tabel:yes" in session.get("modules", ""),
        "HIDE_EDU": "hide_edu:yes" in session.get("modules", ""),
        "HIDE_ALSN": "hide_alsn:yes" in session.get("modules", ""),
        "HIDE_OTPUSK": "hide_otpusk:yes" in session.get("modules", ""),
        "HIDE_EQUIPMENT": "hide_equipment:yes" in session.get("modules", ""),
        "GRAFIK_PPR_LINK": link_for("grafik_ppr", "/grafik-ppr"),
        "ZAMER_KP_LINK": link_for("zamer_kp", "/zamer-kp"),
        "ALSN_LINK": link_for("alsn", "/alsn"),
        "SPRAVOCHNIK_LINK": link_for("spravochnik", "/spravochnik"),
        "TABEL_LINK": link_for("tabel", "/tabel"),
        "EDU_LINK": link_for("edu", "/edu"),
        "OTPUSK_LINK": link_for("otpusk", "/otpusk"),
        "EQUIPMENT_LINK": link_for("equipment", "/equipment")
    }
    try:
        return templates.TemplateResponse(request=request, name="home.html", context=context)
    except TypeError:
        return templates.TemplateResponse("home.html", context)

@app.get("/api/overdue")
async def api_overdue_endpoint(request: Request):
    """API получения актуальной сводки по всем видам просрочек."""
    session = get_current_session(request)
    if not session:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Не авторизован")
    return get_overdue_summary(COMMON_DB_FILE, ALSN_DB_FILE, EQUIPMENT_DB_FILE)

@app.get("/login", response_class=HTMLResponse)
async def login_page(request: Request):
    session = get_current_session(request)
    if session:
        return RedirectResponse("/", status_code=303)
    next_url = request.query_params.get("next", "/").strip()
    if not next_url.startswith("/"):
        next_url = "/"
    return templates.TemplateResponse(request=request, name="login.html", context={"request": request, "USER": "", "NEXT_URL": next_url})

@app.post("/login", response_class=HTMLResponse)
async def login_post(request: Request, response: Response, password: str = Form(...)):
    client_ip = get_client_ip(request)
    now = time.time()
    attempts = [t for t in FAILED_ATTEMPTS.get(client_ip, []) if now - t < 86400]
    FAILED_ATTEMPTS[client_ip] = attempts
    
    if len(attempts) >= 15:
        return templates.TemplateResponse(request=request, name="login.html", context={"request": request, "USER": "", "NEXT_URL": next_url, "error_message": "Слишком много неудачных попыток. Доступ заблокирован.<br>Пожалуйста, воспользуйтесь формой 'Запросить доступ / Восстановить пароль' для сброса блокировки."}, status_code=429)
    if len(attempts) >= 10:
        time.sleep(3)
    elif len(attempts) >= 5:
        time.sleep(1)
        
    password = password.strip()
    with sqlite3.connect(DB_FILE) as conn:
        cur = conn.cursor()
        cur.execute("SELECT id, full_name, role, allowed_modules FROM users WHERE password=?", (password,))
        user = cur.fetchone()
        
    next_url = request.query_params.get("next", "/").strip()
    if not next_url.startswith("/"):
        next_url = "/"

    if user:
        if user[2] == "pending":
            return templates.TemplateResponse(request=request, name="login.html", context={"request": request, "USER": "", "NEXT_URL": next_url, "error_message": "Ваша учетная запись еще не подтверждена администратором."}, status_code=403)
        
        if client_ip in FAILED_ATTEMPTS: del FAILED_ATTEMPTS[client_ip]
        
        _record_user_activity(user[1], _resolve_module_name(next_url), force_event_type="Авторизация")
            
        cookie_val = _cookie_value(str(user[0]), user[2], user[3] or "", user[1])
        redirect = RedirectResponse(next_url or "/", status_code=303)
        redirect.set_cookie(SESSION_COOKIE, cookie_val, max_age=_session_max_age(user[2], user[3] or ""), path="/", httponly=True, samesite="lax")
        return redirect

    attempts.append(now)
    FAILED_ATTEMPTS[client_ip] = attempts
    return templates.TemplateResponse(request=request, name="login.html", context={"request": request, "USER": "", "NEXT_URL": next_url, "error_message": "Неверный пароль"}, status_code=401)

@app.post("/request_access", response_class=HTMLResponse)
async def request_access(request: Request, full_name: str = Form(...), password: str = Form(...)):
    full_name = full_name.strip()
    password = password.strip()
    if len(password) < 8 or not re.search(r'[A-Za-zА-Яа-яЁё]', password) or not re.search(r'[A-ZА-ЯЁ]', password):
        return HTMLResponse("""<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Ошибка</title>
            <style>body{margin:0;font-family:Segoe UI, Arial, sans-serif;background:#f4f7fb;color:#102033;text-align:center;padding:50px;} .card{background:#fff;padding:40px;border-radius:18px;max-width:400px;margin:10vh auto;box-shadow:0 12px 32px rgba(16,32,51,.08);}</style>
            </head><body><div class="card"><h2 style="margin-top:0;color:#b00020;">Ошибка</h2><p style="color:#64748b;margin-bottom:24px;">Пароль должен быть не короче 8 символов, содержать буквы и хотя бы одну заглавную букву.</p><a href="/login" style="background:#276ef1;color:#fff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:8px;display:inline-block;">Назад</a></div></body></html>""", status_code=400)
    try:
        with sqlite3.connect(DB_FILE) as conn:
            cur = conn.cursor()
            cur.execute("SELECT id FROM users WHERE full_name=?", (full_name,))
            existing = cur.fetchone()
            if existing:
                conn.execute("UPDATE users SET password=?, role='pending', allowed_modules='' WHERE id=?", (password, existing[0]))
            else:
                conn.execute("INSERT INTO users (full_name, password, role, allowed_modules) VALUES (?, ?, 'pending', '')", (full_name, password))
        client_ip = get_client_ip(request)
        if client_ip in FAILED_ATTEMPTS: del FAILED_ATTEMPTS[client_ip]
    except Exception as e:
        print("Error requesting access:", e)
    
    return HTMLResponse("""<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Запрос отправлен</title>
        <style>body{margin:0;font-family:Segoe UI, Arial, sans-serif;background:#f4f7fb;color:#102033;text-align:center;padding:50px;} .card{background:#fff;padding:40px;border-radius:18px;max-width:400px;margin:10vh auto;box-shadow:0 12px 32px rgba(16,32,51,.08);}</style>
        </head><body><div class="card"><h2 style="margin-top:0;color:#0f172a;">Запрос отправлен</h2><p style="color:#64748b;margin-bottom:24px;">Ожидайте подтверждения администратором.</p><a href="/login" style="background:#276ef1;color:#fff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:8px;display:inline-block;">На главную</a></div></body></html>""")

@app.get("/logout")
async def logout():
    redirect = RedirectResponse("/login", status_code=303)
    redirect.delete_cookie(SESSION_COOKIE)
    return redirect

@app.get("/users", response_class=HTMLResponse)
async def users_page(request: Request):
    session = get_current_session(request)
    if not session or (session["role"] != "admin" and "admin" not in session["modules"]):
        return RedirectResponse("/", status_code=303)
        
    users = []
    error_message = ""
    try:
        with sqlite3.connect(DB_FILE) as conn:
            cur = conn.cursor()
            cur.execute("SELECT id, full_name, password, role, allowed_modules FROM users ORDER BY id")
            for u in cur.fetchall():
                mods = parse_mods(u[4] or "")
                is_admin = u[3] == "admin"
                users.append({
                    "id": u[0], "full_name": u[1], "password": u[2], "role": u[3],
                    "g_r": "edit" if is_admin else get_mod_role(mods, "grafik_ppr", u[3]),
                    "z_r": "edit" if is_admin else get_mod_role(mods, "zamer_kp", u[3]),
                    "s_r": "edit" if is_admin else get_mod_role(mods, "spravochnik", u[3]),
                    "t_r": "edit" if is_admin else get_mod_role(mods, "tabel", u[3]),
                    "e_r": "edit" if is_admin else get_mod_role(mods, "edu", u[3]),
                    "a_r": "edit" if is_admin else get_mod_role(mods, "alsn", u[3]),
                    "o_r": "edit" if is_admin else get_mod_role(mods, "otpusk", u[3]),
                    "eq_r": "edit" if is_admin else get_mod_role(mods, "equipment", u[3]),
                    "h_g": "checked" if "hide_grafik_ppr:yes" in (u[4] or "") else "",
                    "h_z": "checked" if "hide_zamer_kp:yes" in (u[4] or "") else "",
                    "h_s": "checked" if "hide_spravochnik:yes" in (u[4] or "") else "",
                    "h_t": "checked" if "hide_tabel:yes" in (u[4] or "") else "",
                    "h_e": "checked" if "hide_edu:yes" in (u[4] or "") else "",
                    "h_a": "checked" if "hide_alsn:yes" in (u[4] or "") else "",
                    "h_o": "checked" if "hide_otpusk:yes" in (u[4] or "") else "",
                    "h_eq": "checked" if "hide_equipment:yes" in (u[4] or "") else ""
                })
    except Exception as e:
        error_message = f"Ошибка БД: {e}"
        
    return templates.TemplateResponse(request=request, name="users.html", context={"request": request, "users": users, "error_message": error_message})

@app.post("/users/add")
async def add_user(request: Request, full_name: str = Form(""), password: str = Form(""), role: str = Form("viewer"), module_grafik_ppr: str = Form("none"), module_zamer_kp: str = Form("none"), module_spravochnik: str = Form("none"), module_tabel: str = Form("none"), module_edu: str = Form("none"), module_alsn: str = Form("none"), module_otpusk: str = Form("none"), module_equipment: str = Form("none")):
    session = get_current_session(request)
    if not session or (session["role"] != "admin" and "admin" not in session["modules"]):
        return RedirectResponse("/", status_code=303)
        
    form = await request.form()
    
    # Явно сохраняем выбранные права для всех модулей, включая значение none (нет доступа)
    modules = [
        f"grafik_ppr:{module_grafik_ppr}",
        f"zamer_kp:{module_zamer_kp}",
        f"spravochnik:{module_spravochnik}",
        f"tabel:{module_tabel}",
        f"edu:{module_edu}",
        f"alsn:{module_alsn}",
        f"otpusk:{module_otpusk}",
        f"equipment:{module_equipment}",
    ]
    
    if form.get("hide_grafik_ppr") == "yes": modules.append("hide_grafik_ppr:yes")
    if form.get("hide_zamer_kp") == "yes": modules.append("hide_zamer_kp:yes")
    if form.get("hide_spravochnik") == "yes": modules.append("hide_spravochnik:yes")
    if form.get("hide_tabel") == "yes": modules.append("hide_tabel:yes")
    if form.get("hide_edu") == "yes": modules.append("hide_edu:yes")
    if form.get("hide_alsn") == "yes": modules.append("hide_alsn:yes")
    if form.get("hide_otpusk") == "yes": modules.append("hide_otpusk:yes")
    if form.get("hide_equipment") == "yes": modules.append("hide_equipment:yes")

    if role == "admin":
        modules = [
            "grafik_ppr:edit",
            "zamer_kp:edit",
            "spravochnik:edit",
            "tabel:edit",
            "edu:edit",
            "alsn:edit",
            "otpusk:edit",
            "equipment:edit",
            "admin",
        ]
        for m in form:
            if m.startswith("hide_") and form.get(m) == "yes":
                modules.append(f"{m}:yes")
    
    try:
        with sqlite3.connect(DB_FILE) as conn:
            conn.execute("INSERT INTO users (full_name, password, role, allowed_modules) VALUES (?, ?, ?, ?)", (full_name, password, role, ",".join(modules)))
    except Exception as e:
        print("Error adding user:", e)
    return RedirectResponse("/users", status_code=303)

@app.post("/users/update")
async def update_user(request: Request, id: int = Form(...), full_name: str = Form(""), password: str = Form(""), role: str = Form("viewer"), module_grafik_ppr: str = Form("none"), module_zamer_kp: str = Form("none"), module_spravochnik: str = Form("none"), module_tabel: str = Form("none"), module_edu: str = Form("none"), module_alsn: str = Form("none"), module_otpusk: str = Form("none"), module_equipment: str = Form("none")):
    session = get_current_session(request)
    if not session or (session["role"] != "admin" and "admin" not in session["modules"]):
        return RedirectResponse("/", status_code=303)

    form = await request.form()
    posted_fields = set(form.keys())
    try:
        with sqlite3.connect(DB_FILE) as conn:
            cur = conn.cursor()
            cur.execute("SELECT role, allowed_modules FROM users WHERE id=?", (id,))
            old_user = cur.fetchone()
        old_role = old_user[0] if old_user else role
        old_mods = parse_mods(old_user[1] if old_user else "")
        old_mods_raw = old_user[1] if old_user else ""
    except Exception:
        old_role = role
        old_mods = {}
        old_mods_raw = ""

    def posted_or_existing(field_name: str, module_name: str, value: str) -> str:
        if field_name in posted_fields:
            return value
        return get_mod_role(old_mods, module_name, old_role)

    module_grafik_ppr = posted_or_existing("module_grafik_ppr", "grafik_ppr", module_grafik_ppr)
    module_zamer_kp = posted_or_existing("module_zamer_kp", "zamer_kp", module_zamer_kp)
    module_spravochnik = posted_or_existing("module_spravochnik", "spravochnik", module_spravochnik)
    module_tabel = posted_or_existing("module_tabel", "tabel", module_tabel)
    module_edu = posted_or_existing("module_edu", "edu", module_edu)
    module_alsn = posted_or_existing("module_alsn", "alsn", module_alsn)
    module_otpusk = posted_or_existing("module_otpusk", "otpusk", module_otpusk)
    module_equipment = posted_or_existing("module_equipment", "equipment", module_equipment)
    
    def posted_or_existing_hide(field_name: str) -> bool:
        if "is_full_update" in posted_fields:
            return form.get(field_name) == "yes"
        if field_name in posted_fields:
            return form.get(field_name) == "yes"
        return f"{field_name}:yes" in old_mods_raw

    hide_grafik_ppr = posted_or_existing_hide("hide_grafik_ppr")
    hide_zamer_kp = posted_or_existing_hide("hide_zamer_kp")
    hide_spravochnik = posted_or_existing_hide("hide_spravochnik")
    hide_tabel = posted_or_existing_hide("hide_tabel")
    hide_edu = posted_or_existing_hide("hide_edu")
    hide_alsn = posted_or_existing_hide("hide_alsn")
    hide_otpusk = posted_or_existing_hide("hide_otpusk")
    hide_equipment = posted_or_existing_hide("hide_equipment")

    # Явно сохраняем выбранные права для всех модулей, включая значение none (нет доступа)
    modules = [
        f"grafik_ppr:{module_grafik_ppr}",
        f"zamer_kp:{module_zamer_kp}",
        f"spravochnik:{module_spravochnik}",
        f"tabel:{module_tabel}",
        f"edu:{module_edu}",
        f"alsn:{module_alsn}",
        f"otpusk:{module_otpusk}",
        f"equipment:{module_equipment}",
    ]
    
    if hide_grafik_ppr: modules.append("hide_grafik_ppr:yes")
    if hide_zamer_kp: modules.append("hide_zamer_kp:yes")
    if hide_spravochnik: modules.append("hide_spravochnik:yes")
    if hide_tabel: modules.append("hide_tabel:yes")
    if hide_edu: modules.append("hide_edu:yes")
    if hide_alsn: modules.append("hide_alsn:yes")
    if hide_otpusk: modules.append("hide_otpusk:yes")
    if hide_equipment: modules.append("hide_equipment:yes")
    
    if role == "admin":
        modules = [
            "grafik_ppr:edit",
            "zamer_kp:edit",
            "spravochnik:edit",
            "tabel:edit",
            "edu:edit",
            "alsn:edit",
            "otpusk:edit",
            "equipment:edit",
            "admin",
        ]
        for m in form:
            if m.startswith("hide_") and form.get(m) == "yes":
                modules.append(f"{m}:yes")
    
    try:
        with sqlite3.connect(DB_FILE) as conn:
            conn.execute("UPDATE users SET full_name=?, password=?, role=?, allowed_modules=? WHERE id=?", (full_name, password, role, ",".join(modules), id))
    except Exception as e:
        print("Error updating user:", e)
    
    redirect = RedirectResponse("/users", status_code=303)
    if str(id) == session.get("user_id"):
        cookie_val = _cookie_value(str(id), role, ",".join(modules), full_name)
        redirect.set_cookie(SESSION_COOKIE, cookie_val, max_age=_session_max_age(role, ",".join(modules)), path="/", httponly=True, samesite="lax")
    return redirect

@app.post("/users/delete")
async def delete_user(request: Request, id: int = Form(...)):
    session = get_current_session(request)
    if not session or (session["role"] != "admin" and "admin" not in session["modules"]):
        return RedirectResponse("/", status_code=303)
    try:
        with sqlite3.connect(DB_FILE) as conn:
            conn.execute("DELETE FROM users WHERE id=?", (id,))
    except Exception as e:
        print("Error deleting user:", e)
    return RedirectResponse("/users", status_code=303)

@app.get("/logs", response_class=HTMLResponse)
async def logs_page(request: Request):
    session = get_current_session(request)
    if not session or (session["role"] != "admin" and "admin" not in session["modules"]):
        return RedirectResponse("/", status_code=303)

    _record_user_activity(session["full_name"], "Журнал")
    logs = []
    saves = []
    online_users = []
    error_message = ""
    try:
        online_users = _get_online_users()
        logs = _get_recent_logs(150)
        saves = _get_recent_save_logs(150)
    except Exception as e:
        error_message = f"Ошибка БД: {e}"

    return templates.TemplateResponse(
        request=request,
        name="logs.html",
        context={
            "request": request,
            "logs": logs,
            "saves": saves,
            "online_users": online_users,
            "server_time": msk_now().strftime("%H:%M:%S"),
            "error_message": error_message,
        },
    )

@app.get("/grafik-ppr")
async def redir_grafik():
    return RedirectResponse(f"{MAIN_SITE_URL}/grafik-ppr", status_code=303)

@app.get("/zamer-kp")
async def redir_zamer():
    return RedirectResponse(f"{MAIN_SITE_URL}/zamer-kp", status_code=303)

@app.get("/alsn")
@app.get("/alsn/")
async def redir_alsn():
    return RedirectResponse(f"{MAIN_SITE_URL}/alsn", status_code=303)

@app.get("/equipment")
@app.get("/equipment/")
async def redir_equipment():
    return RedirectResponse(f"{MAIN_SITE_URL}/equipment", status_code=303)

import urllib.request
import urllib.error

@app.api_route("/otpusk", methods=["GET", "POST", "PUT", "DELETE"])
@app.api_route("/otpusk/{path:path}", methods=["GET", "POST", "PUT", "DELETE"])
async def proxy_otpusk(request: Request, path: str = ""):
    sub_path = f"/{path}" if path else ""
    target_url = f"http://127.0.0.1:8005/otpusk{sub_path}"
    if request.query_params:
        target_url += f"?{request.query_params}"
    body = await request.body()
    headers = {k: v for k, v in request.headers.items() if k.lower() not in ("host", "content-length")}
    try:
        req = urllib.request.Request(target_url, data=body if body else None, headers=headers, method=request.method)
        with urllib.request.urlopen(req, timeout=10) as resp:
            content = resp.read()
            media_type = resp.headers.get("Content-Type", "text/html")
            return Response(content=content, media_type=media_type, status_code=resp.status)
    except urllib.error.HTTPError as e:
        return Response(content=e.read(), media_type=e.headers.get("Content-Type", "text/plain"), status_code=e.code)
    except Exception as e:
        return HTMLResponse(
            content=f"""<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Модуль не запущен</title>
            <style>body{{margin:0;font-family:Segoe UI, Arial, sans-serif;background:#f4f7fb;color:#102033;text-align:center;padding:50px;}} .card{{background:#fff;padding:40px;border-radius:18px;max-width:480px;margin:10vh auto;box-shadow:0 12px 32px rgba(16,32,51,.08);}}</style>
            </head><body><div class="card"><h2 style="margin-top:0;color:#b00020;">Сервис отпусков временно недоступен</h2><p style="color:#64748b;margin-bottom:24px;">Модуль отпусков (порт 8005) еще не запущен на сервере.<br><br><small>Ошибка подключения к 127.0.0.1:8005: {e}</small></p><a href="/" style="background:#276ef1;color:#fff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:8px;display:inline-block;">На главную</a></div></body></html>""",
            status_code=502
        )

if __name__ == "__main__":
    host = os.environ.get("WEB_HOST", "127.0.0.1")
    port = int(os.environ.get("WEB_PORT", "8001"))
    uvicorn.run("app:app", host=host, port=port, reload=False)
