"""A real Python interpreter running in a pseudo-terminal, bridged to a WebSocket."""

import asyncio
import codecs
import fcntl
import json
import os
import re
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time
from collections.abc import Awaitable, Callable
from pathlib import Path

RUNTIME_DIR = Path(__file__).parent / "runtime"
SCRIPT_NAME = "main.py"
PROMPT = re.compile(r"(>>> |\(Pdb\) )$")
ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[=>]")

Send = Callable[[dict], Awaitable[None]]


def _set_winsize(fd: int, rows: int, cols: int) -> None:
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def _make_controlling_tty() -> None:
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)


class InterpreterSession:
    def __init__(self, send: Send, log: Callable[[str], None] | None = None) -> None:
        self._send = send
        self._log = log  # set => debug timings are measured and reported
        self._t0 = 0.0
        self._pending_stages: list[str] = []
        self._tail = ""
        self._loop = asyncio.get_running_loop()
        self._outbox: asyncio.Queue[dict] = asyncio.Queue()
        self._sender = asyncio.create_task(self._pump())
        self.workdir = Path(tempfile.mkdtemp(prefix="contact-app-"))
        self.rows, self.cols = 24, 80
        self._last_cwd: Path | None = None
        self._proc: subprocess.Popen | None = None
        self._master: int | None = None
        self._events: int | None = None
        self._decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        self._event_buf = b""

    @property
    def running(self) -> bool:
        return self._proc is not None

    async def _pump(self) -> None:
        try:
            while True:
                await self._send(await self._outbox.get())
        except Exception:  # socket gone; close() cleans up the process
            pass

    def _post(self, message: dict) -> None:
        self._outbox.put_nowait(message)

    def notice(self, text: str) -> None:
        self._post({"type": "output", "data": f"\r\n\x1b[1;31m{text}\x1b[0m\r\n"})

    def enable_debug(self, log: Callable[[str], None]) -> None:
        self._log = log

    def _stage(self, stage: str) -> None:
        if self._log is None:
            return
        ms = round((time.perf_counter() - self._t0) * 1000, 1)
        self._log(f"[debug] interpreter {stage:<22} {ms:8.1f} ms after start request")
        self._post({"type": "debug", "stage": stage, "ms": ms})

    # ----------------------------------------------------------------- process

    def start(self, code: str | None = None, path: Path | None = None, cwd: Path | None = None) -> None:
        """(Re)start the interpreter: ``python -i <path>`` in the file's folder, ``python -i main.py``
        on a scratch copy of ``code``, or a bare REPL in ``cwd``."""
        self._t0 = time.perf_counter()
        self.stop()
        self._post({"type": "phone", "op": "reset"})

        argv = [sys.executable, "-q"]
        cwd = cwd or self.workdir
        if path is not None:
            argv += ["-i", path.name]
            cwd = path.parent
            banner = f"python -i {path.name}"
        elif code is not None:
            cwd = self.workdir
            (cwd / SCRIPT_NAME).write_text(code, encoding="utf-8")
            argv += ["-i", SCRIPT_NAME]
            banner = f"python -i {SCRIPT_NAME} \x1b[0;2m  (untitled scratch file)"
        else:
            banner = "python  (fresh REPL)"
        folder = str(cwd).replace(str(Path.home()), "~", 1)
        self._last_cwd = cwd
        self._post({"type": "output", "data": f"\r\n\x1b[1;7m ▶ {banner} \x1b[0;2m  cwd: {folder} \x1b[0m\r\n"})

        master, slave = os.openpty()
        _set_winsize(slave, self.rows, self.cols)
        events_r, events_w = os.pipe()

        env = os.environ.copy()
        for var in ("VIRTUAL_ENV_PROMPT", "PYTHONSTARTUP"):
            env.pop(var, None)
        env.update(
            TERM="xterm-256color",
            COLORTERM="truecolor",
            PYTHONPATH=os.pathsep.join(filter(None, [str(RUNTIME_DIR), env.get("PYTHONPATH")])),
            CONTACT_APP_PHONE_FD=str(events_w),
        )
        try:
            self._proc = subprocess.Popen(
                argv,
                stdin=slave,
                stdout=slave,
                stderr=slave,
                cwd=cwd,
                env=env,
                start_new_session=True,
                preexec_fn=_make_controlling_tty,
                pass_fds=(events_w,),
            )
        finally:
            os.close(slave)
            os.close(events_w)
        self._stage("process spawned")
        self._pending_stages = ["first output", "prompt ready"]
        self._tail = ""

        self._master, self._events = master, events_r
        self._decoder.reset()
        self._event_buf = b""
        os.set_blocking(master, False)
        os.set_blocking(events_r, False)
        self._loop.add_reader(master, self._on_output)
        self._loop.add_reader(events_r, self._on_events)
        self._post({"type": "status", "running": True, "cwd": str(cwd), "scratch": cwd == self.workdir})

    def stop(self) -> None:
        if self._proc is None:
            return
        proc, self._proc = self._proc, None
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):  # macOS: EPERM once the group is zombied
            proc.kill()
        self._close_fds()
        proc.wait()

    def _close_fds(self) -> None:
        for fd in (self._master, self._events):
            if fd is not None:
                self._loop.remove_reader(fd)
                os.close(fd)
        self._master = self._events = None

    def _on_exit(self) -> None:
        proc, self._proc = self._proc, None
        self._close_fds()
        code = proc.wait() if proc else None
        self._post({"type": "phone", "op": "reset"})
        self._post(
            {
                "type": "output",
                "data": f"\r\n\x1b[2m[process exited with code {code} — press any key for a fresh REPL]\x1b[0m\r\n",
            }
        )
        self._post({"type": "status", "running": False})

    # --------------------------------------------------------------------- I/O

    def _on_output(self) -> None:
        try:
            data = os.read(self._master, 65536)
        except BlockingIOError:
            return
        except OSError:  # EIO: the child closed its side of the pty
            data = b""
        if not data:
            self._on_exit()
            return
        text = self._decoder.decode(data)
        if self._pending_stages and self._log is not None:
            self._track_startup(text)
        self._post({"type": "output", "data": text})

    def _track_startup(self, text: str) -> None:
        if self._pending_stages[0] == "first output":
            self._stage(self._pending_stages.pop(0))
        self._tail = (self._tail + ANSI.sub("", text))[-200:]
        if PROMPT.search(self._tail):
            self._stage(self._pending_stages.pop(0))

    def _on_events(self) -> None:
        try:
            chunk = os.read(self._events, 65536)
        except BlockingIOError:
            return
        if not chunk:  # child closed the pipe; the pty reader handles the exit
            self._loop.remove_reader(self._events)
            return
        self._event_buf += chunk
        *lines, self._event_buf = self._event_buf.split(b"\n")
        for line in lines:
            try:
                event = json.loads(line)
            except ValueError:
                continue
            self._post({"type": "phone", **event})

    def write(self, data: str) -> None:
        if self._master is None:
            self.start(cwd=self._last_cwd)
            return
        payload = data.encode()
        while payload:
            try:
                payload = payload[os.write(self._master, payload) :]
            except BlockingIOError:
                break

    def resize(self, rows: int, cols: int) -> None:
        self.rows, self.cols = max(rows, 2), max(cols, 10)
        if self._master is not None:
            _set_winsize(self._master, self.rows, self.cols)

    async def close(self) -> None:
        self.stop()
        self._sender.cancel()
        shutil.rmtree(self.workdir, ignore_errors=True)
