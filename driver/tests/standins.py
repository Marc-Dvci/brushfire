"""Stand-ins for Paint's UI Automation controls, the pen and the input watch.

They copy the habits of Paint 11.2609 that the driver has to live with: a tool button that still reads as picked for a
moment after Select is invoked, one stroke size for every shape tool, a text box that closes a moment after the tap.
Nothing here sends input to Windows.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from brushfire_paint.paint import Paint, Rect, Stats, Tools


@dataclass
class Bounds:
    left: int
    top: int
    right: int
    bottom: int


class Toggle:
    def __init__(self, app: StandInApp, name: str) -> None:
        self.app = app
        self.name = name

    @property
    def ToggleState(self) -> int:
        return self.app.toggle_state(self.name)

    def Toggle(self, waitTime: float = 0) -> None:
        self.app.pick(self.name)


class Invoke:
    def __init__(self, action: Any) -> None:
        self.action = action

    def Invoke(self, waitTime: float = 0) -> None:
        self.action()


class SelectionItem:
    def __init__(self, control: Control) -> None:
        self.control = control

    @property
    def IsSelected(self) -> bool:
        return self.control.selected

    def Select(self, waitTime: float = 0) -> None:
        self.control.on_select()


class RangeValue:
    Minimum = 1
    Maximum = 50

    def __init__(self, control: Control) -> None:
        self.control = control

    def SetValue(self, value: float, waitTime: float = 0) -> None:
        self.control.value = value


class Control:
    def __init__(self, app: StandInApp, name: str = "", on_invoke: Any = None, on_select: Any = None) -> None:
        self.app = app
        self.Name = name
        self.IsEnabled = True
        self.BoundingRectangle = Bounds(0, 0, 10, 10)
        self.selected = False
        self.value: float = 0
        self._on_invoke = on_invoke or (lambda: None)
        self.on_select = on_select or (lambda: None)

    def GetTogglePattern(self) -> Toggle:
        return Toggle(self.app, self.Name)

    def GetInvokePattern(self) -> Invoke:
        return Invoke(self._on_invoke)

    def GetSelectionItemPattern(self) -> SelectionItem:
        return SelectionItem(self)

    def GetRangeValuePattern(self) -> RangeValue:
        return RangeValue(self)


@dataclass
class StandInApp:
    """What the stand-in Paint holds, and how late it lets go of a tool after Select."""

    tool: str = "Select"
    # Reads of the old tool's toggle that still say "picked" after Select is invoked.
    select_lag: int = 0
    lag_left: int = 0
    lagging: str = ""
    invoked: list[str] = field(default_factory=list)
    color1: str = "Black"
    color2: str = "White"
    slot: int = 1

    def pick(self, name: str) -> None:
        self.tool = name
        self.lag_left = 0
        self.invoked.append("tool:" + name)

    def select(self) -> None:
        self.invoked.append("select")
        if self.tool != "Select":
            self.lagging = self.tool
            self.lag_left = self.select_lag
        self.tool = "Select"

    def toggle_state(self, name: str) -> int:
        if name == self.lagging and self.lag_left > 0:
            self.lag_left -= 1
            return 1
        return 1 if self.tool == name else 0


class StandInWatch:
    def __init__(self) -> None:
        self.active = False
        self.capture: Any = None
        self.clicks: list[Any] = []

    def user_active_since(self, moment: float, moves: bool = True) -> bool:
        return self.active

    def take_clicks(self) -> list[Any]:
        taken, self.clicks = self.clicks, []
        return taken


class StandInPen:
    def __init__(self) -> None:
        self.events: list[tuple[str, int, int]] = []

    def hover(self, x: int, y: int) -> None:
        self.events.append(("hover", x, y))

    def down(self, x: int, y: int) -> None:
        self.events.append(("down", x, y))

    def move(self, x: int, y: int) -> None:
        self.events.append(("move", x, y))

    def up(self, x: int, y: int) -> None:
        self.events.append(("up", x, y))

    def leave(self, x: int, y: int) -> None:
        self.events.append(("leave", x, y))


TOOLS = ("Pencil", "Fill", "Text", "Rectangle", "Rounded rectangle", "Oval", "Line", "Heart")
COLORS = ("Black", "White", "Indigo", "Red", "Gray", "Light gray", "Turquoise")


def standin_paint(
    app: StandInApp | None = None, origin: tuple[int, int] = (100, 200), size: tuple[int, int] = (800, 600)
) -> Paint:
    """A Paint whose controls are stand-ins, at `origin` on a pretend screen, holding a canvas of `size`."""
    app = app or StandInApp()
    paint = Paint.__new__(Paint)
    paint.hwnd = 4242
    paint.pid = 1
    paint.watch = StandInWatch()  # type: ignore[assignment]
    paint.pen = StandInPen()  # type: ignore[assignment]
    paint.window = None
    paint.held = Tools()
    paint.stats = Stats()
    paint.pace = 0.0
    paint.since = 0.0
    paint.strict = False
    paint._bar = {}
    paint._open_box = Rect(0, 0, 0, 0)
    paint._origin = origin
    paint._size = size
    paint._started = 0.0
    controls: dict[str, Any] = {"tool:" + t: Control(app, t) for t in TOOLS}

    def set_color(name: str) -> None:
        if app.slot == 1:
            app.color1 = name
        else:
            app.color2 = name

    for c in COLORS:
        controls["color:" + c] = Control(app, c, on_invoke=lambda c=c: set_color(c))
    controls["slot:Color 1"] = Control(app, "Color 1", on_select=lambda: setattr(app, "slot", 1))
    controls["slot:Color 2"] = Control(app, "Color 2", on_select=lambda: setattr(app, "slot", 2))
    controls["select"] = Control(app, "Select", on_invoke=app.select)
    controls["button:Undo"] = Control(app, "Undo", on_invoke=lambda: app.invoked.append("undo"))
    controls["slider:Size"] = Control(app, "Size")
    controls["canvas"] = Control(app, "canvas")
    paint._controls = controls
    paint._canvas_control = controls["canvas"]
    paint.app = app  # type: ignore[attr-defined]
    return paint
