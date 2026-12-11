"""Smoke test for the Contact-tracking hook (run with: uv run python tests/hook_smoke.py)."""

import json
import os
import subprocess
import sys
from pathlib import Path

RUNTIME = Path(__file__).resolve().parents[1] / "src" / "contact_app" / "runtime"

CODE = r'''
import time
from abc import ABC
class Contact:
    def __init__(self, name, phone):
        self.name = name
        self.__phone = phone
class VIP(Contact):
    def __init__(self, name, phone, tier):
        super().__init__(name, phone)
        self.tier = tier
class ContactBook:  # must NOT be tracked
    pass
class Broken:
    pass
a = Contact("Alice", "123")
v = VIP("Vee", "456", ["gold"])
b = ContactBook()
try:
    class Contact(ABC):
        def __init__(self, x):
            raise RuntimeError("boom")
    Contact(1)
except RuntimeError:
    pass
a.tags = []
time.sleep(0.4)
a.tags.append("friend")
time.sleep(0.4)
del a
time.sleep(0.1)
'''

r, w = os.pipe()
env = {**os.environ, "PYTHONPATH": str(RUNTIME), "CONTACT_APP_PHONE_FD": str(w)}
proc = subprocess.run([sys.executable, "-c", CODE], env=env, pass_fds=(w,), capture_output=True, text=True)
os.close(w)
events = [json.loads(line) for line in os.fdopen(r).read().splitlines()]
print(proc.stdout, proc.stderr)
for e in events:
    print(e["op"], e.get("cls"), e.get("state"), {k: v["repr"] for k, v in e.get("attrs", {}).items()})
