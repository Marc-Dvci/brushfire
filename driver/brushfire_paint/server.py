"""Brushfire's driver as a process: JSON lines on stdin and stdout.

Brushfire's core (TypeScript, on OpenUI's runtime) sends what to paint; this process holds Paint. One request per
line, ``{"id": 1, "cmd": "draw", ...}``; one answer per request, ``{"id": 1, "ok": true, "result": {...}}`` or
``{"id": 1, "ok": false, "error": {"code": "user_active", "message": "...", "done": 12}}``. While Paint waits for the
user, events come without an id: ``{"event": "click", "x": 410, "y": 233}`` and ``{"event": "typed", ...}``.
"""

from __future__ import annotations

import json
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, TextIO

from . import __version__
from .ops import TextPlacement, run_op
from .paint import DriverError, Paint, UserActive

# Seconds without mouse or keyboard input before a paused draw takes Paint back.
IDLE_BEFORE_RESUMING = 2.0

Handler = Callable[[dict[str, Any]], dict[str, Any]]


class Server:
    """Reads requests, runs them on the Paint it holds, writes answers and events. One request at a time."""

    def __init__(self, out: TextIO, make_paint: Callable[[dict[str, Any]], Paint], idle_poll: float = 0.03) -> None:
        self.out = out
        self.make_paint = make_paint
        self.paint: Paint | None = None
        self.lock = threading.Lock()
        self.listening = False
        self.typing: dict[str, Any] | None = None
        self.idle_poll = idle_poll
        self.placement = TextPlacement()
        self._listener: threading.Thread | None = None
        # A draw that the user paused leaves Paint as it was at that moment; the next draw starts by tidying up.
        self.interrupted = False

    # ─── output ────────────────────────────────────────────────────────────

    def send(self, message: dict[str, Any]) -> None:
        with self.lock:
            self.out.write(json.dumps(message, ensure_ascii=False) + "\n")
            self.out.flush()

    # ─── requests ──────────────────────────────────────────────────────────

    def handle(self, request: dict[str, Any]) -> dict[str, Any]:
        rid = request.get("id")
        cmd = str(request.get("cmd", ""))
        handler = getattr(self, "cmd_" + cmd, None)
        if handler is None:
            return {"id": rid, "ok": False, "error": {"code": "unknown_command", "message": f"No command {cmd!r}"}}
        try:
            return {"id": rid, "ok": True, "result": handler(request)}
        except DriverError as error:
            body: dict[str, Any] = {"code": error.code, "message": str(error)}
            if error.done:
                body["done"] = error.done
            return {"id": rid, "ok": False, "error": body}

    def need_paint(self) -> Paint:
        if self.paint is None:
            raise DriverError("Paint is not open: send open first")
        return self.paint

    def cmd_hello(self, _: dict[str, Any]) -> dict[str, Any]:
        return {"version": __version__, "protocol": 1}

    def cmd_open(self, request: dict[str, Any]) -> dict[str, Any]:
        self.stop_listening()
        self.paint = self.make_paint(request)
        width, height = self.paint._size
        return {"width": width, "height": height}

    def cmd_draw(self, request: dict[str, Any]) -> dict[str, Any]:
        """Paints ops in order. Stops at the first op the user interrupts; `done` says how many were painted."""
        paint = self.need_paint()
        self.stop_listening()
        paint.strict = bool(request.get("strict", True))
        paint.since = time.monotonic()
        paint.watch.capture = paint.over_canvas
        ops = list(request.get("ops") or [])
        started = time.monotonic()
        done = 0
        try:
            if self.interrupted:
                # After a pause, Paint comes back to the front only once the user has left mouse and keyboard alone
                # for a moment; until then it stays behind whatever they are using.
                if paint.watch.user_active_since(time.monotonic() - IDLE_BEFORE_RESUMING, moves=True):
                    raise UserActive("The user is still using the computer")
                paint.front()
                paint.recover()
                self.interrupted = False
            else:
                paint.front()
            for op in ops:
                run_op(paint, op, self.placement)
                done += 1
            paint.end_text()
            paint.commit()
        except DriverError as error:
            error.done = done
            self.interrupted = True
            raise
        return {
            "done": done,
            "seconds": round(time.monotonic() - started, 3),
            "strokes": paint.stats.strokes,
            "texts": paint.stats.texts,
        }

    def cmd_snapshot(self, request: dict[str, Any]) -> dict[str, Any]:
        paint = self.need_paint()
        # Paint shows the last shape set down a moment after the tool changes, and a closed text box only after input.
        paint.show()
        time.sleep(0.25)
        image = paint.snapshot()
        path = Path(str(request["path"]))
        path.parent.mkdir(parents=True, exist_ok=True)
        image.save(path)
        return {"path": str(path), "width": image.width, "height": image.height}

    def cmd_listen(self, _: dict[str, Any]) -> dict[str, Any]:
        """Hands the canvas to the user: Paint holds the Select tool, so a click marks nothing, and clicks come back."""
        paint = self.need_paint()
        paint.end_text()
        paint.commit()
        paint.show()
        # Clicks on the canvas made while Brushfire was drawing were captured for the painted app: they are kept.
        paint.watch.capture = paint.over_canvas
        self.listening = True
        if self._listener is None or not self._listener.is_alive():
            self._listener = threading.Thread(target=self._listen, name="clicks", daemon=True)
            self._listener.start()
        return {"listening": True}

    def cmd_type(self, request: dict[str, Any]) -> dict[str, Any]:
        """Opens Paint's own text box where a field is painted, for the user to type in; `typed` comes back."""
        paint = self.need_paint()
        self.stop_listening()
        # While the user types, every click goes to Paint: a click away from the box is how typing ends.
        paint.watch.capture = None
        paint.strict = False
        paint.since = time.monotonic()
        x, y = self.placement.tap(float(request["x"]), float(request["y"]), int(request.get("size", 14)))
        paint.text(x, y, float(request.get("w", 300)), "", size=int(request.get("size", 14)), color="Black")
        self.typing = {"field": request.get("field"), "text": "", "multiline": bool(request.get("multiline", False))}
        self.listening = True
        if self._listener is None or not self._listener.is_alive():
            self._listener = threading.Thread(target=self._listen, name="clicks", daemon=True)
            self._listener.start()
        return {"typing": True}

    def cmd_where(self, _: dict[str, Any]) -> dict[str, Any]:
        """Where Paint shows the canvas on the screen, in physical pixels."""
        paint = self.need_paint()
        x, y = paint.origin()
        width, height = paint._size
        return {"x": x, "y": y, "width": width, "height": height}

    def cmd_user_click(self, request: dict[str, Any]) -> dict[str, Any]:
        """Moves the real mouse to a canvas point and clicks there, as the user would (the demo and the film use it).
        The click comes back as an event like any other."""
        from . import win32

        paint = self.need_paint()
        x, y = paint.to_screen(float(request["x"]), float(request["y"]))
        win32.user_click(x, y, glide=float(request.get("glide", 0.6)))
        return {"clicked": [x, y]}

    def cmd_user_type(self, request: dict[str, Any]) -> dict[str, Any]:
        """Types text as the user would, in the text box Paint has open (the demo and the film use it)."""
        from . import win32

        paint = self.need_paint()
        if paint.open_box_text() is None:
            raise DriverError("No text box is open to type in")
        win32.type_text(str(request.get("text", "")))
        return {"typed": True}

    def cmd_close(self, _: dict[str, Any]) -> dict[str, Any]:
        self.stop_listening()
        return {"closed": True}

    def stop_listening(self) -> None:
        self.listening = False
        if self._listener is not None:
            self._listener.join(timeout=1)
            self._listener = None

    # ─── events ────────────────────────────────────────────────────────────

    def _listen(self) -> None:
        paint = self.paint
        if paint is None:
            return
        # This thread reads Paint's text box through UI Automation, which needs COM set up on the thread that uses it.
        import uiautomation as auto

        with auto.UIAutomationInitializerInThread():
            while self.listening:
                try:
                    if self.typing is not None:
                        self._follow_typing(paint)
                    for click in paint.watch.take_clicks():
                        point = paint.to_canvas(click.x, click.y)
                        start = paint.to_canvas(click.down_x, click.down_y)
                        if point is not None and self.typing is None:
                            self.send(
                                {"event": "click", "x": point[0], "y": point[1], "from": list(start) if start else None}
                            )
                except Exception as error:  # a failed read is retried: the thread must outlive it
                    print(f"brushfire listener: {error!r}", file=sys.stderr, flush=True)
                time.sleep(self.idle_poll)

    def _follow_typing(self, paint: Paint) -> None:
        typing = self.typing
        assert typing is not None
        text = paint.open_box_text()
        if text is not None:
            if not typing["multiline"] and "\r" in text:
                # Enter ends a one-line field: the line break is taken out and the box is closed.
                typing["text"] = text.split("\r")[0]
                win32_backspace(paint)
                paint.end_text()
                self._typed(paint)
                return
            if text != typing["text"]:
                typing["text"] = text
                self.send({"event": "typing", "field": typing["field"], "text": text})
            return
        # The box closed: the user clicked away from it.
        self._typed(paint)

    def _typed(self, paint: Paint) -> None:
        typing = self.typing
        assert typing is not None
        self.typing = None
        paint.held.tool = "Text"
        paint.watch.take_clicks()
        self.send({"event": "typed", "field": typing["field"], "text": typing["text"].replace("\r", "\n")})


def win32_backspace(paint: Paint) -> None:
    from . import win32

    if paint.ours(win32.foreground()):
        win32.tap_key(win32.VK_BACK)


def serve(stdin: TextIO, stdout: TextIO, make_paint: Callable[[dict[str, Any]], Paint]) -> None:
    server = Server(stdout, make_paint)
    for raw in stdin:
        raw = raw.strip()
        if not raw:
            continue
        try:
            request = json.loads(raw)
        except json.JSONDecodeError as error:
            server.send({"id": None, "ok": False, "error": {"code": "bad_json", "message": str(error)}})
            continue
        if request.get("cmd") == "quit":
            server.send({"id": request.get("id"), "ok": True, "result": {"bye": True}})
            break
        server.send(server.handle(request))
    server.stop_listening()


def main() -> None:  # pragma: no cover - wires real Paint; exercised by the live suite
    from . import win32
    from .paint import blank_canvas, launch
    from .watch import InputWatch

    # The core writes UTF-8; Windows would read a pipe in the ANSI code page ("°" would arrive as "Â°").
    sys.stdin.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    win32.make_dpi_aware()
    watch = InputWatch()
    watch.start()

    def make_paint(request: dict[str, Any]) -> Paint:
        left, top, right, bottom = win32.work_area()
        # Paint's ribbon, status bar and frame take about 300 px of height and 30 px of width at 100 % zoom.
        width = int(request.get("width") or min(2400, right - left - 360))
        height = int(request.get("height") or (bottom - top - 440))
        hwnd = launch(blank_canvas(width, height))
        win32.maximize(hwnd)
        paint = Paint(hwnd, watch, pace=float(request.get("pace", 1.0)))
        time.sleep(1.0)
        paint.front()
        paint.index()
        paint.locate((width, height))
        return paint

    serve(sys.stdin, sys.stdout, make_paint)


if __name__ == "__main__":  # pragma: no cover
    main()
