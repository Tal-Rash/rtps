from __future__ import annotations

import datetime as dt
import sqlite3
from pathlib import Path
from urllib.parse import unquote

_RTPS_ROOT = Path(__file__).resolve().parent.parent
_USERS_DB_DEFAULT = _RTPS_ROOT / "base" / "web_users.db"
_MSK_TZ = dt.timezone(dt.timedelta(hours=3))


def read_text(path: Path, default: str = "") -> str:
    try:
        if path.exists():
            value = path.read_text(encoding="utf-8").strip()
            return value if value else default
    except Exception:
        pass
    return default


def connect_sqlite(path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    return conn


def resolve_user_access(
    users_db: Path,
    user_id: str,
    default_role: str,
    default_modules: str,
) -> tuple[str, str] | None:
    if user_id == "legacy":
        return None
    try:
        # Гарантируем закрытие подключения после запроса
        conn = connect_sqlite(users_db)
        try:
            row = conn.execute(
                "SELECT role, allowed_modules FROM users WHERE id=?",
                (user_id,),
            ).fetchone()
            if not row:
                return None
            return str(row["role"] or ""), str(row["allowed_modules"] or "")
        finally:
            conn.close()
    except Exception:
        return None


def _module_tokens(modules: str) -> list[str]:
    return [part.strip() for part in str(modules or "").split(",") if part.strip()]


def module_role(role: str, modules: str, module_name: str) -> str | None:
    tokens = _module_tokens(modules)
    # Администратор всегда имеет полный доступ ко всем модулям
    if role == "admin" or "admin" in tokens:
        return "admin"

    # Проверяем явные правила для конкретного модуля в списке разрешений
    for token in tokens:
        base, sep, access = token.partition(":")
        if base != module_name:
            continue
        if access in ("none", "no"):
            return None
        if access:
            return access
        if role in ("edit", "editor"):
            return "edit"
        return "view"

    # Если для модуля нет явного правила в tokens, права наследуются от глобальной роли
    if role in ("edit", "editor"):
        return "edit"
    if role in ("view", "viewer"):
        return "view"

    return None


def module_has_access(role: str, modules: str, module_name: str) -> bool:
    return module_role(role, modules, module_name) is not None


def module_can_edit(role: str, modules: str, module_name: str) -> bool:
    access = module_role(role, modules, module_name)
    return access in ("admin", "edit", "editor")


def decode_cookie_parts(*parts: str) -> tuple[str, str, str, str]:
    return tuple(unquote(part) for part in parts)  # type: ignore[return-value]


def session_user_name(session) -> str:
    """Извлекает ФИО пользователя из объекта сессии (словаря или кортежа)."""
    if isinstance(session, dict):
        return str(session.get("full_name") or session.get("user_name") or session.get("name") or "").strip()
    if isinstance(session, (tuple, list)) and len(session) >= 4:
        return str(session[3] or "").strip()
    return ""


def log_save_event(user_name: str, module_name: str, details: str = "", users_db: Path | None = None) -> None:
    """Записывает событие сохранения данных в таблицу save_audit_logs (web_users.db, время МСК)."""
    clean_user = str(user_name or "").strip() or "Неизвестно"
    clean_mod = str(module_name or "").strip() or "Система"
    clean_det = str(details or "").strip()
    db_path = users_db or _USERS_DB_DEFAULT
    if not db_path.parent.exists():
        return
    try:
        saved_at = dt.datetime.now(_MSK_TZ).replace(tzinfo=None).strftime("%Y-%m-%d %H:%M:%S")
        with sqlite3.connect(db_path, timeout=5) as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS save_audit_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_name TEXT NOT NULL,
                    module_name TEXT NOT NULL,
                    details TEXT NOT NULL DEFAULT '',
                    saved_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "INSERT INTO save_audit_logs (user_name, module_name, details, saved_at) VALUES (?, ?, ?, ?)",
                (clean_user, clean_mod, clean_det, saved_at),
            )
    except Exception:
        # Ошибка аудита не должна прерывать основное сохранение данных
        pass


def get_module_version(module_key: str, users_db: Path | None = None) -> dict:
    """Возвращает текущую версию данных модуля (для защиты от одновременной перезаписи)."""
    db_path = users_db or _USERS_DB_DEFAULT
    if not db_path.parent.exists():
        return {"version": 0, "updated_by": "", "updated_at": ""}
    try:
        with sqlite3.connect(db_path, timeout=5) as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS module_versions (
                    module_key TEXT PRIMARY KEY,
                    version INTEGER NOT NULL DEFAULT 0,
                    updated_by TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL DEFAULT ''
                )
                """
            )
            row = conn.execute(
                "SELECT version, updated_by, updated_at FROM module_versions WHERE module_key=?",
                (str(module_key),),
            ).fetchone()
            if row:
                return {"version": int(row[0] or 0), "updated_by": str(row[1] or ""), "updated_at": str(row[2] or "")}
    except Exception:
        pass
    return {"version": 0, "updated_by": "", "updated_at": ""}


def check_and_bump_module_version(
    module_key: str,
    expected_version: int | None,
    force: bool = False,
    user_name: str = "",
    users_db: Path | None = None,
) -> tuple[bool, dict]:
    """
    Проверяет, не изменил ли данные другой редактор, и при успехе увеличивает номер версии.
    Возвращает (ok, info). При конфликте ok=False, а info содержит кто и когда сохранил.
    """
    db_path = users_db or _USERS_DB_DEFAULT
    if not db_path.parent.exists():
        return True, {"version": (expected_version or 0) + 1, "updated_by": user_name, "updated_at": ""}
    try:
        now_str = dt.datetime.now(_MSK_TZ).replace(tzinfo=None).strftime("%Y-%m-%d %H:%M:%S")
        with sqlite3.connect(db_path, timeout=5) as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS module_versions (
                    module_key TEXT PRIMARY KEY,
                    version INTEGER NOT NULL DEFAULT 0,
                    updated_by TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL DEFAULT ''
                )
                """
            )
            row = conn.execute(
                "SELECT version, updated_by, updated_at FROM module_versions WHERE module_key=?",
                (str(module_key),),
            ).fetchone()
            cur_ver = int(row[0] or 0) if row else 0
            cur_by = str(row[1] or "") if row else ""
            cur_at = str(row[2] or "") if row else ""

            if expected_version is not None and not force and cur_ver > int(expected_version):
                return False, {"version": cur_ver, "updated_by": cur_by, "updated_at": cur_at}

            next_ver = cur_ver + 1
            clean_user = str(user_name or "").strip() or "Редактор"
            conn.execute(
                """
                INSERT INTO module_versions (module_key, version, updated_by, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(module_key) DO UPDATE SET
                    version = excluded.version,
                    updated_by = excluded.updated_by,
                    updated_at = excluded.updated_at
                """,
                (str(module_key), next_ver, clean_user, now_str),
            )
            return True, {"version": next_ver, "updated_by": clean_user, "updated_at": now_str}
    except Exception:
        return True, {"version": (expected_version or 0) + 1, "updated_by": user_name, "updated_at": ""}
