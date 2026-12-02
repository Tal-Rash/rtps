from __future__ import annotations

import argparse
import ctypes
import http.client
import json
import os
import signal
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


REPO_ROOT = Path(__file__).resolve().parents[1]
MODULES_JSON = REPO_ROOT / "deploy" / "modules.json"

# Заголовки hop-by-hop по RFC, которые нельзя пересылать через прокси напрямую
HOP_BY_HOP_HEADERS = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "proxy-connection",
}


def load_routes(modules_cfg: dict[str, dict]) -> tuple[int, list[dict]]:
    """Разбирает конфигурацию портов и маршрутов из deploy/modules.json."""
    main_port = int(modules_cfg["web_main"]["port"])
    prefix_routes: list[dict] = []

    for key, cfg in modules_cfg.items():
        if key == "web_main":
            continue
        route = cfg["route"]
        prefix_routes.append(
            {
                "key": key,
                "port": int(cfg["port"]),
                "kind": route.get("kind", "prefix"),
                "path": route["path"].rstrip("/"),
                "exact_proxy_path": route.get("exact_proxy_path", route["path"]),
            }
        )

    # Сортируем от более длинных префиксов к коротким, чтобы избежать ложных совпадений
    prefix_routes.sort(key=lambda item: len(item["path"]), reverse=True)
    return main_port, prefix_routes


def resolve_target(raw_target: str, main_port: int, prefix_routes: list[dict]) -> tuple[int, str]:
    """Определяет целевой порт сервиса и путь запроса аналогично правилам nginx."""
    parsed = urlsplit(raw_target)
    path = parsed.path or "/"
    query = f"?{parsed.query}" if parsed.query else ""

    for route in prefix_routes:
        prefix = route["path"]
        if path == prefix or path.startswith(prefix + "/"):
            if route["kind"] == "split":
                if path == prefix:
                    upstream_path = route["exact_proxy_path"]
                else:
                    suffix = path[len(prefix):]
                    upstream_path = suffix if suffix else "/"
                return route["port"], upstream_path + query
            return route["port"], path + query

    return main_port, path + query


def is_port_open(host: str, port: int, timeout: float = 0.25) -> bool:
    """Проверяет доступность TCP-порта локального сервиса."""
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


class LocalProxyHandler(BaseHTTPRequestHandler):
    """HTTP-обработчик локального обратного прокси для объединения всех модулей на одном порту."""

    protocol_version = "HTTP/1.1"
    main_port: int = 8001
    prefix_routes: list[dict] = []
    proxy_port: int = 8080

    def log_message(self, format: str, *args) -> None:
        # Не засоряем консоль каждым запросом статики; оставляем только ошибки (log_error)
        return

    def _proxy_request(self) -> None:
        target_port, upstream_target = resolve_target(
            self.path, self.main_port, self.prefix_routes
        )

        content_length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(content_length) if content_length > 0 else None

        req_headers: dict[str, str] = {}
        for k, v in self.headers.items():
            lk = k.lower()
            if lk in HOP_BY_HOP_HEADERS or lk == "host":
                continue
            req_headers[k] = v

        # Сохраняем локальный Host с портом прокси, чтобы редиректы формировались корректно
        req_headers["Host"] = self.headers.get("Host") or f"127.0.0.1:{self.proxy_port}"
        req_headers["X-Forwarded-Host"] = req_headers["Host"]
        req_headers["X-Forwarded-Proto"] = "http"
        req_headers["Connection"] = "close"

        conn: http.client.HTTPConnection | None = None
        try:
            conn = http.client.HTTPConnection("127.0.0.1", target_port, timeout=60)
            conn.request(self.command, upstream_target, body=body, headers=req_headers)
            resp = conn.getresponse()
            resp_body = resp.read()

            self.send_response(resp.status, resp.reason)
            # Передаём все заголовки ответа, включая множественные Set-Cookie
            for hdr_name, hdr_val in resp.getheaders():
                lh = hdr_name.lower()
                if lh in HOP_BY_HOP_HEADERS or lh == "content-length":
                    continue
                self.send_header(hdr_name, hdr_val)
            self.send_header("Content-Length", str(len(resp_body)))
            self.send_header("Connection", "close")
            self.end_headers()

            if self.command != "HEAD" and resp_body:
                self.wfile.write(resp_body)
        except Exception as exc:
            err_html = (
                "<!doctype html><html lang='ru'><head><meta charset='utf-8'>"
                "<title>Сервис запускается</title></head>"
                "<body style='font-family:Segoe UI,Arial,sans-serif;padding:40px;background:#f4f7fb;color:#102033;'>"
                "<div style='max-width:520px;margin:10vh auto;background:#fff;padding:28px;border-radius:16px;"
                "box-shadow:0 10px 28px rgba(16,32,51,.08);'>"
                "<h2 style='margin-top:0;color:#b00020;'>Локальный модуль пока недоступен</h2>"
                f"<p>Не удалось подключиться к <code>127.0.0.1:{target_port}</code> ({exc}).</p>"
                "<p>Если комплекс только что запущен, обновите страницу через 2–3 секунды.</p>"
                "<a href='/' style='display:inline-block;margin-top:8px;padding:10px 18px;border-radius:8px;"
                "background:#276ef1;color:#fff;text-decoration:none;font-weight:700;'>На главную</a>"
                "</div></body></html>"
            ).encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(err_html)))
            self.send_header("Connection", "close")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(err_html)
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass

    def do_GET(self) -> None:
        self._proxy_request()

    def do_POST(self) -> None:
        self._proxy_request()

    def do_PUT(self) -> None:
        self._proxy_request()

    def do_DELETE(self) -> None:
        self._proxy_request()

    def do_PATCH(self) -> None:
        self._proxy_request()

    def do_OPTIONS(self) -> None:
        self._proxy_request()

    def do_HEAD(self) -> None:
        self._proxy_request()


def _create_kill_on_close_job():
    """Создаёт Windows Job Object, чтобы дочерние процессы закрывались при закрытии консоли."""
    if os.name != "nt":
        return None
    try:
        kernel32 = ctypes.windll.kernel32
        job = kernel32.CreateJobObjectW(None, None)
        if not job:
            return None

        # JOBOBJECT_BASIC_LIMIT_INFORMATION + IO_COUNTERS + JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        class IO_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("ReadOperationCount", ctypes.c_uint64),
                ("WriteOperationCount", ctypes.c_uint64),
                ("OtherOperationCount", ctypes.c_uint64),
                ("ReadTransferCount", ctypes.c_uint64),
                ("WriteTransferCount", ctypes.c_uint64),
                ("OtherTransferCount", ctypes.c_uint64),
            ]

        class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("PerProcessUserTimeLimit", ctypes.c_int64),
                ("PerJobUserTimeLimit", ctypes.c_int64),
                ("LimitFlags", ctypes.c_uint32),
                ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t),
                ("ActiveProcessLimit", ctypes.c_uint32),
                ("Affinity", ctypes.c_size_t),
                ("PriorityClass", ctypes.c_uint32),
                ("SchedulingClass", ctypes.c_uint32),
            ]

        class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
                ("IoInfo", IO_COUNTERS),
                ("ProcessMemoryLimit", ctypes.c_size_t),
                ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t),
                ("PeakJobMemoryUsed", ctypes.c_size_t),
            ]

        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000
        JobObjectExtendedLimitInformation = 9
        info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        ok = kernel32.SetInformationJobObject(
            job, JobObjectExtendedLimitInformation, ctypes.byref(info), ctypes.sizeof(info)
        )
        if not ok:
            kernel32.CloseHandle(job)
            return None
        return job
    except Exception:
        return None


def _assign_proc_to_job(job, proc: subprocess.Popen) -> None:
    """Привязывает запущенный процесс к Windows Job Object."""
    if not job or os.name != "nt":
        return
    try:
        ctypes.windll.kernel32.AssignProcessToJobObject(job, int(proc._handle))
    except Exception:
        pass


def stop_processes(procs: list[tuple[str, subprocess.Popen]]) -> None:
    """Надёжно завершает все запущенные дочерние процессы комплекса."""
    for name, proc in procs:
        if proc.poll() is not None:
            continue
        try:
            if os.name == "nt":
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=5,
                )
            else:
                proc.terminate()
                proc.wait(timeout=3)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass


def main() -> None:
    parser = argparse.ArgumentParser(description="Локальный запуск всего комплекса RTPS на одном порту")
    parser.add_argument("--port", type=int, default=8080, help="Порт единого локального прокси (по умолчанию 8080)")
    parser.add_argument("--no-browser", action="store_true", help="Не открывать браузер автоматически")
    args = parser.parse_args()

    modules_cfg = json.loads(MODULES_JSON.read_text(encoding="utf-8"))
    main_port, prefix_routes = load_routes(modules_cfg)

    proxy_port = args.port
    if is_port_open("127.0.0.1", proxy_port):
        print(f"[ОШИБКА] Порт {proxy_port} уже занят. Закройте предыдущий запуск или укажите --port ДРУГОЙ_ПОРТ.")
        sys.exit(1)

    LocalProxyHandler.main_port = main_port
    LocalProxyHandler.prefix_routes = prefix_routes
    LocalProxyHandler.proxy_port = proxy_port

    base_url = f"http://127.0.0.1:{proxy_port}"
    log_dir = REPO_ROOT / "scratch" / "local_logs"
    log_dir.mkdir(parents=True, exist_ok=True)

    print("Запуск локальных сервисов RTPS...")
    started_procs: list[tuple[str, subprocess.Popen]] = []
    job_handle = _create_kill_on_close_job()

    try:
        for key, cfg in modules_cfg.items():
            mod_dir = REPO_ROOT / cfg["module_dir"]
            port = int(cfg["port"])
            if is_port_open("127.0.0.1", port):
                print(f"  [!] {cfg['module_dir']} (порт {port}) уже запущен — используем существующий процесс")
                continue

            env = os.environ.copy()
            env["WEB_HOST"] = "127.0.0.1"
            env["WEB_PORT"] = str(port)
            env["MAIN_SITE_URL"] = base_url
            env["MAIN_LOGIN_URL"] = f"{base_url}/login"
            env["ALSN_SITE_URL"] = base_url
            env["OTPUSK_SITE_URL"] = f"{base_url}/otpusk"
            env["RTPS_NO_BROWSER"] = "1"
            env["PYTHONIOENCODING"] = "utf-8"

            log_file = open(log_dir / f"{key}.log", "w", encoding="utf-8")
            proc = subprocess.Popen(
                [sys.executable, "app.py"],
                cwd=str(mod_dir),
                env=env,
                stdout=log_file,
                stderr=subprocess.STDOUT,
            )
            _assign_proc_to_job(job_handle, proc)
            started_procs.append((key, proc))
            print(f"  [+] {cfg['module_dir']:<16} -> 127.0.0.1:{port}")

            # Ждём готовности порта текущего модуля, чтобы избежать гонки SQLite (WAL) на общем файле БД при старте
            mod_deadline = time.time() + 8.0
            while time.time() < mod_deadline:
                if proc.poll() is not None:
                    print(f"  [!] {cfg['module_dir']} завершился с кодом {proc.returncode} (см. {log_dir / f'{key}.log'})")
                    break
                if is_port_open("127.0.0.1", port):
                    break
                time.sleep(0.15)

        server = ThreadingHTTPServer(("127.0.0.1", proxy_port), LocalProxyHandler)
        print()
        print(f"=======================================================")
        print(f"  RTPS запущен локально: {base_url}/")
        print(f"  Логи модулей: {log_dir}")
        print(f"  Для остановки закройте окно или нажмите Ctrl+C")
        print(f"=======================================================")

        if not args.no_browser:
            threading.Timer(0.5, lambda: webbrowser.open(f"{base_url}/")).start()

        server.serve_forever()
    except KeyboardInterrupt:
        print("\nОстановка локальных сервисов RTPS...")
    finally:
        stop_processes(started_procs)
        print("Все локальные сервисы остановлены.")


if __name__ == "__main__":
    # Позволяем корректно завершать дочерние процессы и при закрытии консоли
    if hasattr(signal, "SIGBREAK"):
        signal.signal(signal.SIGBREAK, lambda *_: sys.exit(0))
    main()
