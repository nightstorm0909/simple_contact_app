"""End-to-end check against a running server (uv run python tests/ws_e2e.py [port])."""

import asyncio
import json
import re
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

import websockets

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
URL = f"ws://127.0.0.1:{PORT}/ws"
ORIGIN = f"http://127.0.0.1:{PORT}"
EXAMPLES = (Path(__file__).resolve().parents[1] / "src/contact_app/static/examples.js").read_text()
CODES = [m.replace("\\`", "`") for m in re.findall(r"code: `(.*?)`,\n  }", EXAMPLES, re.S)]
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b[=>]")


def http(method, path, body=None, header=True):
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", method=method)
    if header:
        req.add_header("X-Contact-App", "1")
    if body is not None:
        req.add_header("Content-Type", "application/json")
        req.data = json.dumps(body).encode()
    try:
        with urllib.request.urlopen(req) as res:
            return res.status, json.load(res)
    except urllib.error.HTTPError as exc:
        return exc.code, json.load(exc)


async def drain(ws, seconds):
    out, phone = "", []
    try:
        async with asyncio.timeout(seconds):
            while True:
                msg = json.loads(await ws.recv())
                if msg["type"] == "output":
                    out += msg["data"]
                elif msg["type"] == "phone":
                    phone.append(msg)
    except TimeoutError:
        pass
    return ANSI.sub("", out), phone


def summary(phone):
    return [(e["op"], e.get("cls"), e.get("state"), sorted(e.get("attrs", {}))) for e in phone]


async def main():
    try:
        async with websockets.connect(URL, origin="http://evil.example"):
            print("!! cross-origin socket accepted")
    except Exception as exc:
        print("cross-origin rejected:", type(exc).__name__)

    async with websockets.connect(URL, origin=ORIGIN) as ws:
        await ws.send(json.dumps({"type": "resize", "rows": 30, "cols": 100}))

        print("=== example 1")
        await ws.send(json.dumps({"type": "run", "code": CODES[0]}))
        out, phone = await drain(ws, 2)
        print(out[-300:])
        print(*summary(phone), sep="\n")
        for line in ['bob.email = "bob@work.example.com"', "del sara", "avi.call()"]:
            await ws.send(json.dumps({"type": "input", "data": line + "\r"}))
            out, phone = await drain(ws, 1)
            print(">>>", line, "|", out.strip()[-120:].replace("\n", " "), "|", summary(phone))

        print("=== Ctrl+C on infinite loop")
        await ws.send(json.dumps({"type": "input", "data": "while True: pass\r\r"}))
        await drain(ws, 0.7)
        await ws.send(json.dumps({"type": "input", "data": "\x03"}))
        out, _ = await drain(ws, 1)
        print("KeyboardInterrupt" in out, out.strip()[-80:])

        print("=== example 3 (pdb)")
        await ws.send(json.dumps({"type": "run", "code": CODES[2]}))
        out, phone = await drain(ws, 2)
        print(out[-200:])
        print(summary(phone))
        for cmd in ["n", "n", "p self.__dict__", "c"]:
            await ws.send(json.dumps({"type": "input", "data": cmd + "\r"}))
            out, phone = await drain(ws, 1)
            print("(Pdb)", cmd, "|", out.strip()[-160:].replace("\n", " ⏎ "), "|", summary(phone))

        print("=== example 2")
        await ws.send(json.dumps({"type": "run", "code": CODES[1]}))
        out, phone = await drain(ws, 2)
        print(out[-200:])
        print(*summary(phone), sep="\n")
        await ws.send(json.dumps({"type": "input", "data": 'bob.phone = "123"\r'}))
        out, _ = await drain(ws, 1)
        print("ValueError" in out)

        print("=== file API + run by path")
        with tempfile.TemporaryDirectory() as tmp:
            target = str(Path(tmp).resolve() / "contacts.py")
            print("no header ->", http("GET", f"/api/fs/list?path={tmp}", header=False))
            print("non-.py ->", http("POST", "/api/fs/write", {"path": target[:-3] + ".txt", "content": ""}))
            saved = http("POST", "/api/fs/write", {"path": target, "content": CODES[0]})
            print("saved", saved[0], saved[1].get("name"))
            print("stale save ->", http("POST", "/api/fs/write", {"path": target, "content": "x", "expected_mtime": 1.0})[0])
            print("list ->", [e["name"] for e in http("GET", f"/api/fs/list?path={tmp}")[1]["entries"]])
            print("read ->", http("GET", f"/api/fs/read?path={target}")[1]["content"][:13])
            await ws.send(json.dumps({"type": "run", "path": target}))
            out, phone = await drain(ws, 2)
            print(out.strip()[:120].replace("\n", " "), "|", [e.get("attrs", {}).get("name", {}).get("value") for e in phone if e["op"] == "update"])
            await ws.send(json.dumps({"type": "input", "data": f"import os; os.getcwd() == {str(Path(target).parent)!r}\r"}))
            out, _ = await drain(ws, 1)
            print("cwd is file dir:", "True" in out)
            await ws.send(json.dumps({"type": "run", "path": tmp + "/nope.txt"}))
            out, _ = await drain(ws, 0.5)
            print(out.strip())

        await ws.send(json.dumps({"type": "input", "data": "exit()\r"}))
        out, phone = await drain(ws, 1)
        print(out.strip()[-120:], summary(phone))


asyncio.run(main())
