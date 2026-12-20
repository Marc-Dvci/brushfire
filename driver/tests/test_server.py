from __future__ import annotations

import io
import json
import time
from typing import Any

import pytest
from standins import StandInWatch

from brushfire_paint import server as server_module
from brushfire_paint.ops import TextPlacement, run_op
from brushfire_paint.paint import DriverError, Tools, UserActive
from brushfire_paint.server import Server, serve
from brushfire_paint.watch import Click


class Recorder:
    """A canvas that writes down what it is asked to paint, and can be told to stop at the n-th op."""

    def __init__(self, stop_at: int | None = None) -> None:
        self.calls: list[tuple[str, Any]] = []
        self.stop_at = stop_at
        self._size = (800, 600)
        self.strict = True
        self.since = 0.0
        self.watch = StandInWatch()
        self.held = Tools()
        self.recovered = 0
        self.box_texts: list[str | None] = []

        class Stats:
            strokes = 3
            texts = 2

        self.stats = Stats()

    def _note(self, name: str, *args: Any, **kwargs: Any) -> None:
        if (
            self.stop_at is not None
            and len([c for c in self.calls if c[0] not in ("front", "end_text", "commit")]) == self.stop_at
        ):
            raise UserActive("The user moved the mouse or pressed a key")
        self.calls.append((name, (args, kwargs)))

    def shape(self, *a: Any, **k: Any) -> None:
        self._note("shape", *a, **k)

    def line(self, *a: Any, **k: Any) -> None:
        self._note("line", *a, **k)

    def text(self, *a: Any, **k: Any) -> None:
        self._note("text", *a, **k)

    def bucket(self, *a: Any, **k: Any) -> None:
        self._note("bucket", *a, **k)

    def pencil(self, *a: Any, **k: Any) -> None:
        self._note("pencil", *a, **k)

    def shape_named(self, *a: Any, **k: Any) -> None:
        self._note("shape_named", *a, **k)

    def picture(self, *a: Any, **k: Any) -> None:
        self._note("picture", *a, **k)

    def front(self) -> None:
        self.calls.append(("front", None))

    def end_text(self) -> None:
        self.calls.append(("end_text", None))

    def commit(self) -> None:
        self.calls.append(("commit", None))

    def show(self) -> None:
        self.calls.append(("show", None))

    def recover(self) -> None:
        self.recovered += 1

    def origin(self) -> tuple[int, int]:
        return (100, 200)

    def over_canvas(self, x: int, y: int) -> bool:
        return 0 <= x < 800 and 0 <= y < 600

    def to_canvas(self, x: int, y: int) -> tuple[int, int] | None:
        return (x, y) if self.over_canvas(x, y) else None

    def open_box_text(self) -> str | None:
        return self.box_texts.pop(0) if self.box_texts else None

    def snapshot(self) -> Any:
        from PIL import Image

        return Image.new("RGB", (4, 3), "white")


class TestOps:
    def test_every_op_kind_reaches_the_tool_that_paints_it(self) -> None:
        r = Recorder()
        ops: list[dict[str, Any]] = [
            {"kind": "rect", "x": 1, "y": 2, "w": 3, "h": 4, "outline": "Indigo", "stroke": 3},
            {"kind": "round", "x": 1, "y": 2, "w": 3, "h": 4, "fill": "White"},
            {"kind": "oval", "x": 1, "y": 2, "w": 3, "h": 4},
            {"kind": "line", "x1": 1, "y1": 2, "x2": 3, "y2": 4, "color": "Red", "stroke": 5},
            {"kind": "text", "x": 100, "y": 50, "w": 200, "text": "Hi", "size": 14, "color": "Black", "bold": True},
            {"kind": "fill", "x": 5, "y": 6, "color": "Gold"},
            {"kind": "pencil", "points": [[1, 2], [3, 4]], "color": "Gray", "stroke": 3},
            {"kind": "shape", "name": "Heart", "x": 1, "y": 2, "w": 30, "h": 30, "fill": "Red"},
            {"kind": "image", "file": "a.png", "x": 1, "y": 2, "w": 3, "h": 4},
        ]
        for op in ops:
            run_op(r, op)  # type: ignore[arg-type]
        assert [c[0] for c in r.calls] == [
            "shape",
            "shape",
            "shape",
            "line",
            "text",
            "bucket",
            "pencil",
            "shape_named",
            "picture",
        ]
        assert r.calls[0][1] == (("rect", 1, 2, 3, 4), {"outline": "Indigo", "fill": None, "stroke": 3})
        assert r.calls[6][1][1] == {"color": "Gray", "stroke": 3}
        # Text is tapped a few pixels up and left of where its line must start, as measured in Paint.
        (x, y, w, text), kwargs = r.calls[4][1]
        assert (x, y, w, text) == (95.0, 45.0, 205.0, "Hi")
        assert kwargs["bold"] is True and kwargs["size"] == 14

    @pytest.mark.parametrize(
        ("op", "message"),
        [
            ({"kind": "rect", "x": 1, "y": 2, "w": 3, "h": 4, "fill": "Mauve"}, "20 colours"),
            ({"kind": "shape", "name": "Dragon", "x": 1, "y": 2, "w": 3, "h": 4}, "no shape"),
            ({"kind": "spiral"}, "Unknown op"),
        ],
    )
    def test_bad_ops_are_refused(self, op: dict[str, Any], message: str) -> None:
        with pytest.raises(DriverError, match=message):
            run_op(Recorder(), op)  # type: ignore[arg-type]

    def test_text_placement_grows_with_the_size(self) -> None:
        p = TextPlacement()
        assert p.tap(100, 100, 10) == (95.0, 95.0)
        assert p.tap(100, 100, 36) == (95.0, 93.0)


def make_server(paint: Recorder | None = None) -> tuple[Server, io.StringIO, Recorder]:
    out = io.StringIO()
    r = paint or Recorder()
    return Server(out, lambda request: r, idle_poll=0.005), out, r  # type: ignore[arg-type, return-value]


class TestServer:
    def test_hello_unknown_and_paint_not_open(self) -> None:
        s, _, _ = make_server()
        assert s.handle({"id": 1, "cmd": "hello"})["result"]["protocol"] == 1
        assert s.handle({"id": 2, "cmd": "fly"})["error"]["code"] == "unknown_command"
        assert s.handle({"id": 3, "cmd": "draw", "ops": []})["error"]["code"] == "driver_error"

    def test_open_then_draw_paints_every_op_and_sets_the_last_shape_down(self) -> None:
        s, _, r = make_server()
        assert s.handle({"id": 1, "cmd": "open"})["result"] == {"width": 800, "height": 600}
        answer = s.handle(
            {"id": 2, "cmd": "draw", "strict": False, "ops": [{"kind": "fill", "x": 1, "y": 2, "color": "Gold"}] * 3}
        )
        assert answer["ok"] and answer["result"]["done"] == 3
        assert [c[0] for c in r.calls] == ["front", "bucket", "bucket", "bucket", "end_text", "commit"]
        assert r.strict is False
        # While Brushfire draws, clicks on the canvas are taken for the painted app.
        assert r.watch.capture == r.over_canvas

    def test_a_paused_draw_says_how_far_it_got_and_the_next_one_tidies_up_first(self) -> None:
        s, _, r = make_server(Recorder(stop_at=2))
        s.handle({"id": 1, "cmd": "open"})
        ops = [{"kind": "fill", "x": 1, "y": 2, "color": "Gold"}] * 4
        answer = s.handle({"id": 2, "cmd": "draw", "ops": ops})
        assert answer["error"] == {
            "code": "user_active",
            "message": "The user moved the mouse or pressed a key",
            "done": 2,
        }
        assert s.interrupted
        r.stop_at = None
        assert s.handle({"id": 3, "cmd": "draw", "ops": ops[2:]})["result"]["done"] == 2
        assert r.recovered == 1 and not s.interrupted

    def test_after_a_pause_paint_stays_behind_while_the_user_is_still_busy(self) -> None:
        s, _, r = make_server(Recorder(stop_at=0))
        s.handle({"id": 1, "cmd": "open"})
        ops = [{"kind": "fill", "x": 1, "y": 2, "color": "Gold"}]
        assert s.handle({"id": 2, "cmd": "draw", "ops": ops})["error"]["code"] == "user_active"
        r.stop_at = None
        r.watch.active = True
        r.calls.clear()
        answer = s.handle({"id": 3, "cmd": "draw", "ops": ops})
        assert answer["error"]["code"] == "user_active" and "done" not in answer["error"]
        assert r.calls == [] and s.interrupted  # Paint was not brought to the front
        r.watch.active = False
        assert s.handle({"id": 4, "cmd": "draw", "ops": ops})["result"]["done"] == 1
        assert r.calls[0] == ("front", None) and r.recovered == 1

    def test_where_tells_where_the_canvas_is_on_the_screen(self) -> None:
        s, _, _ = make_server()
        s.handle({"id": 1, "cmd": "open"})
        assert s.handle({"id": 2, "cmd": "where"})["result"] == {"x": 100, "y": 200, "width": 800, "height": 600}

    def test_typing_as_the_user_needs_an_open_text_box(self, monkeypatch: Any) -> None:
        from brushfire_paint import win32

        typed: list[str] = []
        monkeypatch.setattr(win32, "type_text", typed.append)
        s, _, r = make_server()
        s.handle({"id": 1, "cmd": "open"})
        assert s.handle({"id": 2, "cmd": "user_type", "text": "A"})["error"]["code"] == "driver_error"
        r.box_texts = [""]
        assert s.handle({"id": 3, "cmd": "user_type", "text": "A"})["result"] == {"typed": True}
        assert typed == ["A"]

    def test_snapshot_writes_the_canvas(self, tmp_path: Any, monkeypatch: Any) -> None:
        monkeypatch.setattr(server_module.time, "sleep", lambda s: None)
        s, _, _ = make_server()
        s.handle({"id": 1, "cmd": "open"})
        path = tmp_path / "shots" / "c.png"
        assert s.handle({"id": 2, "cmd": "snapshot", "path": str(path)})["result"]["width"] == 4
        assert path.exists()

    def test_listening_reports_canvas_clicks_including_those_made_while_drawing(self) -> None:
        s, out, r = make_server()
        s.handle({"id": 1, "cmd": "open"})
        r.watch.clicks.append(Click(10, 20, 10, 20, 0.0))  # captured during the last draw: kept
        r.watch.clicks.append(Click(5000, 20, 5000, 20, 0.0))  # off the canvas: not the app's
        assert s.handle({"id": 2, "cmd": "listen"})["result"] == {"listening": True}
        # The last text box is closed, the tool set down, then the pen hovers once so Paint shows that text.
        assert [c[0] for c in r.calls[-3:]] == ["end_text", "commit", "show"]
        deadline = time.monotonic() + 2
        while '"click"' not in out.getvalue() and time.monotonic() < deadline:
            time.sleep(0.01)
        s.handle({"id": 3, "cmd": "close"})
        events = [json.loads(line) for line in out.getvalue().splitlines()]
        assert events == [{"event": "click", "x": 10, "y": 20, "from": [10, 20]}]

    def test_typing_follows_the_box_and_ends_when_it_closes(self, monkeypatch: Any) -> None:
        s, out, r = make_server()
        s.handle({"id": 1, "cmd": "open"})
        r.box_texts = ["", "6", "6 k", "6 kg", None]
        assert s.handle({"id": 2, "cmd": "type", "x": 100, "y": 50, "w": 300, "size": 14, "field": "weight"})[
            "result"
        ] == {"typing": True}
        assert r.watch.capture is None  # the user's clicks go to Paint while typing
        deadline = time.monotonic() + 2
        while '"typed"' not in out.getvalue() and time.monotonic() < deadline:
            time.sleep(0.01)
        s.stop_listening()
        events = [json.loads(line) for line in out.getvalue().splitlines()]
        assert [e["event"] for e in events] == ["typing", "typing", "typing", "typed"]
        assert events[-1] == {"event": "typed", "field": "weight", "text": "6 kg"}

    def test_enter_ends_a_one_line_field(self, monkeypatch: Any) -> None:
        s, out, r = make_server()
        s.handle({"id": 1, "cmd": "open"})
        pressed: list[str] = []
        monkeypatch.setattr(server_module, "win32_backspace", lambda paint: pressed.append("back"))
        r.box_texts = ["Bob\r"]
        s.handle({"id": 2, "cmd": "type", "x": 100, "y": 50, "w": 300, "field": "name"})
        deadline = time.monotonic() + 2
        while '"typed"' not in out.getvalue() and time.monotonic() < deadline:
            time.sleep(0.01)
        s.stop_listening()
        assert json.loads(out.getvalue().splitlines()[-1]) == {"event": "typed", "field": "name", "text": "Bob"}
        assert pressed == ["back"]


def test_serve_reads_requests_until_quit() -> None:
    out = io.StringIO()
    stdin = io.StringIO('{"id": 1, "cmd": "hello"}\n\nnot json\n{"id": 2, "cmd": "quit"}\n{"id": 3, "cmd": "hello"}\n')
    serve(stdin, out, lambda request: Recorder())  # type: ignore[arg-type, return-value]
    answers = [json.loads(line) for line in out.getvalue().splitlines()]
    assert [a.get("id") for a in answers] == [1, None, 2]
    assert answers[1]["error"]["code"] == "bad_json"
    assert answers[2]["result"] == {"bye": True}
