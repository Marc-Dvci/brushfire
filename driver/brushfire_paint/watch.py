"""Watches the real mouse and keyboard, so the driver can tell the user's hands from its own pen.

Two low-level hooks run on their own thread. They report:

- when the user last moved the mouse or pressed a key (the driver stops drawing the moment that happens);
- every left click, which becomes a click on the painted app when it lands on the canvas.

While Brushfire holds the canvas (drawing, or waiting for clicks), a left click on the canvas is captured: Paint never
sees it, so it can neither open a stray text box nor draw a selection marquee, and it does not pause the pen.

Input the driver sends itself is skipped: the pen is injected (flagged by Windows) and the driver's own key
presses carry a marker in their extra info.
"""

from __future__ import annotations

import ctypes
import threading
import time
from collections import deque
from collections.abc import Callable
from ctypes import wintypes as w
from dataclasses import dataclass

from . import win32

WH_KEYBOARD_LL = 13
WH_MOUSE_LL = 14
WM_MOUSEMOVE = 0x0200
WM_LBUTTONDOWN = 0x0201
WM_LBUTTONUP = 0x0202
WM_QUIT = 0x0012
LLMHF_INJECTED = 0x1
LLKHF_INJECTED = 0x10


class MSLLHOOKSTRUCT(ctypes.Structure):
    _fields_ = [
        ("pt", w.POINT),
        ("mouseData", w.DWORD),
        ("flags", w.DWORD),
        ("time", w.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class KBDLLHOOKSTRUCT(ctypes.Structure):
    _fields_ = [
        ("vkCode", w.DWORD),
        ("scanCode", w.DWORD),
        ("flags", w.DWORD),
        ("time", w.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


HOOKPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, ctypes.c_int, w.WPARAM, w.LPARAM)
user32 = win32.user32
user32.SetWindowsHookExW.argtypes = [ctypes.c_int, HOOKPROC, w.HINSTANCE, w.DWORD]
user32.SetWindowsHookExW.restype = w.HHOOK
user32.CallNextHookEx.argtypes = [w.HHOOK, ctypes.c_int, w.WPARAM, w.LPARAM]
user32.CallNextHookEx.restype = ctypes.c_ssize_t
user32.UnhookWindowsHookEx.argtypes = [w.HHOOK]
user32.GetMessageW.argtypes = [ctypes.POINTER(w.MSG), w.HWND, ctypes.c_uint, ctypes.c_uint]
user32.PostThreadMessageW.argtypes = [w.DWORD, ctypes.c_uint, w.WPARAM, w.LPARAM]
win32.kernel32.GetCurrentThreadId.restype = w.DWORD


@dataclass(frozen=True, slots=True)
class Click:
    """A left click by the user, in screen pixels, with the press and release points."""

    x: int
    y: int
    down_x: int
    down_y: int
    at: float


class InputWatch:
    def __init__(self) -> None:
        self.last_user_input = 0.0
        self.last_move = 0.0
        self.last_press = 0.0
        self.clicks: deque[Click] = deque(maxlen=64)
        self._down: tuple[int, int] | None = None
        # Screen points whose left clicks Brushfire takes for itself (the canvas), or None to let every click through.
        self.capture: Callable[[int, int], bool] | None = None
        self._capturing = False
        self._thread: threading.Thread | None = None
        self._thread_id = 0
        self._ready = threading.Event()
        self._hooks: list[int] = []
        # The callbacks must outlive the hooks.
        self._mouse_proc = HOOKPROC(self._on_mouse)
        self._key_proc = HOOKPROC(self._on_key)

    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, name="input-watch", daemon=True)
        self._thread.start()
        self._ready.wait(2)

    def stop(self) -> None:
        if self._thread_id:
            user32.PostThreadMessageW(self._thread_id, WM_QUIT, 0, 0)

    def user_active_since(self, moment: float, moves: bool = True) -> bool:
        """True when the user pressed a key or a button after `moment` (or moved the mouse, when `moves`)."""
        return self.last_press > moment or (moves and self.last_move > moment)

    def take_clicks(self) -> list[Click]:
        taken = list(self.clicks)
        self.clicks.clear()
        return taken

    def _run(self) -> None:
        self._thread_id = int(win32.kernel32.GetCurrentThreadId())
        self._hooks = [
            user32.SetWindowsHookExW(WH_MOUSE_LL, self._mouse_proc, None, 0),
            user32.SetWindowsHookExW(WH_KEYBOARD_LL, self._key_proc, None, 0),
        ]
        self._ready.set()
        message = w.MSG()
        while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
            pass
        for hook in self._hooks:
            if hook:
                user32.UnhookWindowsHookEx(hook)

    def _on_mouse(self, code: int, wparam: int, lparam: int) -> int:
        if code >= 0:
            event = ctypes.cast(lparam, ctypes.POINTER(MSLLHOOKSTRUCT)).contents
            # A click from `win32.user_click` (live tests, the film) counts as the user's; the pen never carries it.
            if not event.flags & LLMHF_INJECTED or event.dwExtraInfo == win32.USER_CLICK:
                taken = self._take(wparam, event.pt.x, event.pt.y)
                if taken is not None:
                    return taken
                now = time.monotonic()
                self.last_user_input = now
                if wparam == WM_MOUSEMOVE:
                    self.last_move = now
                else:
                    self.last_press = now
                if wparam == WM_LBUTTONDOWN:
                    self._down = (event.pt.x, event.pt.y)
                elif wparam == WM_LBUTTONUP:
                    down = self._down or (event.pt.x, event.pt.y)
                    self.clicks.append(Click(event.pt.x, event.pt.y, down[0], down[1], time.monotonic()))
                    self._down = None
        return int(user32.CallNextHookEx(None, code, wparam, lparam))

    def _take(self, wparam: int, x: int, y: int) -> int | None:
        """Captures a left click on the canvas: returns 1 (Paint never sees it), or None to let the event through."""
        if wparam == WM_LBUTTONDOWN:
            capture = self.capture
            try:
                self._capturing = bool(capture and capture(x, y))
            except Exception:
                self._capturing = False
            if self._capturing:
                self._down = (x, y)
                return 1
        elif wparam == WM_LBUTTONUP and self._capturing:
            self._capturing = False
            down = self._down or (x, y)
            self.clicks.append(Click(x, y, down[0], down[1], time.monotonic()))
            self._down = None
            return 1
        return None

    def _on_key(self, code: int, wparam: int, lparam: int) -> int:
        if code >= 0:
            event = ctypes.cast(lparam, ctypes.POINTER(KBDLLHOOKSTRUCT)).contents
            if not event.flags & LLKHF_INJECTED and event.dwExtraInfo != win32.OWN_INPUT:
                self.last_user_input = self.last_press = time.monotonic()
        return int(user32.CallNextHookEx(None, code, wparam, lparam))
