import argparse
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from contact_app.files import py_file
from contact_app.files import router as files_router
from contact_app.security import host_allowed, is_local
from contact_app.session import InterpreterSession

STATIC_DIR = Path(__file__).parent / "static"

app = FastAPI(title="A simple contact app")
app.state.allow_remote = False
app.state.initial_file = None
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
app.include_router(files_router)


@app.middleware("http")
async def revalidate_assets(request, call_next):
    # Always revalidate the page and its JS/CSS so a restarted server never runs against stale code.
    response = await call_next(request)
    if not request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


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


@app.websocket("/ws")
async def terminal(ws: WebSocket) -> None:
    if not _trusted(ws):
        await ws.close(code=1008)
        return
    await ws.accept()
    session = InterpreterSession(ws.send_json)
    try:
        while True:
            msg = json.loads(await ws.receive_text())
            match msg.get("type"):
                case "input":
                    session.write(str(msg.get("data", "")))
                case "resize":
                    session.resize(int(msg["rows"]), int(msg["cols"]))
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
                    cwd = Path(str(msg.get("cwd") or Path.cwd())).expanduser()
                    session.start(cwd=cwd if cwd.is_absolute() and cwd.is_dir() else Path.cwd())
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
    args = parser.parse_args()
    app.state.allow_remote = args.allow_remote
    if args.file:
        try:
            path = py_file(str(Path(args.file).absolute()))
        except ValueError as exc:
            sys.exit(f"error: {exc}")
        path.touch(exist_ok=True)
        app.state.initial_file = str(path)
    print(f"\n  A simple contact app running at  http://{'localhost' if is_local(args.host) else args.host}:{args.port}\n")
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")
