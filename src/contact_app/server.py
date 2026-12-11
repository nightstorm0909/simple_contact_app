import argparse
import json
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware

from contact_app.files import py_file
from contact_app.files import router as files_router
from contact_app.security import host_allowed, is_local
from contact_app.session import InterpreterSession

STATIC_DIR = Path(__file__).parent / "static"

app = FastAPI(title="A simple contact app")
app.state.allow_remote = False
app.state.initial_file = None
app.state.debug = False
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
app.include_router(files_router)
app.add_middleware(GZipMiddleware, minimum_size=2048)


@app.middleware("http")
async def revalidate_assets(request, call_next):
    # Always revalidate the page and its JS/CSS so a restarted server never runs against stale code.
    t0 = time.perf_counter()
    response = await call_next(request)
    if not request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache"
    if app.state.debug:
        ms = (time.perf_counter() - t0) * 1000
        _debug_log(f"[debug] {request.method:4} {request.url.path:<40} {response.status_code}  {ms:7.1f} ms")
    return response


def _debug_log(line: str) -> None:
    print(line, flush=True)


@app.get("/", include_in_schema=False)
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


def _trusted(ws: WebSocket) -> bool:
    """The socket executes arbitrary code: refuse cross-site pages and DNS rebinding."""
    host = ws.headers.get("host", "")
    origin = ws.headers.get("origin")
    if not origin or urlsplit(origin).netloc != host:
        return False
    return host_allowed(host, app.state.allow_remote)


def _start_dir(requested: str | None) -> Path:
    """Folder for a fresh REPL: the requested one, else the --file's folder, else the launch folder."""
    for candidate in (requested, app.state.initial_file and str(Path(app.state.initial_file).parent)):
        if candidate:
            d = Path(candidate).expanduser()
            if d.is_absolute() and d.is_dir():
                return d
    return Path.cwd()


@app.websocket("/ws")
async def terminal(ws: WebSocket) -> None:
    if not _trusted(ws):
        await ws.close(code=1008)
        return
    await ws.accept()
    session = InterpreterSession(ws.send_json, log=_debug_log if app.state.debug else None)
    # Start the REPL right away (size/cwd come in the URL) instead of waiting for extra round trips.
    q = ws.query_params
    if q.get("debug") == "1":
        session.enable_debug(_debug_log if app.state.debug else lambda _: None)
    if q.get("rows", "").isdigit() and q.get("cols", "").isdigit():
        session.resize(int(q["rows"]), int(q["cols"]))
    session.start(cwd=_start_dir(q.get("cwd")))
    try:
        while True:
            msg = json.loads(await ws.receive_text())
            match msg.get("type"):
                case "input":
                    session.write(str(msg.get("data", "")))
                case "resize":
                    session.resize(int(msg["rows"]), int(msg["cols"]))
                case "debug":
                    session.enable_debug(_debug_log if app.state.debug else lambda _: None)
                case "run" if msg.get("path"):
                    try:
                        path = py_file(str(msg["path"]))
                        if not path.is_file():
                            raise ValueError(f"File not found: {path}")
                    except ValueError as exc:
                        session.notice(f"Cannot run: {exc}")
                    else:
                        session.start(path=path)
                case "run":
                    session.start(code=str(msg.get("code", "")))
                case "restart":
                    session.start(cwd=_start_dir(msg.get("cwd")))
    except WebSocketDisconnect:
        pass
    finally:
        await session.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="A simple contact app — teach classes & objects with a live phone.")
    parser.add_argument("file", nargs="?", help="A .py file to open in the editor (created if missing).")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument(
        "--allow-remote",
        action="store_true",
        help="Accept non-localhost connections. Anyone who can reach the server can run code on this machine!",
    )
    parser.add_argument(
        "--debug",
        action="store_true",
        help="Log request and interpreter-startup timings, and show the startup timeline panel in the page.",
    )
    args = parser.parse_args()
    app.state.allow_remote = args.allow_remote
    app.state.debug = args.debug
    if args.file:
        try:
            path = py_file(str(Path(args.file).absolute()))
        except ValueError as exc:
            sys.exit(f"error: {exc}")
        path.touch(exist_ok=True)
        app.state.initial_file = str(path)
    print(f"\n  A simple contact app running at  http://{'localhost' if is_local(args.host) else args.host}:{args.port}\n")
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")
