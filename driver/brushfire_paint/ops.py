"""Brushfire's ops (written by the TypeScript core) turned into Paint actions.

An op is a dict: ``{"kind": "rect", "x": 40, "y": 60, "w": 300, "h": 120, "outline": "Indigo", "stroke": 1}``.
Positions are canvas pixels. Text positions are the top-left of the line, where the layout put it; Paint's text box
sits a few pixels away from where it is opened, so the tap is moved by the offsets measured in Paint 11.2609.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from .paint import GALLERY, PALETTE, DriverError

SHAPES = {"rect", "round", "oval"}


class Canvas(Protocol):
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
    ) -> None: ...
    def line(self, x0: float, y0: float, x1: float, y1: float, *, color: str, stroke: int = 2) -> None: ...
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
    ) -> None: ...
    def bucket(self, x: float, y: float, *, color: str) -> None: ...
    def pencil(self, points: Any, *, color: str, stroke: int = 1) -> None: ...
    def shape_named(
        self, name: str, x: float, y: float, w: float, h: float, *, outline: str | None, fill: str | None
    ) -> None: ...
    def picture(self, file: str, x: float, y: float, w: float, h: float) -> None: ...


@dataclass(frozen=True, slots=True)
class TextPlacement:
    """Where to tap so the text's line starts at the layout's point (measured: box = tap + (2, 3) px, text inside
    the box starts 3 px further right, and the line's baseline falls 0.07 * size px lower than the layout's)."""

    dx: float = 5.0
    dy: float = 4.0
    dy_per_point: float = 0.07

    def tap(self, x: float, y: float, size: int) -> tuple[float, float]:
        return x - self.dx, y - self.dy - round(self.dy_per_point * size)


def _color(value: Any, field: str) -> str | None:
    if value is None:
        return None
    if value not in PALETTE:
        raise DriverError(f"{field} {value!r} is not one of Paint's 20 colours")
    return str(value)


def run_op(paint: Canvas, op: dict[str, Any], placement: TextPlacement = TextPlacement()) -> None:
    kind = op.get("kind")
    if kind in SHAPES:
        paint.shape(
            str(kind),
            op["x"],
            op["y"],
            op["w"],
            op["h"],
            outline=_color(op.get("outline"), "outline"),
            fill=_color(op.get("fill"), "fill"),
            stroke=int(op.get("stroke", 1)),
        )
    elif kind == "line":
        paint.line(
            op["x1"],
            op["y1"],
            op["x2"],
            op["y2"],
            color=_color(op["color"], "color") or "Black",
            stroke=int(op.get("stroke", 1)),
        )
    elif kind == "text":
        size = int(op["size"])
        x, y = placement.tap(float(op["x"]), float(op["y"]), size)
        paint.text(
            x,
            y,
            float(op["w"]) + placement.dx,
            str(op["text"]),
            size=size,
            color=_color(op["color"], "color") or "Black",
            bold=bool(op.get("bold", False)),
            align=str(op.get("align", "left")),
            font=str(op.get("font", "Segoe UI")),
        )
    elif kind == "fill":
        paint.bucket(op["x"], op["y"], color=_color(op["color"], "color") or "Black")
    elif kind == "pencil":
        paint.pencil(
            [tuple(p) for p in op["points"]],
            color=_color(op["color"], "color") or "Black",
            stroke=int(op.get("stroke", 1)),
        )
    elif kind == "shape":
        name = str(op["name"])
        if name not in GALLERY:
            raise DriverError(f"Paint has no shape called {name!r}")
        paint.shape_named(
            name,
            op["x"],
            op["y"],
            op["w"],
            op["h"],
            outline=_color(op.get("outline"), "outline"),
            fill=_color(op.get("fill"), "fill"),
        )
    elif kind == "image":
        paint.picture(str(op["file"]), op["x"], op["y"], op["w"], op["h"])
    else:
        raise DriverError(f"Unknown op kind {kind!r}")
