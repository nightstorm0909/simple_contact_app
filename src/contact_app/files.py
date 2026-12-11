"""Browse, read and write .py files on this machine for the editor."""

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from contact_app.security import host_allowed

HIDDEN = {"__pycache__", "node_modules"}


def require_app_client(request: Request) -> None:
    # A custom header can't be sent cross-site without a CORS preflight (which we never allow).
    if request.headers.get("x-contact-app") != "1":
        raise HTTPException(403, "Forbidden")
    if not host_allowed(request.headers.get("host", ""), request.app.state.allow_remote):
        raise HTTPException(403, "Forbidden host")


router = APIRouter(prefix="/api", dependencies=[Depends(require_app_client)])


def py_file(path: str) -> Path:
    """Resolve ``path`` to an absolute ``.py`` path, or raise ValueError."""
    p = Path(path).expanduser()
    if not p.is_absolute():
        raise ValueError("Path must be absolute")
    p = p.resolve()
    if p.suffix != ".py":
        raise ValueError("Only .py files can be opened or saved")
    return p


def _py_file_or_400(path: str) -> Path:
    try:
        return py_file(path)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


def _file_info(p: Path) -> dict:
    return {"path": str(p), "name": p.name, "dir": str(p.parent), "mtime": p.stat().st_mtime}


@router.get("/config")
def config(request: Request) -> dict:
    return {
        "initial_file": request.app.state.initial_file,
        "cwd": str(Path.cwd()),
        "home": str(Path.home()),
        "debug": request.app.state.debug,
    }


@router.get("/fs/list")
def list_dir(path: str = "") -> dict:
    d = (Path(path).expanduser() if path else Path.cwd()).resolve()
    if not d.is_dir():
        raise HTTPException(404, f"Not a folder: {d}")
    try:
        children = list(d.iterdir())
    except PermissionError as exc:
        raise HTTPException(403, f"Permission denied: {d}") from exc
    entries = []
    for child in children:
        if child.name.startswith(".") or child.name in HIDDEN:
            continue
        try:
            if child.is_dir():
                entries.append({"name": child.name, "path": str(child), "type": "dir"})
            elif child.suffix == ".py" and child.is_file():
                entries.append({"name": child.name, "path": str(child), "type": "file"})
        except OSError:
            continue
    entries.sort(key=lambda e: (e["type"] != "dir", e["name"].lower()))
    return {"path": str(d), "parent": str(d.parent) if d.parent != d else None, "entries": entries}


@router.get("/fs/read")
def read_file(path: str) -> dict:
    p = _py_file_or_400(path)
    if not p.is_file():
        raise HTTPException(404, f"File not found: {p}")
    try:
        content = p.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(415, f"{p.name} is not UTF-8 text") from exc
    return {**_file_info(p), "content": content}


class WriteRequest(BaseModel):
    path: str
    content: str
    expected_mtime: float | None = None  # mtime the editor loaded; None for a new file
    overwrite: bool = False


@router.post("/fs/write")
def write_file(body: WriteRequest) -> dict:
    p = _py_file_or_400(body.path)
    if not p.parent.is_dir():
        raise HTTPException(404, f"Folder not found: {p.parent}")
    if p.exists():
        if not p.is_file():
            raise HTTPException(400, f"Not a file: {p}")
        mtime = p.stat().st_mtime
        if not body.overwrite and mtime != body.expected_mtime:
            raise HTTPException(409, {"message": f"{p.name} exists or changed on disk", "mtime": mtime})
    p.write_text(body.content, encoding="utf-8")
    return _file_info(p)
