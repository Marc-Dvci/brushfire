"""The few Win32 calls the driver needs, through ctypes: pen and keyboard input, windows, capture.

Every coordinate is in physical screen pixels: the process declares itself per-monitor DPI aware
before anything else, so UI Automation rectangles, the pen and the capture agree.
"""

from __future__ import annotations

import ctypes
import sys
from ctypes import wintypes as w
from dataclasses import dataclass

if sys.platform != "win32":  # pragma: no cover - the driver runs only on Windows
    raise ImportError("brushfire_paint drives Microsoft Paint and runs on Windows only")

user32 = ctypes.WinDLL("user32", use_last_error=True)
gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

PER_MONITOR_AWARE_V2 = ctypes.c_void_p(-4)


def make_dpi_aware() -> None:
    """Physical pixels everywhere. Must run before the first window call."""
    user32.SetProcessDpiAwarenessContext(PER_MONITOR_AWARE_V2)


# ─── windows ────────────────────────────────────────────────────────────────

user32.WindowFromPoint.restype = w.HWND
user32.WindowFromPoint.argtypes = [w.POINT]
user32.GetAncestor.restype = w.HWND
user32.GetAncestor.argtypes = [w.HWND, ctypes.c_uint]
user32.GetForegroundWindow.restype = w.HWND
user32.GetWindowThreadProcessId.argtypes = [w.HWND, ctypes.POINTER(w.DWORD)]
user32.GetWindowThreadProcessId.restype = w.DWORD
user32.GetClassNameW.argtypes = [w.HWND, w.LPWSTR, ctypes.c_int]
user32.GetWindowTextW.argtypes = [w.HWND, w.LPWSTR, ctypes.c_int]
user32.IsWindowVisible.argtypes = [w.HWND]
user32.IsWindow.argtypes = [w.HWND]
user32.GetWindowRect.argtypes = [w.HWND, ctypes.POINTER(w.RECT)]
user32.ShowWindow.argtypes = [w.HWND, ctypes.c_int]
user32.SetForegroundWindow.argtypes = [w.HWND]
user32.PrintWindow.argtypes = [w.HWND, w.HDC, ctypes.c_uint]
user32.GetWindowDC.argtypes = [w.HWND]
user32.GetWindowDC.restype = w.HDC
user32.ReleaseDC.argtypes = [w.HWND, w.HDC]
kernel32.OpenProcess.restype = w.HANDLE
kernel32.QueryFullProcessImageNameW.argtypes = [w.HANDLE, w.DWORD, w.LPWSTR, ctypes.POINTER(w.DWORD)]
kernel32.CloseHandle.argtypes = [w.HANDLE]

GA_ROOT = 2
GA_ROOTOWNER = 3
SW_MAXIMIZE = 3
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


def class_name(hwnd: int) -> str:
    buffer = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(hwnd, buffer, 256)
    return buffer.value


def window_title(hwnd: int) -> str:
    buffer = ctypes.create_unicode_buffer(512)
    user32.GetWindowTextW(hwnd, buffer, 512)
    return buffer.value


def process_id(hwnd: int | None) -> int:
    if not hwnd:
        return 0
    pid = w.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return int(pid.value)


def process_name(pid: int) -> str:
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return ""
    try:
        size = w.DWORD(1024)
        buffer = ctypes.create_unicode_buffer(1024)
        if not kernel32.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
            return ""
        return buffer.value.rsplit("\\", 1)[-1]
    finally:
        kernel32.CloseHandle(handle)


def top_windows() -> list[int]:
    found: list[int] = []
    callback_type = ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)

    def collect(hwnd: int, _: int) -> bool:
        found.append(hwnd)
        return True

    user32.EnumWindows(callback_type(collect), 0)
    return found


def is_visible(hwnd: int) -> bool:
    return bool(user32.IsWindowVisible(hwnd))


def is_window(hwnd: int) -> bool:
    return bool(user32.IsWindow(hwnd))


def foreground() -> int:
    return int(user32.GetForegroundWindow() or 0)


def root_at(x: int, y: int) -> int:
    hwnd = user32.WindowFromPoint(w.POINT(x, y))
    return int(user32.GetAncestor(hwnd, GA_ROOT) or 0) if hwnd else 0


def root_owner(hwnd: int) -> int:
    """The top window that owns this one (a popup's owner, or the window itself)."""
    return int(user32.GetAncestor(hwnd, GA_ROOTOWNER) or 0) if hwnd else 0


def window_rect(hwnd: int) -> tuple[int, int, int, int]:
    rect = w.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    return rect.left, rect.top, rect.right, rect.bottom


def maximize(hwnd: int) -> None:
    user32.ShowWindow(hwnd, SW_MAXIMIZE)


def bring_to_front(hwnd: int) -> None:
    """Windows lets a background process take the foreground only right after input, so tap Alt first."""
    tap_key(VK_MENU)
    user32.SetForegroundWindow(hwnd)


def cursor() -> tuple[int, int]:
    point = w.POINT()
    user32.GetCursorPos(ctypes.byref(point))
    return point.x, point.y


# ─── pen ────────────────────────────────────────────────────────────────────


class POINTER_INFO(ctypes.Structure):
    _fields_ = [
        ("pointerType", ctypes.c_uint32),
        ("pointerId", ctypes.c_uint32),
        ("frameId", ctypes.c_uint32),
        ("pointerFlags", ctypes.c_uint32),
        ("sourceDevice", w.HANDLE),
        ("hwndTarget", w.HWND),
        ("ptPixelLocation", w.POINT),
        ("ptHimetricLocation", w.POINT),
        ("ptPixelLocationRaw", w.POINT),
        ("ptHimetricLocationRaw", w.POINT),
        ("dwTime", w.DWORD),
        ("historyCount", ctypes.c_uint32),
        ("InputData", ctypes.c_int32),
        ("dwKeyStates", w.DWORD),
        ("PerformanceCount", ctypes.c_uint64),
        ("ButtonChangeType", ctypes.c_int),
    ]


class POINTER_PEN_INFO(ctypes.Structure):
    _fields_ = [
        ("pointerInfo", POINTER_INFO),
        ("penFlags", ctypes.c_uint32),
        ("penMask", ctypes.c_uint32),
        ("pressure", ctypes.c_uint32),
        ("rotation", ctypes.c_uint32),
        ("tiltX", ctypes.c_int32),
        ("tiltY", ctypes.c_int32),
    ]


class POINTER_TOUCH_INFO(ctypes.Structure):
    _fields_ = [
        ("pointerInfo", POINTER_INFO),
        ("touchFlags", ctypes.c_uint32),
        ("touchMask", ctypes.c_uint32),
        ("rcContact", w.RECT),
        ("rcContactRaw", w.RECT),
        ("orientation", ctypes.c_uint32),
        ("pressure", ctypes.c_uint32),
    ]


class _POINTER_UNION(ctypes.Union):
    _fields_ = [("touchInfo", POINTER_TOUCH_INFO), ("penInfo", POINTER_PEN_INFO)]


class POINTER_TYPE_INFO(ctypes.Structure):
    _fields_ = [("type", ctypes.c_uint32), ("u", _POINTER_UNION)]


PT_PEN = 3
POINTER_FEEDBACK_DEFAULT = 1
PEN_MASK_PRESSURE = 0x1
FLAG_INRANGE = 0x2
FLAG_INCONTACT = 0x4
FLAG_DOWN = 0x10000
FLAG_UPDATE = 0x20000
FLAG_UP = 0x40000

user32.CreateSyntheticPointerDevice.restype = w.HANDLE
user32.CreateSyntheticPointerDevice.argtypes = [ctypes.c_uint32, ctypes.c_uint32, ctypes.c_uint32]
user32.InjectSyntheticPointerInput.argtypes = [w.HANDLE, ctypes.POINTER(POINTER_TYPE_INFO), ctypes.c_uint32]


class Pen:
    """An injected pen. It draws without moving the mouse cursor, so the cursor stays the user's."""

    def __init__(self) -> None:
        self.device = user32.CreateSyntheticPointerDevice(PT_PEN, 1, POINTER_FEEDBACK_DEFAULT)
        if not self.device:
            raise OSError(ctypes.get_last_error(), "Windows refused to create a pen device")

    def send(self, x: int, y: int, flags: int, pressure: int = 512) -> None:
        info = POINTER_TYPE_INFO()
        info.type = PT_PEN
        pen = info.u.penInfo
        pen.pointerInfo.pointerType = PT_PEN
        pen.pointerInfo.pointerFlags = flags
        pen.pointerInfo.ptPixelLocation = w.POINT(x, y)
        pen.penMask = PEN_MASK_PRESSURE
        pen.pressure = pressure
        if not user32.InjectSyntheticPointerInput(self.device, ctypes.byref(info), 1):
            raise OSError(ctypes.get_last_error(), "Windows refused the pen input")

    def hover(self, x: int, y: int) -> None:
        self.send(x, y, FLAG_UPDATE | FLAG_INRANGE)

    def down(self, x: int, y: int) -> None:
        self.send(x, y, FLAG_DOWN | FLAG_INRANGE | FLAG_INCONTACT)

    def move(self, x: int, y: int) -> None:
        self.send(x, y, FLAG_UPDATE | FLAG_INRANGE | FLAG_INCONTACT)

    def up(self, x: int, y: int) -> None:
        self.send(x, y, FLAG_UP | FLAG_INRANGE)

    def leave(self, x: int, y: int) -> None:
        self.send(x, y, FLAG_UPDATE)


# ─── keyboard ───────────────────────────────────────────────────────────────


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", w.WORD),
        ("wScan", w.WORD),
        ("dwFlags", w.DWORD),
        ("time", w.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", w.LONG),
        ("dy", w.LONG),
        ("mouseData", w.DWORD),
        ("dwFlags", w.DWORD),
        ("time", w.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class _INPUT_UNION(ctypes.Union):
    _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT), ("pad", ctypes.c_byte * 32)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", w.DWORD), ("u", _INPUT_UNION)]


INPUT_KEYBOARD = 1
KEYEVENTF_KEYUP = 0x2
KEYEVENTF_UNICODE = 0x4
VK_RETURN = 0x0D
VK_ESCAPE = 0x1B
VK_MENU = 0x12
VK_CONTROL = 0x11
VK_BACK = 0x08
# Marks the driver's own key presses, so the input watcher can tell them from the user's.
OWN_INPUT = 0xB7F1
# Marks a click sent as the user's by the live tests and the film (`user_click`); the input watcher counts it.
USER_CLICK = 0xB7F2
INPUT_MOUSE = 0
MOUSEEVENTF_LEFTDOWN = 0x2
MOUSEEVENTF_LEFTUP = 0x4


def _send(inputs: list[INPUT]) -> None:
    array = (INPUT * len(inputs))(*inputs)
    user32.SendInput(len(inputs), array, ctypes.sizeof(INPUT))


def _key(vk: int, scan: int, flags: int) -> INPUT:
    event = INPUT()
    event.type = INPUT_KEYBOARD
    event.u.ki = KEYBDINPUT(vk, scan, flags, 0, OWN_INPUT)
    return event


def _mouse(flags: int) -> INPUT:
    event = INPUT()
    event.type = INPUT_MOUSE
    event.u.mi = MOUSEINPUT(0, 0, 0, flags, 0, USER_CLICK)
    return event


MOUSEEVENTF_MOVE = 0x1
MOUSEEVENTF_VIRTUALDESK = 0x4000
MOUSEEVENTF_ABSOLUTE = 0x8000


def move_mouse(x: int, y: int) -> None:
    """Moves the mouse as mouse input does, so Windows shows the pointer again after pen input hid it (moving it with
    SetCursorPos leaves it hidden). The move carries no user marker: the input watcher ignores it."""
    vx, vy, vw, vh = (user32.GetSystemMetrics(i) for i in (76, 77, 78, 79))
    event = INPUT()
    event.type = INPUT_MOUSE
    flags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
    event.u.mi = MOUSEINPUT(
        round((x - vx) * 65535 / max(1, vw - 1)), round((y - vy) * 65535 / max(1, vh - 1)), 0, flags, 0, 0
    )
    _send([event])
    user32.SetCursorPos(x, y)


def user_click(x: int, y: int, glide: float = 0.0) -> None:
    """Moves the real mouse to (x, y), gliding over `glide` seconds, and clicks there as the user would."""
    import time

    if glide > 0:
        x0, y0 = cursor()
        steps = max(2, int(glide * 60))
        for i in range(1, steps + 1):
            t = i / steps
            ease = t * t * (3 - 2 * t)
            move_mouse(round(x0 + (x - x0) * ease), round(y0 + (y - y0) * ease))
            time.sleep(glide / steps)
    move_mouse(x, y)
    time.sleep(0.03)
    _send([_mouse(MOUSEEVENTF_LEFTDOWN)])
    time.sleep(0.06)
    _send([_mouse(MOUSEEVENTF_LEFTUP)])


def tap_key(vk: int) -> None:
    _send([_key(vk, 0, 0), _key(vk, 0, KEYEVENTF_KEYUP)])


def type_text(text: str) -> None:
    """Types any Unicode text as characters; a newline is the Enter key."""
    events: list[INPUT] = []
    for char in text.replace("\r\n", "\n"):
        if char == "\n":
            events += [_key(VK_RETURN, 0, 0), _key(VK_RETURN, 0, KEYEVENTF_KEYUP)]
            continue
        data = char.encode("utf-16-le")
        for i in range(0, len(data), 2):
            unit = int.from_bytes(data[i : i + 2], "little")
            events += [_key(0, unit, KEYEVENTF_UNICODE), _key(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)]
    for start in range(0, len(events), 64):
        _send(events[start : start + 64])


# ─── capture ────────────────────────────────────────────────────────────────


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", w.DWORD),
        ("biWidth", w.LONG),
        ("biHeight", w.LONG),
        ("biPlanes", w.WORD),
        ("biBitCount", w.WORD),
        ("biCompression", w.DWORD),
        ("biSizeImage", w.DWORD),
        ("biXPelsPerMeter", w.LONG),
        ("biYPelsPerMeter", w.LONG),
        ("biClrUsed", w.DWORD),
        ("biClrImportant", w.DWORD),
    ]


PW_RENDERFULLCONTENT = 2

gdi32.CreateCompatibleDC.argtypes = [w.HDC]
gdi32.CreateCompatibleDC.restype = w.HDC
gdi32.CreateCompatibleBitmap.argtypes = [w.HDC, ctypes.c_int, ctypes.c_int]
gdi32.CreateCompatibleBitmap.restype = w.HBITMAP
gdi32.SelectObject.argtypes = [w.HDC, w.HGDIOBJ]
gdi32.SelectObject.restype = w.HGDIOBJ
gdi32.GetDIBits.argtypes = [
    w.HDC,
    w.HBITMAP,
    ctypes.c_uint,
    ctypes.c_uint,
    ctypes.c_void_p,
    ctypes.c_void_p,
    ctypes.c_uint,
]
gdi32.DeleteObject.argtypes = [w.HGDIOBJ]
gdi32.DeleteDC.argtypes = [w.HDC]


@dataclass(frozen=True, slots=True)
class Capture:
    """A window's pixels, top-down BGRA rows, with the window's screen origin."""

    left: int
    top: int
    width: int
    height: int
    bgra: bytes


def capture_window(hwnd: int) -> Capture:
    """The window as it is drawn, even when other windows cover it."""
    left, top, right, bottom = window_rect(hwnd)
    width, height = right - left, bottom - top
    window_dc = user32.GetWindowDC(hwnd)
    memory_dc = gdi32.CreateCompatibleDC(window_dc)
    bitmap = gdi32.CreateCompatibleBitmap(window_dc, width, height)
    old = gdi32.SelectObject(memory_dc, bitmap)
    try:
        user32.PrintWindow(hwnd, memory_dc, PW_RENDERFULLCONTENT)
        header = BITMAPINFOHEADER()
        header.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        header.biWidth = width
        header.biHeight = -height
        header.biPlanes = 1
        header.biBitCount = 32
        buffer = ctypes.create_string_buffer(width * height * 4)
        gdi32.GetDIBits(memory_dc, bitmap, 0, height, buffer, ctypes.byref(header), 0)
        return Capture(left, top, width, height, buffer.raw)
    finally:
        gdi32.SelectObject(memory_dc, old)
        gdi32.DeleteObject(bitmap)
        gdi32.DeleteDC(memory_dc)
        user32.ReleaseDC(hwnd, window_dc)


# ─── clipboard and work area ────────────────────────────────────────────────

CF_UNICODETEXT = 13
CF_DIB = 8
GMEM_MOVEABLE = 0x0002
SPI_GETWORKAREA = 0x0030
VK_V = 0x56

kernel32.GlobalAlloc.restype = w.HGLOBAL
kernel32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
kernel32.GlobalLock.restype = ctypes.c_void_p
kernel32.GlobalLock.argtypes = [w.HGLOBAL]
kernel32.GlobalUnlock.argtypes = [w.HGLOBAL]
user32.OpenClipboard.argtypes = [w.HWND]
user32.SetClipboardData.argtypes = [ctypes.c_uint, w.HANDLE]
user32.SetClipboardData.restype = w.HANDLE
user32.GetClipboardData.argtypes = [ctypes.c_uint]
user32.GetClipboardData.restype = w.HANDLE


def _open_clipboard() -> None:
    for _ in range(20):
        if user32.OpenClipboard(None):
            return
        import time

        time.sleep(0.05)
    raise OSError("The clipboard is held by another program")


def clipboard_text() -> str | None:
    """The clipboard's text, to put it back after a picture went through it."""
    _open_clipboard()
    try:
        handle = user32.GetClipboardData(CF_UNICODETEXT)
        if not handle:
            return None
        pointer = kernel32.GlobalLock(handle)
        try:
            return ctypes.wstring_at(pointer)
        finally:
            kernel32.GlobalUnlock(handle)
    finally:
        user32.CloseClipboard()


def _set_clipboard(fmt: int, data: bytes) -> None:
    _open_clipboard()
    try:
        user32.EmptyClipboard()
        handle = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
        pointer = kernel32.GlobalLock(handle)
        ctypes.memmove(pointer, data, len(data))
        kernel32.GlobalUnlock(handle)
        user32.SetClipboardData(fmt, handle)
    finally:
        user32.CloseClipboard()


def set_clipboard_dib(dib: bytes) -> None:
    _set_clipboard(CF_DIB, dib)


def set_clipboard_text(text: str) -> None:
    _set_clipboard(CF_UNICODETEXT, (text + "\0").encode("utf-16-le"))


def paste_keys() -> None:
    """Ctrl+V, marked as the driver's own keys."""
    _send(
        [_key(VK_CONTROL, 0, 0), _key(VK_V, 0, 0), _key(VK_V, 0, KEYEVENTF_KEYUP), _key(VK_CONTROL, 0, KEYEVENTF_KEYUP)]
    )


def work_area() -> tuple[int, int, int, int]:
    """The screen minus the taskbar, in physical pixels."""
    rect = w.RECT()
    user32.SystemParametersInfoW(SPI_GETWORKAREA, 0, ctypes.byref(rect), 0)
    return rect.left, rect.top, rect.right, rect.bottom
