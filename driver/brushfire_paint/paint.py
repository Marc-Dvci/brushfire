"""Microsoft Paint, held by its own tools.

Paint's canvas is a WinUI surface that ignores window messages, so strokes go in as an injected pen at screen
positions. Everything else is UI Automation: the tool buttons, the 20 palette swatches, the stroke size, the shape
outline and fill menus, the text toolbar and the canvas rectangle. Every position here is a canvas pixel; at 100 %
zoom a canvas pixel is a screen pixel, offset by where Paint shows the canvas.

Before each stroke the driver checks that the user has not touched the mouse or keyboard, that Paint is in front,
and that the point is over Paint's canvas. Otherwise it stops with ``UserActive`` and draws nothing more.
"""

from __future__ import annotations

import os
import subprocess
import tempfile
import time
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import uiautomation as auto
from PIL import Image

from . import win32
from .watch import InputWatch

# Paint's palette, by the names Paint gives its swatches (Windows 11 Paint 11.2609).
PALETTE: dict[str, tuple[int, int, int]] = {
    "Black": (0, 0, 0),
    "Gray": (127, 127, 127),
    "Dark red": (136, 0, 21),
    "Red": (237, 28, 36),
    "Orange": (255, 127, 39),
    "Yellow": (255, 242, 0),
    "Green": (34, 177, 76),
    "Turquoise": (0, 162, 232),
    "Indigo": (63, 72, 204),
    "Purple": (163, 73, 164),
    "White": (255, 255, 255),
    "Light gray": (195, 195, 195),
    "Brown": (185, 122, 87),
    "Rose": (255, 174, 201),
    "Gold": (255, 201, 14),
    "Light yellow": (239, 228, 176),
    "Lime": (181, 230, 29),
    "Light turquoise": (153, 217, 234),
    "Blue-gray": (112, 146, 190),
    "Lavender": (200, 191, 231),
}

SHAPE_TOOLS = {"rect": "Rectangle", "round": "Rounded rectangle", "oval": "Oval", "line": "Line"}
# Paint's other shapes, by their names in the Shapes gallery.
GALLERY = frozenset(
    {
        "Heart",
        "Five-point star",
        "Four-point star",
        "Six-point star",
        "Lightning",
        "Right arrow",
        "Left arrow",
        "Up arrow",
        "Down arrow",
        "Triangle",
        "Right triangle",
        "Diamond",
        "Pentagon",
        "Hexagon",
        "Cloud callout",
        "Oval callout",
        "Rounded rectangular callout",
    }
)
TEXT_SIZES = (8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72)
SHAPE_SIZES = (1, 3, 5, 8)
# Paint keeps resize handles just outside the canvas: a stroke that starts there resizes the picture.
EDGE = 6
PAINT_EXE = Path(os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\WindowsApps\mspaint.exe"))


class DriverError(RuntimeError):
    code = "driver_error"
    # How many ops of a draw were painted before it stopped.
    done = 0


class UserActive(DriverError):
    """The user moved the mouse, pressed a key or brought another window forward: stop drawing."""

    code = "user_active"


class PaintGone(DriverError):
    code = "paint_gone"


class OffCanvas(DriverError):
    code = "off_canvas"


@dataclass(slots=True)
class Rect:
    left: int
    top: int
    right: int
    bottom: int

    @property
    def width(self) -> int:
        return self.right - self.left

    @property
    def height(self) -> int:
        return self.bottom - self.top

    def contains(self, x: int, y: int) -> bool:
        return self.left <= x < self.right and self.top <= y < self.bottom


def _rect(control: Any) -> Rect:
    r = control.BoundingRectangle
    return Rect(r.left, r.top, r.right, r.bottom)


@dataclass(slots=True)
class Tools:
    """What Paint currently holds, so a step that changes nothing costs nothing."""

    tool: str = ""
    color1: str = ""
    color2: str = ""
    # Every shape tool (lines included) shares one stroke size, which Paint keeps while other tools are picked; the
    # pencil has a size of its own.
    shape_size: int = 0
    pen_size: int = 0
    outline: str = ""
    fill: str = ""
    text: tuple[Any, ...] = ()


@dataclass(slots=True)
class Stats:
    strokes: int = 0
    texts: int = 0
    tool_changes: int = 0
    color_changes: int = 0
    seconds: float = 0.0
    timeline: list[dict[str, Any]] = field(default_factory=list)


def blank_canvas(width: int, height: int, folder: Path | None = None) -> Path:
    folder = folder or Path(tempfile.mkdtemp(prefix="brushfire-"))
    path = folder / "brushfire.png"
    Image.new("RGB", (width, height), "white").save(path)
    return path


def find_window(title_part: str) -> int:
    for hwnd in win32.top_windows():
        if (
            win32.is_visible(hwnd)
            and win32.class_name(hwnd) == "MSPaintApp"
            and title_part in win32.window_title(hwnd)
            and win32.process_name(win32.process_id(hwnd)).lower() == "mspaint.exe"
        ):
            return hwnd
    return 0


def paint_windows() -> set[int]:
    return {
        hwnd
        for hwnd in win32.top_windows()
        if win32.class_name(hwnd) == "MSPaintApp"
        and win32.process_name(win32.process_id(hwnd)).lower() == "mspaint.exe"
    }


def launch(path: Path, timeout: float = 20.0) -> int:
    """Opens the picture in a new Paint window and returns that window (never one that was already open)."""
    if not PAINT_EXE.exists():
        raise PaintGone("Microsoft Paint is not installed (looked for the mspaint.exe app alias)")
    before = paint_windows()
    subprocess.Popen([str(PAINT_EXE), str(path)])
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        for hwnd in paint_windows() - before:
            if win32.is_visible(hwnd) and path.name in win32.window_title(hwnd):
                return hwnd
        time.sleep(0.2)
    raise PaintGone("Paint did not open the canvas")


class Paint:
    """One Paint window and the pen that draws in it."""

    def __init__(self, hwnd: int, watch: InputWatch, *, pace: float = 1.0) -> None:
        self.hwnd = hwnd
        self.pid = win32.process_id(hwnd)
        self.watch = watch
        self.pen = win32.Pen()
        self.window: Any = auto.ControlFromHandle(hwnd)
        self.held = Tools()
        self.stats = Stats()
        self.pace = pace  # 1.0 = as fast as Paint follows; >1 slows the pen for a film
        # Drawing stops on the user's input after this moment. Mouse moves count only when `strict`: the pen and the
        # mouse are separate pointers, so a moving mouse does not spoil a stroke, but a click or a key would.
        self.since = time.monotonic()
        self.strict = True
        self._controls: dict[str, Any] = {}
        self._bar: dict[str, Any] = {}
        self._open_box = Rect(0, 0, 0, 0)
        self._canvas_control: Any = None
        self._origin: tuple[int, int] | None = None
        self._size: tuple[int, int] = (0, 0)
        self._started = time.monotonic()

    # ─── window ────────────────────────────────────────────────────────────

    def over_canvas(self, sx: int, sy: int) -> bool:
        """Whether a screen point is on the canvas, with this Paint window showing it there."""
        return self._origin is not None and self.to_canvas(sx, sy) is not None and self.ours(win32.root_at(sx, sy))

    def recover(self) -> None:
        """After a pause: closes a text box left open (taking back any text typed in it) and forgets what Paint
        was holding, so every tool, colour and size is picked again."""
        text = self.open_box_text()
        if text is not None:
            box = auto.GetFocusedControl()
            ox, oy = self.origin()
            r = _rect(box)
            self._open_box = Rect(r.left - ox, r.top - oy, r.right - ox, r.bottom - oy)
            self.held.tool = "Text*"
            self.end_text()
            self.commit()
            if text.strip():
                self.control("button:Undo").GetInvokePattern().Invoke(waitTime=0)
                time.sleep(0.1)
        self.held = Tools()
        self._bar = {}

    def ours(self, hwnd: int) -> bool:
        """This Paint window or one of its popups (other Paint windows share its process, so the process is not
        enough)."""
        return bool(hwnd) and (hwnd == self.hwnd or win32.root_owner(hwnd) == self.hwnd)

    def alive(self) -> bool:
        return win32.is_window(self.hwnd)

    def front(self) -> None:
        """Brings this Paint window forward: by UI Automation first, then by the Alt-key route Windows allows."""
        if self.ours(win32.foreground()):
            return
        try:
            self.window.SetFocus()
        except Exception:
            pass
        if wait_until(lambda: self.ours(win32.foreground()), 0.6, 0.02):
            return
        win32.bring_to_front(self.hwnd)
        if not wait_until(lambda: self.ours(win32.foreground()), 1.0, 0.02):
            raise UserActive("Another window is in front of Paint")

    def canvas(self) -> Any:
        if self._canvas_control is None:
            self.index()
        return self._canvas_control

    def locate(self, size: tuple[int, int]) -> None:
        """Reads where Paint shows the canvas, at 100 % zoom, where a canvas pixel is a screen pixel."""
        self._size = size

        def fits() -> bool:
            # UI Automation rounds the canvas rectangle; a pixel either way is still 100 %.
            rect = _rect(self.canvas())
            return abs(rect.width - size[0]) <= 2 and abs(rect.height - size[1]) <= 2

        if not fits():
            self.zoom_100()
            wait_until(fits, 2.0)
        rect = _rect(self.canvas())
        if not fits():
            raise OffCanvas(f"Paint shows the canvas at {rect.width}x{rect.height}, expected {size[0]}x{size[1]}")
        self._origin = (rect.left, rect.top)

    def zoom_100(self) -> None:
        zoom = self.control("zoom")
        expand = zoom.GetExpandCollapsePattern()
        expand.Expand(waitTime=0)
        for item in zoom.GetChildren():
            if item.Name.replace(" ", "") == "100%":
                item.GetSelectionItemPattern().Select(waitTime=0)
                break
        else:
            expand.Collapse(waitTime=0)
            raise OffCanvas("Paint's zoom list has no 100 %")
        try:
            expand.Collapse(waitTime=0)
        except Exception:
            pass

    def origin(self) -> tuple[int, int]:
        if self._origin is None:
            raise OffCanvas("The canvas has not been located")
        return self._origin

    def to_screen(self, x: float, y: float) -> tuple[int, int]:
        ox, oy = self.origin()
        return ox + round(x), oy + round(y)

    def to_canvas(self, sx: int, sy: int) -> tuple[int, int] | None:
        ox, oy = self.origin()
        x, y = sx - ox, sy - oy
        if 0 <= x < self._size[0] and 0 <= y < self._size[1]:
            return x, y
        return None

    # ─── safety ────────────────────────────────────────────────────────────

    def check(self, points: Sequence[tuple[int, int]], since: float) -> None:
        if self.watch.user_active_since(max(since, self.since), moves=self.strict):
            raise UserActive("The user moved the mouse or pressed a key")
        if not self.alive():
            raise PaintGone("The Paint window was closed")
        if not self.ours(win32.foreground()):
            raise UserActive("Another window came in front of Paint")
        for sx, sy in points:
            if not self.ours(win32.root_at(sx, sy)):
                raise UserActive(f"Another window covers Paint at {sx},{sy}")

    @contextmanager
    def guarded(self) -> Iterator[float]:
        since = time.monotonic()
        yield since

    # ─── pen ───────────────────────────────────────────────────────────────

    def stroke(self, points: Sequence[tuple[float, float]], step: float = 0.004) -> None:
        """One pen stroke through canvas points. Checked before the pen touches the paper."""
        width, height = self._size
        if not all(EDGE <= x <= width - EDGE and EDGE <= y <= height - EDGE for x, y in points[:1]):
            raise OffCanvas(f"A stroke must start at least {EDGE} px inside the canvas")
        screen = [self.to_screen(x, y) for x, y in points]
        since = time.monotonic() - 0.05
        self.check(screen, since)
        delay = step * self.pace
        x, y = screen[0]
        self.pen.hover(x, y)
        time.sleep(0.008 * self.pace)
        self.pen.down(x, y)
        time.sleep(0.008 * self.pace)
        for x, y in screen[1:]:
            self.pen.move(x, y)
            time.sleep(delay)
        self.pen.up(x, y)
        time.sleep(0.008)
        self.pen.leave(x, y)
        self.stats.strokes += 1
        if self.watch.user_active_since(max(since, self.since), moves=self.strict):
            raise UserActive("The user moved the mouse or pressed a key")

    def show(self) -> None:
        """Makes Paint show what it has just set down.

        Paint draws the text of a box it has just closed only on its next pointer input: the last line of a repaint
        stayed invisible until the mouse moved. A hover of the pen near the canvas corner, which marks nothing, is that
        input. Called when Brushfire hands the canvas back and before a snapshot.
        """
        width, height = self._size
        x, y = self.to_screen(width - 3 * EDGE, height - 3 * EDGE)
        if not self.ours(win32.root_at(x, y)):
            return
        self.pen.hover(x, y)
        time.sleep(0.03)
        self.pen.leave(x, y)
        time.sleep(0.05)

    def drag(self, x0: float, y0: float, x1: float, y1: float, steps: int = 6) -> None:
        points = [(x0, y0)] * 2 + [
            (x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps) for i in range(1, steps + 1)
        ]
        self.stroke([*points, (x1, y1)])

    def tap(self, x: float, y: float) -> None:
        self.stroke([(x, y), (x, y)])

    # ─── tools ─────────────────────────────────────────────────────────────

    def index(self) -> None:
        """Finds Paint's controls once. A UI Automation search costs about half a second; a found control is free."""
        found: dict[str, Any] = {}

        def walk(control: Any, depth: int) -> None:
            for child in control.GetChildren():
                kind, name = child.ControlTypeName, child.Name
                if kind == "ButtonControl" and child.ClassName == "ToggleButton" and name:
                    found.setdefault("tool:" + name, child)
                elif kind == "ListItemControl" and name in PALETTE:
                    found.setdefault("color:" + name, child)
                elif kind == "RadioButtonControl" and name.startswith(("Color 1", "Color 2")):
                    found["slot:" + name[:7]] = child
                elif kind == "RadioButtonControl" and name == "Select":
                    found["select"] = child
                elif kind == "ButtonControl" and name in ("Shape outline", "Shape fill", "Size", "Undo"):
                    if name != "Size" or child.ClassName.endswith("DropDownButton"):
                        found.setdefault("button:" + name, child)
                elif kind == "GroupControl" and child.AutomationId == "image":
                    found.setdefault("canvas", child)
                elif kind == "ComboBoxControl" and child.AutomationId == "ZoomValuesComboBox":
                    found["zoom"] = child
                if (
                    depth < 11
                    and kind not in ("TextControl", "ImageControl")
                    and not (kind == "ListItemControl" and name in PALETTE)
                ):
                    walk(child, depth + 1)

        walk(self.window, 0)
        if "select" in found:
            found["select"] = found["select"].ButtonControl(AutomationId="PrimaryButton", searchDepth=2)
        missing = [
            k
            for k in ("tool:Pencil", "tool:Text", "tool:Fill", "tool:Rectangle", "color:Black", "canvas")
            if k not in found
        ]
        if missing:
            raise PaintGone("This Paint does not show the controls Brushfire uses: " + ", ".join(missing))
        self._controls = found
        self._canvas_control = found["canvas"]

    def control(self, key: str) -> Any:
        if not self._controls:
            self.index()
        control = self._controls.get(key)
        if control is None:
            raise DriverError(f"Paint has no {key.split(':', 1)[-1]!r} control")
        return control

    def _toggle(self, name: str) -> None:
        pattern = self.control("tool:" + name).GetTogglePattern()
        for _ in range(3):
            if pattern.ToggleState == 1:
                return
            pattern.Toggle(waitTime=0)
            # Paint can drop a tool change that arrives while it is still handling the pen; it is sent again.
            if wait_until(lambda: pattern.ToggleState == 1, 0.4, 0.02):
                return
        raise DriverError(f"Paint did not pick the {name} tool")

    def tool(self, name: str) -> None:
        if self.held.tool == name:
            return
        if name == "Select":
            self.control("select").GetInvokePattern().Invoke(waitTime=0)
        else:
            self._toggle(name)
        self.held.tool = name
        self.stats.tool_changes += 1

    def commit(self) -> None:
        """Ends the shape Paint is still holding, by picking another tool.

        Paint takes the Select tool a moment after it is asked. Until then its old tool still reads as picked, so a
        next "pick the Line tool" would see Line held, do nothing, and the next stroke would draw a selection marquee
        instead of a line. The commit waits until the old tool reads as released.
        """
        previous = self.held.tool
        self.tool("Select")
        control = self._controls.get("tool:" + previous.rstrip("*")) if previous else None
        if control is None:
            return
        pattern = control.GetTogglePattern()
        for attempt in range(3):
            if wait_until(lambda: pattern.ToggleState == 0, 0.4, 0.01):
                return
            if attempt < 2:
                self.control("select").GetInvokePattern().Invoke(waitTime=0)
        raise DriverError(f"Paint did not let go of the {previous} tool")

    def color(self, name: str, slot: int = 1) -> None:
        if name not in PALETTE:
            raise DriverError(f"{name!r} is not one of Paint's 20 colours")
        held = self.held.color1 if slot == 1 else self.held.color2
        if held == name:
            return
        if slot == 2:
            self.control("slot:Color 2").GetSelectionItemPattern().Select(waitTime=0)
        self.control("color:" + name).GetInvokePattern().Invoke(waitTime=0)
        if slot == 2:
            self.control("slot:Color 1").GetSelectionItemPattern().Select(waitTime=0)
            self.held.color2 = name
        else:
            self.held.color1 = name
        self.stats.color_changes += 1

    def _choose(self, button: str, wanted: str) -> None:
        """Picks an entry in one of Paint's dropdowns. Paint drops a click that comes while it is still busy with the
        pen, so the whole choice is made again (three times at most) before giving up."""
        for attempt in range(3):
            try:
                self._choose_once(button, wanted)
                return
            except DriverError:
                if attempt == 2:
                    raise
                time.sleep(0.15)

    def _choose_once(self, button: str, wanted: str) -> None:
        """Opens one of Paint's dropdowns and picks the entry whose label is ``wanted``.

        The menu is found through the keyboard focus, which lands on its first entry. A menu that has just closed
        can still hold the focus for a moment, so the entry is looked for until the right menu shows it.
        """
        control = self.control("button:" + button)
        # Paint enables the shape buttons a moment after a shape tool is picked.
        wait_until(lambda: bool(control.IsEnabled), 1.0, 0.02)
        control.GetExpandCollapsePattern().Expand(waitTime=0)

        def labels(item: Any) -> list[str]:
            return [item.Name] + [child.Name for child in item.GetChildren()]

        expand = control.GetExpandCollapsePattern()
        wait_until(lambda: expand.ExpandCollapseState == 1, 1.0, 0.02)
        deadline = time.monotonic() + 1.0
        while time.monotonic() < deadline:
            time.sleep(0.03)
            try:
                focused: Any = auto.GetFocusedControl()
                if focused is None or focused.ClassName != "MenuFlyoutItem":
                    continue
                for item in focused.GetParentControl().GetChildren():
                    if wanted in labels(item):
                        item.GetInvokePattern().Invoke(waitTime=0)
                        wait_until(lambda: expand.ExpandCollapseState == 0, 1.0, 0.02)
                        return
            except Exception:
                pass
        try:
            control.GetExpandCollapsePattern().Collapse(waitTime=0)
        except Exception:
            pass
        raise DriverError(f"Paint's {button} menu did not offer {wanted!r}")

    def size(self, px: int) -> None:
        """Stroke width. Shapes and lines offer 1, 3, 5 and 8 px; the nearest one is taken."""
        shape = self.held.tool in SHAPE_TOOLS.values() or self.held.tool in GALLERY
        if shape:
            px = min(SHAPE_SIZES, key=lambda s: (abs(s - px), s))
        if (self.held.shape_size if shape else self.held.pen_size) == px:
            return
        if shape:
            self._choose("Size", f"{px}px")
        else:
            slider = self._controls.get("slider:Size")
            if slider is None:
                slider = self.window.SliderControl(Name="Size", searchDepth=6)
                if not slider.Exists(0.3, 0.05):
                    return
                self._controls["slider:Size"] = slider
            pattern = slider.GetRangeValuePattern()
            pattern.SetValue(max(pattern.Minimum, min(pattern.Maximum, px)), waitTime=0)
        if shape:
            self.held.shape_size = px
        else:
            self.held.pen_size = px

    def shape_style(self, outline: bool, fill: bool) -> None:
        want_outline = "Solid outline" if outline else "No outline"
        want_fill = "Solid fill" if fill else "No fill"
        if self.held.outline != want_outline:
            self._choose("Shape outline", want_outline)
            self.held.outline = want_outline
        if self.held.fill != want_fill:
            self._choose("Shape fill", want_fill)
            self.held.fill = want_fill

    # ─── drawing ───────────────────────────────────────────────────────────

    def shape(
        self,
        kind: str,
        x: float,
        y: float,
        w: float,
        h: float,
        *,
        outline: str | None,
        fill: str | None,
        stroke: int = 2,
    ) -> None:
        """A rectangle, rounded rectangle or oval: outline in colour 1, inside in colour 2."""
        self.end_text()
        tool = SHAPE_TOOLS[kind]
        self.tool(tool)
        self.shape_style(outline is not None, fill is not None)
        if outline is not None:
            self.color(outline, 1)
            self.size(stroke)
        if fill is not None:
            self.color(fill, 2)
        self.drag(x, y, x + w, y + h)
        self.commit_shape()

    def commit_shape(self) -> None:
        # A shape stays editable, with handles, until another tool is picked: Escape or Enter would delete or keep it
        # live, and a next stroke starting on a handle would resize it.
        self.commit()

    def line(self, x0: float, y0: float, x1: float, y1: float, *, color: str, stroke: int = 2) -> None:
        if round(x0) == round(x1) and round(y0) == round(y1):
            return  # Paint would make a dot-sized shape, and the next stroke from this point would grab it
        self.end_text()
        self.tool("Line")
        self.shape_style(True, False)
        self.color(color, 1)
        self.size(stroke)
        self.drag(x0, y0, x1, y1, steps=3)
        self.commit_shape()

    def bucket(self, x: float, y: float, *, color: str) -> None:
        self.end_text()
        self.tool("Fill")
        self.color(color, 1)
        self.tap(x, y)

    def pencil(self, points: Sequence[tuple[float, float]], *, color: str, stroke: int = 1) -> None:
        self.end_text()
        self.tool("Pencil")
        self.color(color, 1)
        self.size(stroke)
        self.stroke(list(points))

    def shape_named(
        self, name: str, x: float, y: float, w: float, h: float, *, outline: str | None, fill: str | None
    ) -> None:
        """One of Paint's gallery shapes (heart, star, arrows, lightning...), by its name in the gallery."""
        self.end_text()
        self.tool(name)
        self.shape_style(outline is not None, fill is not None)
        if outline is not None:
            self.color(outline, 1)
            self.size(1)
        if fill is not None:
            self.color(fill, 2)
        self.drag(x, y, x + w, y + h)
        self.commit_shape()

    def picture(self, file: str, x: float, y: float, w: float, h: float) -> None:
        """Pastes a picture with Paint's own Paste, then drags the pasted selection into place."""
        from io import BytesIO

        self.end_text()
        image = Image.open(file).convert("RGB").resize((max(1, round(w)), max(1, round(h))), Image.Resampling.LANCZOS)
        buffer = BytesIO()
        image.save(buffer, "BMP")
        kept = None
        try:
            kept = win32.clipboard_text()
        except OSError:
            pass
        win32.set_clipboard_dib(buffer.getvalue()[14:])
        self.tool("Select")
        self.check([], time.monotonic() - 0.05)
        win32.paste_keys()
        time.sleep(0.4)
        # The pasted picture sits selected at the canvas's top-left corner; the pen moves it by its middle.
        cx, cy = max(EDGE + 2, w / 2), max(EDGE + 2, h / 2)
        steps = (
            [(cx, cy)] * 4
            + [(cx + (x + w / 2 - cx) * i / 14, cy + (y + h / 2 - cy) * i / 14) for i in range(1, 15)]
            + [(x + w / 2, y + h / 2)] * 3
        )
        self.stroke(steps, step=0.012)
        # Picking another tool sets the pasted picture down.
        self.held.tool = ""
        self.tool("Pencil")
        if kept is not None:
            win32.set_clipboard_text(kept)

    def clear(self, x: float, y: float, w: float, h: float) -> None:
        self.shape("rect", x, y, w, h, outline=None, fill="White")

    # ─── text ──────────────────────────────────────────────────────────────

    def _text_bar(self) -> dict[str, Any]:
        """The text toolbar's controls. Paint shows the toolbar while the Text tool is picked."""
        if self._bar:
            try:
                self._bar["size"].GetValuePattern().Value  # noqa: B018 - raises when the toolbar was rebuilt
                return self._bar
            except Exception:
                self._bar = {}
        bar = self.window.WindowControl(AutomationId="TextToolbarPopup", searchDepth=6)
        if not bar.Exists(2, 0.05):
            raise DriverError("Paint's text toolbar did not appear")
        controls: dict[str, Any] = {}
        for child in bar.GetChildren():
            if child.AutomationId == "FontComboBox":
                controls["font"] = child
            elif child.AutomationId == "FontSizeComboBox":
                controls["size"] = child
            elif child.AutomationId == "TextBackgroundFillCheckBox":
                controls["background"] = child
            elif child.ControlTypeName == "ButtonControl":
                controls[child.Name] = child
        self._bar = controls
        return controls

    def text_format(self, size: int, bold: bool, align: str, font: str) -> None:
        """Size, weight, alignment and family for the next text box (set before the box opens: a change while it
        is open closes it). Bold is the family's semibold face; Paint's Bold button would swap the family itself."""
        want = (size, bold, align, font)
        if self.held.text == want:
            return
        bar = self._text_bar()
        family = f"{font} Semibold" if bold and font == "Segoe UI" else font
        bold_toggle = bar["Bold"].GetTogglePattern()
        if bold_toggle.ToggleState == 1:
            bold_toggle.Toggle(waitTime=0)
        self._font_family(bar["font"], family)
        size_box = bar["size"]
        if size_box.GetValuePattern().Value != str(size):
            if size not in TEXT_SIZES:
                raise DriverError(f"Paint's text sizes are {TEXT_SIZES}, not {size}")
            expand = size_box.GetExpandCollapsePattern()
            expand.Expand(waitTime=0)

            def pick() -> None:
                for item in size_box.GetChildren():
                    if item.Name == str(size):
                        item.GetSelectionItemPattern().Select(waitTime=0)
                        return
                raise DriverError("the size list is not built yet")

            retry(pick)
            try:
                expand.Collapse(waitTime=0)
            except Exception:
                pass
            wait_until(lambda: size_box.GetValuePattern().Value == str(size), 0.5, 0.02)
        names = {"left": "Left align", "center": "Center align", "right": "Right align"}
        align_toggle = bar[names[align]].GetTogglePattern()
        if align_toggle.ToggleState != 1:
            align_toggle.Toggle(waitTime=0)
        background = bar["background"].GetTogglePattern()
        if background.ToggleState == 1:
            background.Toggle(waitTime=0)
        self.held.text = want

    def _font_family(self, box: Any, font: str) -> None:
        current = [item.Name for item in box.GetSelectionPattern().GetSelection()]
        if current == [font]:
            return
        expand = box.GetExpandCollapsePattern()
        expand.Expand(waitTime=0)

        def pick() -> bool:
            # The list fills in a moment after it opens, around the current font.
            for item in box.GetChildren():
                if item.Name == font:
                    item.GetSelectionItemPattern().Select(waitTime=0)
                    return True
            return False

        found = wait_until(lambda: retry(pick, tries=2), 0.4, 0.05) or self._scroll_to_font(box, font, pick)
        try:
            expand.Collapse(waitTime=0)
        except Exception:
            pass
        if not found:
            raise DriverError(f"Paint does not list the font {font!r}")

    @staticmethod
    def _scroll_to_font(box: Any, font: str, pick: Callable[[], bool]) -> bool:
        """Paint's font list holds only the forty or so fonts around the current one. It is in alphabetical order, so
        the list is scrolled by halves until the font is among those it holds."""
        scroll = box.GetPattern(auto.PatternId.ScrollPattern)
        if not scroll:
            return False
        low, high = 0.0, 100.0
        for _ in range(12):
            middle = (low + high) / 2
            scroll.SetScrollPercent(-1, middle, waitTime=0)
            if wait_until(lambda: retry(pick, tries=2), 0.3, 0.05):
                return True
            names = [item.Name for item in box.GetChildren() if item.ControlTypeName == "ListItemControl"]
            if not names:
                continue
            if font.casefold() < names[0].casefold():
                high = middle
            elif font.casefold() > names[-1].casefold():
                low = middle
            else:
                return bool(retry(pick, tries=3))
        return False

    def _text_box(self, timeout: float = 1.5) -> Any:
        """The text box Paint just opened. A new box takes the keyboard, so the focused control is the fast way
        to it."""
        deadline = time.monotonic() + timeout
        while True:
            focused: Any = auto.GetFocusedControl()
            if focused is not None and focused.ClassName == "RichEditBox" and focused.Name == "Text edit box":
                return focused
            if time.monotonic() > deadline:
                raise DriverError("Paint did not open a text box")
            time.sleep(0.02)

    def text(
        self,
        x: float,
        y: float,
        width: float,
        text: str,
        *,
        size: int,
        color: str,
        bold: bool = False,
        align: str = "left",
        font: str = "Segoe UI",
    ) -> None:
        """Types text with Paint's Text tool in a box whose left edge is x and top edge is y."""
        self.end_text()
        self.tool("Text")
        self.color(color, 1)
        self.text_format(size, bold, align, font)
        self.tap(x, y)
        try:
            box = self._text_box(0.7)
        except DriverError:
            # The tap closed a box Paint still held (an empty one included); the next tap opens the new one.
            self.tap(x, y)
            box = self._text_box(1.5)
        rect = _rect(box)
        ox, oy = self.origin()
        # The box is widened to the width asked for, but never past the canvas: its handle has to stay on it.
        want_right = min(ox + round(x + width), ox + self._size[0] - EDGE - 10)
        for offset in (7, 5, 9):
            if want_right <= rect.right + 2 or rect.right + offset - ox > self._size[0] - EDGE:
                break
            # A new box is about ten characters wide: its right handle is pulled out to the width asked for.
            cx, cy = rect.right + offset - ox, (rect.top + rect.bottom) // 2 - oy
            target = min(want_right + offset - ox, self._size[0] - EDGE)
            steps = [(cx, cy)] * 4 + [(cx + (target - cx) * i / 16, cy) for i in range(1, 17)] + [(target, cy)] * 3
            self.stroke(steps, step=0.012)
            before = rect.right

            def grown(before: int = before) -> bool:
                return _rect(box).right > before + 2

            wait_until(grown, 0.3, 0.02)
            rect = _rect(box)
        self._open_box = Rect(rect.left - ox, rect.top - oy, want_right - ox, rect.bottom - oy)
        self.check([], time.monotonic() - 0.05)
        # Keys that miss the box would reach Paint's shortcuts (tools, zoom), so the box must hold the keyboard.
        if not box.HasKeyboardFocus:
            box.SetFocus()
            if not wait_until(lambda: bool(box.HasKeyboardFocus), 0.5, 0.02):
                raise DriverError("Paint's text box did not take the keyboard")
        win32.type_text(text)
        # Paint lays the box out again after the keys arrive; closing it earlier would cut a wrapped line.
        wanted = text.replace("\r\n", "\n").replace("\n", "\r")
        wait_until(lambda: str(box.GetTextPattern().DocumentRange.GetText(-1)).rstrip("\r") == wanted, 1.0, 0.02)
        time.sleep(0.03)
        self.stats.texts += 1
        self.held.tool = "Text*"

    def end_text(self) -> None:
        """Closes the open text box, which prints its text on the canvas. A tap away from it closes it and opens
        none."""
        if self.held.tool != "Text*":
            return
        box = self._open_box
        width, height = self._size
        corners = [(EDGE + 2, height - EDGE - 2), (width - EDGE - 2, height - EDGE - 2), (EDGE + 2, EDGE + 2)]
        far = next(
            (
                c
                for c in corners
                if not (box.left - 40 <= c[0] <= box.right + 40 and box.top - 40 <= c[1] <= box.bottom + 80)
            ),
            corners[0],
        )
        self.tap(*far)
        # Paint prints the text when the next tool is picked. A tool picked before Paint has handled the closing tap
        # throws the box away, text and all, so the box must have let go of the keyboard first.
        if not wait_until(lambda: self.open_box_text() is None, 0.6, 0.01):
            # The tap opened a new, empty box instead (the old one had closed already): picking another tool, now
            # that Paint has handled the tap, prints any text left and drops the empty box.
            self.held.tool = "Text"
            self.commit()
            return
        time.sleep(0.02)
        self.held.tool = "Text"

    def close(self) -> None:
        """Closes this Paint window without saving the picture."""
        if not self.alive():
            return
        self.window.ButtonControl(Name="Close", searchDepth=3).GetInvokePattern().Invoke(waitTime=0)
        for name in ("Don't save", "Don\u2019t save", "Don't Save"):
            try:
                button = self.window.ButtonControl(Name=name, searchDepth=12)
                if button.Exists(1.5, 0.1):
                    button.GetInvokePattern().Invoke(waitTime=0)
                    break
            except Exception:  # the window went away while it was searched: it is closed
                break
        wait_until(lambda: not self.alive(), 3.0, 0.1)

    # ─── reading ───────────────────────────────────────────────────────────

    def snapshot(self) -> Image.Image:
        """The canvas as Paint shows it now."""
        shot = win32.capture_window(self.hwnd)
        image = Image.frombuffer("RGBA", (shot.width, shot.height), shot.bgra, "raw", "BGRA", 0, 1).convert("RGB")
        ox, oy = self.origin()
        left, top = ox - shot.left, oy - shot.top
        return image.crop((left, top, left + self._size[0], top + self._size[1]))

    def open_box_text(self) -> str | None:
        """What the user has typed in Paint's open text box, or None when no box is open."""
        focused: Any = auto.GetFocusedControl()
        if focused is None or focused.ClassName != "RichEditBox" or focused.Name != "Text edit box":
            return None
        # The text as typed: a line break the user typed (Enter) shows as "\r".
        return str(focused.GetTextPattern().DocumentRange.GetText(-1))


def retry(action: Callable[[], Any], tries: int = 15, delay: float = 0.03) -> Any:
    """Paint builds a list a moment after it opens; a call made too early fails and is tried again."""
    for attempt in range(tries):
        try:
            return action()
        except (OSError, LookupError, AttributeError, DriverError):
            if attempt == tries - 1:
                raise
            time.sleep(delay)
    return None


def wait_until(condition: Callable[[], bool], timeout: float, step: float = 0.05) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(step)
    return condition()
