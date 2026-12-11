"""Loaded automatically by the interpreter running in the web terminal.

Any class named ``Contact`` (and every subclass of it) is transparently tracked:
each instance shows up on the phone as soon as it is constructed, its attributes
stay in sync while you poke at it (even mid-``pdb``), and it disappears once it is
garbage collected. Students write plain Python - nothing to import.
"""

import builtins
import importlib.machinery
import importlib.util
import json
import os
import sys
import threading
import types
import weakref

TRACKED_CLASS_NAME = "Contact"
POLL_INTERVAL = 0.25
_HERE = os.path.dirname(os.path.abspath(__file__))


class _Channel:
    def __init__(self, fd):
        self._fd = fd
        self._lock = threading.RLock()

    def send(self, **event):
        if self._fd is None:
            return
        data = (json.dumps(event, default=str) + "\n").encode()
        with self._lock:
            try:
                while data:
                    data = data[os.write(self._fd, data):]
            except OSError:
                self._fd = None


def _describe(value, depth=0):
    """Display string for an attribute value, without running any user code."""
    t = type(value)
    if value is None or t in (bool, int, float, complex):
        return repr(value)
    if t is str:
        return repr(value if len(value) <= 200 else value[:200] + "…")
    if depth >= 2:
        return "…"
    if t in (list, tuple, set, frozenset):
        items = list(value)
        shown = ", ".join(_describe(v, depth + 1) for v in items[:10])
        if len(items) > 10:
            shown += ", …"
        if t is list:
            return f"[{shown}]"
        if t is tuple:
            return f"({shown}{',' if len(items) == 1 else ''})"
        return f"{t.__name__}({{{shown}}})" if items else f"{t.__name__}()"
    if t is dict:
        pairs = list(value.items())
        shown = ", ".join(f"{_describe(k, depth + 1)}: {_describe(v, depth + 1)}" for k, v in pairs[:10])
        return "{" + shown + (", …" if len(pairs) > 10 else "") + "}"
    if isinstance(t, _TRACKED_METAS):
        return f"<{t.__name__} object at {id(value):#x}>"
    return f"<{t.__name__} object>"


def _raw_attrs(obj):
    attrs = {}
    try:
        d = object.__getattribute__(obj, "__dict__")
    except AttributeError:
        d = None
    if isinstance(d, dict):
        attrs.update(dict(d))
    for klass in type(obj).__mro__:
        slots = klass.__dict__.get("__slots__", ())
        for name in (slots,) if isinstance(slots, str) else slots:
            if name.startswith("__") and not name.endswith("__"):
                name = f"_{klass.__name__.lstrip('_')}{name}"
            desc = klass.__dict__.get(name)
            if isinstance(desc, types.MemberDescriptorType):
                try:
                    attrs[name] = desc.__get__(obj, klass)
                except AttributeError:
                    pass
    return attrs


def _snapshot(obj):
    out = {}
    for name, value in _raw_attrs(obj).items():
        out[name] = {
            "type": type(value).__name__,
            "repr": _describe(value),
            "value": value if type(value) is str else None,
        }
    return out


class _Registry:
    def __init__(self, channel):
        self._channel = channel
        self._lock = threading.RLock()
        self._entries = {}  # id -> [ref, state, last_json]

    def add(self, obj):
        oid = id(obj)
        try:
            ref = weakref.ref(obj)
            fin = weakref.finalize(obj, self._dead, oid)
            fin.atexit = False
        except TypeError:  # e.g. __slots__ without __weakref__
            ref = lambda o=obj: o  # noqa: E731
        with self._lock:
            self._entries[oid] = [ref, "constructing", None]
        self._emit(oid, "create")

    def ready(self, obj):
        oid = id(obj)
        with self._lock:
            if oid in self._entries:
                self._entries[oid][1] = "ready"
        self._emit(oid, "update")

    def discard(self, obj):
        self._dead(id(obj))

    def _dead(self, oid):
        with self._lock:
            existed = self._entries.pop(oid, None) is not None
        if existed:
            self._channel.send(op="delete", id=oid)

    def _emit(self, oid, op, force=True):
        with self._lock:
            entry = self._entries.get(oid)
            if entry is None:
                return
            ref, state, last = entry
        obj = ref()
        if obj is None:
            return
        try:
            attrs = _snapshot(obj)
        except RuntimeError:  # dict mutated mid-copy; the next poll catches up
            return
        cls = type(obj)
        payload = json.dumps([state, attrs], sort_keys=True, default=str)
        if not force and payload == last:
            return
        with self._lock:
            if oid in self._entries:
                self._entries[oid][2] = payload
        self._channel.send(
            op=op,
            id=oid,
            hex_id=f"{oid:#x}",
            cls=cls.__name__,
            mro=[k.__name__ for k in cls.__mro__ if k is not object],
            state=state,
            attrs=attrs,
        )
        del obj

    def poll_forever(self):
        stop = threading.Event()
        while not stop.wait(POLL_INTERVAL):
            with self._lock:
                ids = list(self._entries)
            for oid in ids:
                self._emit(oid, "update", force=False)


_registry = None
_TRACKED_METAS = ()
_meta_cache = {}


def _tracked_meta(meta):
    global _TRACKED_METAS
    if meta not in _meta_cache:

        def __call__(cls, *args, **kwargs):
            obj = cls.__new__(cls, *args, **kwargs)
            if not isinstance(obj, cls):
                return obj
            _registry.add(obj)
            try:
                type(obj).__init__(obj, *args, **kwargs)
            except BaseException:
                _registry.discard(obj)
                raise
            _registry.ready(obj)
            return obj

        tracked = types.new_class(meta.__name__, (meta,), exec_body=lambda ns: ns.update(__call__=__call__))
        tracked.__module__ = "phone"
        _meta_cache[meta] = tracked
        _TRACKED_METAS = (*_TRACKED_METAS, tracked)
    return _meta_cache[meta]


_original_build_class = builtins.__build_class__


def _build_class(func, name, *bases, **kwargs):
    if name == TRACKED_CLASS_NAME:
        meta = kwargs.get("metaclass")
        if meta is None:
            meta = type
            for base in types.resolve_bases(bases):
                if issubclass(type(base), meta):
                    meta = type(base)
        if isinstance(meta, type) and issubclass(meta, type) and not issubclass(meta, _TRACKED_METAS):
            kwargs["metaclass"] = _tracked_meta(meta)
    return _original_build_class(func, name, *bases, **kwargs)


def _install():
    global _registry
    fd = os.environ.pop("CONTACT_APP_PHONE_FD", None)
    if fd is None:
        return
    os.set_inheritable(int(fd), False)
    _registry = _Registry(_Channel(int(fd)))
    builtins.__build_class__ = _build_class
    threading.Thread(target=_registry.poll_forever, name="phone-sync", daemon=True).start()


def _chain_next_sitecustomize():
    """Don't shadow a sitecustomize the interpreter would otherwise have loaded."""
    paths = [p for p in sys.path if os.path.abspath(p or ".") != _HERE]
    spec = importlib.machinery.PathFinder.find_spec("sitecustomize", paths)
    if spec and spec.loader:
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)


_install()
_chain_next_sitecustomize()
