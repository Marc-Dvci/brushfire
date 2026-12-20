"""Brushfire's driver against the real Microsoft Paint: it opens a Paint window, draws, and reads the pixels back.

It takes over the screen for about a minute (the pen stops if you touch the mouse or keyboard), so it runs only when
asked: `npm run live`, or BRUSHFIRE_LIVE=1 with pytest. Each test checks a behaviour of Paint 11 that the driver
depends on.
"""

from __future__ import annotations

import math
import os
import time
from collections.abc import Iterator
from typing import Any

import pytest

pytestmark = pytest.mark.skipif(
    os.environ.get("BRUSHFIRE_LIVE") != "1", reason="draws in Paint on screen: set BRUSHFIRE_LIVE=1"
)

W, H = 1000, 560
RGB = {
    "Black": (0, 0, 0),
    "White": (255, 255, 255),
    "Indigo": (63, 72, 204),
    "Gold": (255, 201, 14),
    "Red": (237, 28, 36),
}


@pytest.fixture(scope="module")
def paint() -> Iterator[Any]:
    from brushfire_paint import win32
    from brushfire_paint.paint import Paint, blank_canvas, launch
    from brushfire_paint.watch import InputWatch

    win32.make_dpi_aware()
    watch = InputWatch()
    watch.start()
    hwnd = launch(blank_canvas(W, H))
    win32.maximize(hwnd)
    p = Paint(hwnd, watch)
    time.sleep(1.0)
    p.front()
    p.index()
    p.locate((W, H))
    p.strict = False
    yield p
    p.close()
    watch.stop()


def near(pixel: tuple[int, int, int], color: str, tolerance: int = 40) -> bool:
    return all(abs(a - b) <= tolerance for a, b in zip(pixel, RGB[color], strict=True))


def ink(image: Any, box: tuple[int, int, int, int], color: str) -> int:
    """How many pixels in a box are close to a colour (for black, any dark pixel: small text is anti-aliased)."""
    crop = image.crop(box)
    if color == "Black":
        return sum(1 for px in crop.get_flattened_data() if max(px) < 140)
    return sum(1 for px in crop.get_flattened_data() if near(px, color))


def snap(p: Any) -> Any:
    p.end_text()
    p.commit()
    time.sleep(0.3)
    return p.snapshot()


def test_shapes_take_their_outline_fill_and_size(paint: Any) -> None:
    paint.shape("rect", 20, 20, 200, 100, outline="Indigo", fill="Gold", stroke=3)
    paint.shape("oval", 250, 20, 100, 100, outline=None, fill="Red")
    image = snap(paint)
    assert near(image.getpixel((120, 70)), "Gold")
    assert ink(image, (115, 16, 125, 26), "Indigo") >= 25  # a 3 px edge
    assert near(image.getpixel((300, 70)), "Red")


def test_lines_that_share_an_end_all_draw(paint: Any) -> None:
    # The commit waits for Paint to let go of the Line tool; otherwise every other line became a selection marquee.
    cx, cy, r = 470, 70, 50
    for k in range(5):
        a = -math.pi / 2 + k * 2 * math.pi / 5
        paint.line(cx, cy, cx + r * math.cos(a), cy + r * math.sin(a), color="Black", stroke=3)
    image = snap(paint)
    for k in range(5):
        a = -math.pi / 2 + k * 2 * math.pi / 5
        x, y = round(cx + 0.7 * r * math.cos(a)), round(cy + 0.7 * r * math.sin(a))
        assert ink(image, (x - 2, y - 2, x + 3, y + 3), "Black") > 0, f"radius {k}"


def test_pencil_marks_draw_in_one_stroke(paint: Any) -> None:
    for i in range(6):
        cx = 560 + i * 30
        paint.pencil([(cx - 6, 67), (cx, 73), (cx + 6, 67)], color="Black", stroke=3)
    image = snap(paint)
    for i in range(6):
        cx = 560 + i * 30
        assert ink(image, (cx - 7, 64, cx - 3, 70), "Black") > 0 and ink(image, (cx + 3, 64, cx + 7, 70), "Black") > 0


def test_text_prints_left_aligned_and_white_on_a_disc(paint: Any) -> None:
    paint.text(15, 150, 300, "Roast at 180 °C", size=14, color="Black")
    paint.shape("oval", 360, 150, 30, 30, outline=None, fill="Indigo")
    paint.text(369, 153, 40, "8", size=12, color="White", bold=True)
    image = snap(paint)
    assert ink(image, (20, 150, 170, 180), "Black") > 40
    assert ink(image, (365, 154, 386, 176), "White") > 6


def test_every_text_survives_a_commit_right_after_it(paint: Any) -> None:
    for i in range(10):
        paint.text(600, 140 + i * 30, 300, f"Line {i}", size=12, color="Black")
        paint.end_text()
        paint.commit()
    image = snap(paint)
    if os.environ.get("BRUSHFIRE_SHOTS"):
        image.save(os.path.join(os.environ["BRUSHFIRE_SHOTS"], "texts.png"))
    for i in range(10):
        assert ink(image, (600, 140 + i * 30, 700, 165 + i * 30), "Black") > 15, f"Line {i}"


def test_the_last_text_of_a_batch_shows_once_the_pen_hovers(paint: Any) -> None:
    # Paint drew a text box it had just closed only on its next pointer input: the last line of a repaint stayed
    # invisible until the mouse moved. `show` hovers the pen once.
    paint.shape("rect", 40, 462, 900, 88, outline="Light gray", fill=None, stroke=1)
    paint.text(60, 472, 600, "Carve & Serve", size=14, color="Black", bold=True)
    paint.text(60, 502, 700, "Serve soup, carve turkey at 5:00 PM, and plate dessert after.", size=12, color="Gray")
    paint.end_text()
    paint.commit()
    paint.show()
    time.sleep(0.3)
    image = paint.snapshot()
    assert ink(image, (56, 500, 760, 524), "Black") > 40  # grey text: dark enough to count


def test_the_bucket_pours_inside_its_outline(paint: Any) -> None:
    paint.shape("oval", 30, 250, 120, 120, outline="Black", fill=None, stroke=3)
    paint.bucket(90, 310, color="Gold")
    image = snap(paint)
    assert near(image.getpixel((90, 310)), "Gold")
    assert near(image.getpixel((200, 310)), "White")


def test_a_click_on_the_canvas_is_captured_while_brushfire_holds_it(paint: Any) -> None:
    from brushfire_paint import win32

    paint.watch.take_clicks()
    paint.watch.capture = paint.over_canvas
    x, y = paint.to_screen(400, 400)
    win32.user_click(x, y)
    time.sleep(0.3)
    paint.watch.capture = None
    clicks = paint.watch.take_clicks()
    assert [(c.x, c.y) for c in clicks] == [(x, y)]
    # Paint never saw it: the Select tool would have started a selection there.
    assert near(snap(paint).getpixel((400, 400)), "White")


def test_shapes_from_paints_gallery(paint: Any) -> None:
    paint.shape_named("Heart", 250, 250, 60, 60, outline=None, fill="Red")
    paint.shape_named("Five-point star", 330, 250, 60, 60, outline=None, fill="Gold")
    image = snap(paint)
    assert near(image.getpixel((280, 290)), "Red")
    assert near(image.getpixel((360, 285)), "Gold")


def test_a_field_takes_what_the_user_types_in_paints_text_box(paint: Any) -> None:
    import io
    import json

    from brushfire_paint import win32
    from brushfire_paint.server import Server

    out = io.StringIO()
    server = Server(out, lambda request: paint)
    server.paint = paint
    server.handle({"id": 1, "cmd": "type", "x": 420, "y": 300, "w": 300, "size": 14, "field": "name"})
    win32.type_text("Ada Lovelace\n")
    deadline = time.monotonic() + 5
    while '"typed"' not in out.getvalue() and time.monotonic() < deadline:
        time.sleep(0.05)
    server.stop_listening()
    events = [json.loads(line) for line in out.getvalue().splitlines() if '"event"' in line]
    assert events[-1] == {"event": "typed", "field": "name", "text": "Ada Lovelace"}
    assert ink(snap(paint), (420, 295, 560, 325), "Black") > 30
