from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from standins import StandInApp, standin_paint

from brushfire_paint import win32


@pytest.fixture
def screen(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """A pretend desktop: Paint (window 4242) is in front and under every point, unless a test says otherwise."""
    state: dict[str, Any] = {"front": 4242, "under": 4242, "alive": True, "sent": []}
    monkeypatch.setattr(win32, "foreground", lambda: state["front"])
    monkeypatch.setattr(win32, "root_at", lambda x, y: state["under"])
    monkeypatch.setattr(win32, "root_owner", lambda hwnd: hwnd)
    monkeypatch.setattr(win32, "is_window", lambda hwnd: state["alive"])
    # Nothing reaches Windows' input queue in the tests.
    monkeypatch.setattr(win32, "_send", lambda events: state["sent"].extend(events))
    return state


@pytest.fixture
def app() -> StandInApp:
    return StandInApp()


@pytest.fixture
def paint(screen: dict[str, Any], app: StandInApp) -> Any:
    return standin_paint(app)
