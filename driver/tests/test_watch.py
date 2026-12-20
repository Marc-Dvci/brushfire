from __future__ import annotations

import ctypes
from typing import Any

from brushfire_paint import win32
from brushfire_paint.watch import (
    KBDLLHOOKSTRUCT,
    LLMHF_INJECTED,
    MSLLHOOKSTRUCT,
    WM_LBUTTONDOWN,
    WM_LBUTTONUP,
    WM_MOUSEMOVE,
    InputWatch,
)


def mouse(watch: InputWatch, message: int, x: int, y: int, flags: int = 0, extra: int = 0) -> int:
    event = MSLLHOOKSTRUCT()
    event.pt.x, event.pt.y, event.flags, event.dwExtraInfo = x, y, flags, extra
    return watch._on_mouse(0, message, ctypes.addressof(event))


def key(watch: InputWatch, flags: int = 0, extra: int = 0) -> int:
    event = KBDLLHOOKSTRUCT()
    event.vkCode, event.flags, event.dwExtraInfo = 0x41, flags, extra
    return watch._on_key(0, 0x100, ctypes.addressof(event))


class TestClicks:
    def test_a_users_click_is_recorded_and_passed_on(self) -> None:
        w = InputWatch()
        assert mouse(w, WM_LBUTTONDOWN, 10, 20) != 1
        mouse(w, WM_LBUTTONUP, 12, 22)
        [click] = w.take_clicks()
        assert (click.x, click.y, click.down_x, click.down_y) == (12, 22, 10, 20)
        assert w.user_active_since(0, moves=False)

    def test_a_click_on_the_canvas_is_captured_paint_never_sees_it_and_the_pen_goes_on(self) -> None:
        w = InputWatch()
        w.capture = lambda x, y: x < 100
        assert mouse(w, WM_LBUTTONDOWN, 50, 50) == 1
        assert mouse(w, WM_LBUTTONUP, 60, 50) == 1
        assert [(c.x, c.down_x) for c in w.take_clicks()] == [(60, 50)]
        assert not w.user_active_since(0, moves=False)
        # Off the canvas the click goes through, and pauses the pen.
        assert mouse(w, WM_LBUTTONDOWN, 500, 50) != 1
        assert w.user_active_since(0, moves=False)

    def test_a_capture_test_that_fails_lets_the_click_through(self) -> None:
        w = InputWatch()

        def broken(x: int, y: int) -> bool:
            raise RuntimeError("window gone")

        w.capture = broken
        assert mouse(w, WM_LBUTTONDOWN, 50, 50) != 1

    def test_the_pen_is_ignored_but_a_marked_user_click_counts(self) -> None:
        w = InputWatch()
        mouse(w, WM_LBUTTONDOWN, 1, 1, flags=LLMHF_INJECTED)
        mouse(w, WM_LBUTTONUP, 1, 1, flags=LLMHF_INJECTED)
        assert w.take_clicks() == []
        mouse(w, WM_LBUTTONDOWN, 1, 1, flags=LLMHF_INJECTED, extra=win32.USER_CLICK)
        mouse(w, WM_LBUTTONUP, 1, 1, flags=LLMHF_INJECTED, extra=win32.USER_CLICK)
        assert len(w.take_clicks()) == 1

    def test_moves_count_only_when_asked(self) -> None:
        w = InputWatch()
        mouse(w, WM_MOUSEMOVE, 5, 5)
        assert w.user_active_since(0, moves=True)
        assert not w.user_active_since(0, moves=False)


def test_keys_count_unless_they_are_the_drivers_own() -> None:
    w = InputWatch()
    key(w, extra=win32.OWN_INPUT)
    assert not w.user_active_since(0)
    key(w)
    assert w.user_active_since(0)


class TestKeysAndClicksSent:
    def test_text_is_typed_as_unicode_characters_and_enter(self, screen: Any) -> None:
        win32.type_text("é\n😀")
        sent = screen["sent"]
        kinds = [(e.u.ki.wVk, e.u.ki.wScan, e.u.ki.dwFlags & win32.KEYEVENTF_KEYUP) for e in sent]
        assert kinds[0] == (0, 0xE9, 0)
        assert (win32.VK_RETURN, 0, 0) in kinds
        # A character beyond the basic plane goes as its two UTF-16 halves.
        assert [k[1] for k in kinds[-4:]] == [0xD83D, 0xD83D, 0xDE00, 0xDE00]
        assert all(e.u.ki.dwExtraInfo == win32.OWN_INPUT for e in sent)

    def test_a_user_click_carries_its_marker(self, screen: Any, monkeypatch: Any) -> None:
        moved: list[tuple[int, int]] = []
        monkeypatch.setattr(
            win32,
            "user32",
            type(
                "U",
                (),
                {
                    "SetCursorPos": staticmethod(lambda x, y: moved.append((x, y))),
                    "GetCursorPos": staticmethod(lambda p: 1),
                    "GetSystemMetrics": staticmethod(lambda i: {76: 0, 77: 0, 78: 2560, 79: 1440}[i]),
                },
            )(),
        )
        monkeypatch.setattr("time.sleep", lambda s: None)
        win32.user_click(300, 400, glide=0.1)
        assert moved[-1] == (300, 400) and len(moved) > 2
        sent = screen["sent"]
        # The glide is real mouse moves (Windows shows the pointer for those), unmarked, so the watcher ignores them.
        moves = [e for e in sent if e.u.mi.dwFlags & win32.MOUSEEVENTF_MOVE]
        assert len(moves) > 2 and all(e.u.mi.dwExtraInfo == 0 for e in moves)
        assert moves[-1].u.mi.dx == round(300 * 65535 / 2559) and moves[-1].u.mi.dy == round(400 * 65535 / 1439)
        clicks = [e for e in sent if not e.u.mi.dwFlags & win32.MOUSEEVENTF_MOVE]
        assert [e.u.mi.dwFlags for e in clicks] == [win32.MOUSEEVENTF_LEFTDOWN, win32.MOUSEEVENTF_LEFTUP]
        assert all(e.u.mi.dwExtraInfo == win32.USER_CLICK for e in clicks)
