from __future__ import annotations

from typing import Any

import pytest
from standins import StandInApp, standin_paint

from brushfire_paint import paint as paint_module
from brushfire_paint.paint import EDGE, DriverError, OffCanvas, PaintGone, Rect, UserActive, retry, wait_until


class TestShow:
    def test_a_pen_hover_near_the_corner_makes_paint_show_its_last_text(self, paint: Any, monkeypatch: Any) -> None:
        monkeypatch.setattr("time.sleep", lambda s: None)
        paint.show()
        width, height = paint._size
        corner = paint.to_screen(width - 3 * EDGE, height - 3 * EDGE)
        # A hover and a leave: the pen never touches the canvas.
        assert paint.pen.events == [("hover", *corner), ("leave", *corner)]


class TestTools:
    def test_picking_a_tool_twice_costs_nothing(self, paint: Any, app: StandInApp) -> None:
        paint.tool("Line")
        paint.tool("Line")
        assert app.invoked == ["tool:Line"]

    def test_commit_waits_until_paint_lets_go_of_the_old_tool(self, screen: Any) -> None:
        # Paint reads the Line tool as picked for a few reads after Select: the commit waits instead of returning.
        app = StandInApp(select_lag=4)
        p = standin_paint(app)
        p.tool("Line")
        p.commit()
        assert app.toggle_state("Line") == 0
        assert app.invoked.count("select") == 1
        # The next "pick Line" really picks it, so the next drag draws a line, not a selection marquee.
        p.tool("Line")
        assert app.tool == "Line"

    def test_commit_asks_again_then_gives_up(self, screen: Any) -> None:
        app = StandInApp(select_lag=10**9)
        p = standin_paint(app)
        p.tool("Rectangle")
        with pytest.raises(DriverError, match="did not let go"):
            p.commit()
        assert app.invoked.count("select") == 3

    def test_every_shape_tool_shares_one_size_and_the_pencil_has_its_own(self, paint: Any, monkeypatch: Any) -> None:
        chosen: list[str] = []
        monkeypatch.setattr(paint, "_choose", lambda button, wanted: chosen.append(wanted))
        paint.tool("Line")
        paint.size(3)
        paint.commit()
        paint.tool("Text")
        paint.tool("Rectangle")
        paint.size(3)  # kept by Paint across Text and Select: not chosen again
        paint.size(4)  # 3 and 5 are as near: the thinner wins, which is already held
        paint.size(7)
        assert chosen == ["3px", "8px"]
        paint.tool("Pencil")
        paint.size(3)
        assert paint._controls["slider:Size"].value == 3
        assert chosen == ["3px", "8px"]

    def test_gallery_shapes_use_the_shape_size(self, paint: Any, monkeypatch: Any) -> None:
        chosen: list[str] = []
        monkeypatch.setattr(paint, "_choose", lambda button, wanted: chosen.append(wanted))
        paint.tool("Heart")
        paint.size(1)
        assert chosen == ["1px"]

    def test_colour_two_is_set_through_its_slot_and_colour_one_is_selected_again(
        self, paint: Any, app: StandInApp
    ) -> None:
        paint.color("Indigo", 2)
        assert (app.color1, app.color2, app.slot) == ("Black", "Indigo", 1)
        paint.color("Red")
        assert app.color1 == "Red"
        paint.color("Red")
        assert paint.stats.color_changes == 2
        with pytest.raises(DriverError, match="20 colours"):
            paint.color("Mauve")

    def test_a_missing_control_is_named(self, paint: Any) -> None:
        with pytest.raises(DriverError, match="'Zoom'"):
            paint.control("button:Zoom")


class TestPen:
    def test_a_stroke_goes_through_screen_points_and_lifts_the_pen(self, paint: Any) -> None:
        paint.stroke([(10, 20), (30, 40)])
        assert paint.pen.events == [
            ("hover", 110, 220),
            ("down", 110, 220),
            ("move", 130, 240),
            ("up", 130, 240),
            ("leave", 130, 240),
        ]
        assert paint.stats.strokes == 1

    def test_a_stroke_never_starts_on_the_canvas_edge(self, paint: Any) -> None:
        with pytest.raises(OffCanvas):
            paint.stroke([(EDGE - 1, 50), (60, 60)])
        assert paint.pen.events == []

    def test_the_user_stops_the_pen(self, paint: Any) -> None:
        paint.watch.active = True
        with pytest.raises(UserActive):
            paint.tap(50, 50)
        assert paint.pen.events == []

    def test_another_window_in_front_or_on_top_stops_the_pen(self, paint: Any, screen: Any) -> None:
        screen["front"] = 1
        with pytest.raises(UserActive, match="in front"):
            paint.tap(50, 50)
        screen["front"] = 4242
        screen["under"] = 7
        with pytest.raises(UserActive, match="covers"):
            paint.tap(50, 50)
        assert paint.pen.events == []

    def test_a_closed_paint_is_reported(self, paint: Any, screen: Any) -> None:
        screen["alive"] = False
        with pytest.raises(PaintGone):
            paint.tap(50, 50)

    def test_canvas_and_screen_points(self, paint: Any, screen: Any) -> None:
        assert paint.to_screen(5, 6) == (105, 206)
        assert paint.to_canvas(105, 206) == (5, 6)
        assert paint.to_canvas(99, 206) is None
        assert paint.over_canvas(150, 250)
        screen["under"] = 9
        assert not paint.over_canvas(150, 250)

    def test_drag_and_tap(self, paint: Any) -> None:
        paint.drag(10, 10, 70, 10, steps=3)
        moves = [e for e in paint.pen.events if e[0] == "move"]
        assert moves[-1] == ("move", 170, 210)
        assert [e[1] for e in moves] == [110, 130, 150, 170, 170]


class TestShapes:
    def test_a_rectangle_is_picked_styled_drawn_and_set_down(
        self, paint: Any, app: StandInApp, monkeypatch: Any
    ) -> None:
        chosen: list[tuple[str, str]] = []
        monkeypatch.setattr(paint, "_choose", lambda button, wanted: chosen.append((button, wanted)))
        paint.shape("rect", 20, 30, 100, 50, outline="Indigo", fill="White", stroke=3)
        assert chosen == [("Shape outline", "Solid outline"), ("Shape fill", "Solid fill"), ("Size", "3px")]
        assert (app.color1, app.color2) == ("Indigo", "White")
        assert app.tool == "Select"
        paint.shape("rect", 20, 30, 100, 50, outline=None, fill="White")
        assert chosen[-1] == ("Shape outline", "No outline")

    def test_lines_pencil_and_bucket(self, paint: Any, app: StandInApp, monkeypatch: Any) -> None:
        monkeypatch.setattr(paint, "_choose", lambda button, wanted: None)
        paint.line(10, 10, 60, 10, color="Red", stroke=1)
        paint.pencil([(10, 20), (20, 30), (30, 20)], color="Gray", stroke=3)
        assert app.tool == "Pencil" and paint._controls["slider:Size"].value == 3
        paint.bucket(40, 40, color="Turquoise")
        assert app.tool == "Fill" and app.color1 == "Turquoise"

    def test_a_dropdown_choice_is_made_again_when_paint_drops_it(self, paint: Any, monkeypatch: Any) -> None:
        tries: list[str] = []

        def once(button: str, wanted: str) -> None:
            tries.append(wanted)
            if len(tries) < 3:
                raise DriverError("dropped")

        monkeypatch.setattr(paint, "_choose_once", once)
        monkeypatch.setattr(paint_module.time, "sleep", lambda s: None)
        paint._choose("Size", "5px")
        assert tries == ["5px"] * 3
        tries.clear()
        monkeypatch.setattr(paint, "_choose_once", lambda b, w: (_ for _ in ()).throw(DriverError("never")))
        with pytest.raises(DriverError, match="never"):
            paint._choose("Size", "5px")


class TestText:
    def test_closing_a_box_taps_far_from_it_and_waits_for_it_to_close(self, paint: Any, monkeypatch: Any) -> None:
        taps: list[tuple[float, float]] = []
        monkeypatch.setattr(paint, "tap", lambda x, y: taps.append((x, y)))
        monkeypatch.setattr(paint, "open_box_text", lambda: None)
        paint.held.tool = "Text*"
        paint._open_box = Rect(0, 500, 300, 560)  # near the bottom-left corner
        paint.end_text()
        assert taps == [(800 - EDGE - 2, 600 - EDGE - 2)]
        assert paint.held.tool == "Text"
        paint.end_text()  # nothing open: nothing to do
        assert len(taps) == 1

    def test_a_box_that_stays_open_is_set_down_by_picking_another_tool(
        self, paint: Any, app: StandInApp, monkeypatch: Any
    ) -> None:
        monkeypatch.setattr(paint, "tap", lambda x, y: None)
        monkeypatch.setattr(paint, "open_box_text", lambda: "")
        paint.tool("Text")
        paint.held.tool = "Text*"
        paint.end_text()
        assert app.tool == "Select"

    def test_recovering_takes_back_half_typed_text_and_forgets_the_tools(
        self, paint: Any, app: StandInApp, monkeypatch: Any
    ) -> None:
        texts = iter(["Roast ti", None, None, None])
        monkeypatch.setattr(paint, "open_box_text", lambda: next(texts, None))
        monkeypatch.setattr(paint, "tap", lambda x, y: None)

        class Box:
            BoundingRectangle = paint_module.Rect(140, 240, 300, 270)

        monkeypatch.setattr(paint_module.auto, "GetFocusedControl", lambda: Box())
        monkeypatch.setattr(paint_module, "_rect", lambda c: Rect(140, 240, 300, 270))
        paint.held.color1 = "Red"
        paint.tool("Text")
        paint.recover()
        assert "undo" in app.invoked
        assert paint.held.color1 == "" and paint.held.tool == ""

    def test_recovering_with_nothing_open_only_forgets(self, paint: Any, app: StandInApp, monkeypatch: Any) -> None:
        monkeypatch.setattr(paint, "open_box_text", lambda: None)
        paint.held.shape_size = 3
        paint.recover()
        assert paint.held.shape_size == 0 and "undo" not in app.invoked


def test_wait_until_and_retry() -> None:
    calls = iter([False, False, True])
    assert wait_until(lambda: next(calls), 1.0, 0.001)
    assert not wait_until(lambda: False, 0.01, 0.001)
    attempts: list[int] = []

    def flaky() -> str:
        attempts.append(1)
        if len(attempts) < 3:
            raise LookupError
        return "ok"

    assert retry(flaky, tries=5, delay=0) == "ok"
    with pytest.raises(LookupError):
        retry(lambda: (_ for _ in ()).throw(LookupError()), tries=2, delay=0)
