# A simple contact app

A brutalist teaching web app for **classes & objects** in Python:

| 01 / PHONE | 02 / EDITOR | 03 / TERMINAL |
|---|---|---|
| A live contacts app. Every `Contact` object that exists in the interpreter is a contact on the phone. | Open / edit / save a real `.py` file on disk. **▶ RUN** (or `Ctrl/⌘ + Enter`) saves and runs it. | A real, full Python REPL in a pseudo-terminal — `pdb`, `breakpoint()`, `Ctrl+C`, `help()`, colors, history all work. |

## Run it

```bash
uv sync
uv run contact-app                       # http://localhost:8000   (--port 9000 to change)
uv run contact-app ~/class/contacts.py   # open this file in the editor (created if missing)
```

macOS / Linux only (uses a POSIX pseudo-terminal).

### Debug mode (slow startup?)

```bash
uv run contact-app --debug        # logs every request + interpreter startup timings in this terminal
```

or open the page with **`?debug`** (e.g. `http://localhost:8000/?debug`; `?debug=0` turns it off again).
A **STARTUP TIMELINE** panel lists each stage — HTML received, scripts loaded, editor/terminal created,
WebSocket open, interpreter spawned, first output, `>>>` ready — with the time since page start and the
gap to the previous stage; the slowest gap is highlighted. **COPY** puts the timeline on the clipboard.
Typical numbers: ~50–110 ms from reload to `>>>`, of which ~60 ms is Python + its REPL starting.

## How it works

* **OPEN** (`Ctrl/⌘+O`) browses the folders on this machine and loads a `.py` file; **SAVE** (`Ctrl/⌘+S`)
  writes it back, **SAVE AS** (`Ctrl/⌘+Shift+S`) creates a new file. The last opened file is reopened on
  reload, and changes made to it in another editor are picked up when you return to the page.
  The browser starts in the folder `contact-app` was launched from.
* **RUN** saves the file and restarts the interpreter as `python -i <file>.py` *in the file's folder*
  (so sibling imports work and `pdb` shows the real path): your script runs, then you land in the
  interactive prompt with every variable still alive, so you can keep poking at the objects.
  Without an open file (e.g. a freshly loaded example), the editor is an *untitled* scratch buffer.
* **NEW REPL** starts an empty interpreter; **^C** interrupts; theme toggles light/dark.
* Drag the gutters between panels to resize them (arrow keys when focused, double-click to reset);
  the phone grows/shrinks to fit its panel. **A− / A+** in each panel bar sets that panel's text size,
  the one in the top bar changes all three; click the value to reset. Sizes are remembered.
* Any class literally named **`Contact`** — and every subclass, e.g. `BusinessContact(Contact)` — is tracked
  automatically. Students write plain Python; nothing to import. (Other classes such as `AddressBook`
  are not shown.)
  * `Contact(...)` → a contact appears (striped `__init__…` tag while the constructor is still running).
  * `bob.email = "…"` or mutating a list attribute → the contact updates within ~¼ s.
  * `del carol` (last reference gone → garbage-collected) → the contact disappears.
* Tap a contact to open the **object inspector**: `type()`, `id()`, MRO and every instance attribute
  (including name-mangled ones like `_Contact__phone`).
* The phone shows `name` (or `first_name` + `last_name`), `phone`/`phone_number`/`mobile`, and `email`;
  leading underscores and name-mangling are ignored when matching, so properties backed by `_phone` work.

The tracking lives in [src/contact_app/runtime/sitecustomize.py](src/contact_app/runtime/sitecustomize.py),
which the interpreter loads at startup and which streams JSON events over a private pipe to the server.

## Security

The terminal runs arbitrary code on this machine. The server binds to `127.0.0.1` and rejects
cross-origin / non-localhost WebSocket connections. `--host 0.0.0.0 --allow-remote` exposes it on the
network — only do that on a network you trust.

## Layout

```
src/contact_app/
  server.py                 FastAPI app + WebSocket endpoint
  session.py                Python interpreter in a PTY, bridged to the socket
  runtime/sitecustomize.py  Contact-object tracking inside the interpreter
  static/                   index.html, app.css, app.js, phone.js, examples.js, vendor/ (xterm.js, CodeMirror 5)
tests/                      hook_smoke.py, ws_e2e.py (needs a running server)
```
