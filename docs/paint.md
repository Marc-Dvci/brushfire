# How Brushfire holds Paint

Brushfire's driver (`driver/brushfire_paint`) paints with Microsoft Paint's own tools, in Paint 11 on Windows 11. It
has two hands: a synthetic pen for every stroke, and UI Automation for every button, menu and list. This page lists what
the driver does in Paint, and the Paint behaviour behind each step.

## Strokes

Paint's canvas is a WinUI surface that reads only real pointer input, so window messages draw nothing on it. The
driver creates a synthetic pen with `CreateSyntheticPointerDevice` and moves it with `InjectSyntheticPointerInput`:
hover, down, a move per point, up, leave. The pen is a pointer of its own, so the mouse cursor stays where the user
left it.

Before each stroke the driver checks three things: no key or click from the user since the draw began, Paint's own
window in front, and Paint's window under every point of the stroke (`WindowFromPoint`, then the root owner, so
Paint's popups count as Paint and a second Paint window does not). Strokes start at least 6 px inside the canvas:
Paint's resize handles sit on its edge.

At 100 % zoom a canvas pixel is a screen pixel, so the driver reads the canvas rectangle once through UI Automation
and adds its corner to every point.

## Tools, colours and sizes

UI Automation finds every control in one walk of Paint's window (about 120 ms), and the driver keeps them: a search
for one control costs about half a second. Actions are sent with no wait (`waitTime=0`).

| Paint behaviour                                                                                                        | What the driver does                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| After Select is picked, the previous tool still reads as picked for a moment                                           | A shape is set down by picking Select, then waiting until the old tool reads as released. The next tool is then really picked, and the next drag draws a shape |
| Rectangle, Rounded rectangle, Oval, Line and the gallery shapes share one stroke size, kept while other tools are used | The driver remembers one shape size and one pencil size, and opens the Size menu only when the size changes                                                    |
| A menu choice made while Paint is still handling the pen can be dropped                                                | A choice in the Size, Shape outline or Shape fill menu is made again, up to three times, when the menu does not open in time                                   |
| Colour 1 and Colour 2 are slots; a swatch fills the selected slot                                                      | A fill colour selects Colour 2, picks the swatch, then selects Colour 1 again                                                                                  |
| Escape deletes a shape that is still selected, and Enter keeps it editable                                             | Shapes are set down by picking another tool, never by a key                                                                                                    |

## Text

The Text tool is the slowest step and the one with the most rules.

| Paint behaviour                                                                          | What the driver does                                                                                                  |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| A drag with the Text tool makes a box with no width                                      | A tap opens the box; its right handle is dragged out to the width the line needs                                      |
| Changing the font or size closes an open box                                             | The format is set before the tap                                                                                      |
| Paint centres a line inside the box it first opens, about ten characters wide            | Brushfire centres and right-aligns text itself, from font widths measured in Paint, and types every line left-aligned |
| Bold switches the family to Segoe UI Semibold                                            | Bold text is typed in Segoe UI Semibold, with the Bold button off                                                     |
| A box prints its text when the next tool is picked; picked too early, the box is dropped | Closing a box taps away from it, then waits until the box has let go of the keyboard                                  |
| Keys that miss the box reach Paint's shortcuts                                           | Text is typed only while the box holds the keyboard                                                                   |

Measured in Paint: a point is 4/3 px, a box's top is 3 px below the tap, and the line pitch runs from 18 px at 10 pt
to 67 px at 36 pt. `src/layout/fonts.json` holds the advance widths that the layout uses to wrap and fit text.

## Clicks and typing

A low-level mouse hook watches the user's mouse. While Brushfire draws or waits, a left click on the canvas is taken
for the painted app: Paint never receives it, so it cannot open a stray text box or start a selection, and the pen
keeps drawing. A click anywhere else, or a key, pauses the pen. After a pause, Paint comes back to the front only once
mouse and keyboard have been still for two seconds, and the draw carries on from the operation that was cut short.

When a text field is clicked, the driver opens Paint's own text box on the field and follows what the user types.
Enter, or a click away from the box, ends the field, and its text goes to OpenUI's runtime.

## The protocol

The TypeScript core starts the driver as a child process and speaks JSON lines with it:

```
→ {"id": 3, "cmd": "draw", "strict": false, "ops": [{"kind": "rect", "x": 40, "y": 60, "w": 300, "h": 120, "outline": "Indigo", "stroke": 1, "key": "#card"}]}
← {"id": 3, "ok": true, "result": {"done": 1, "seconds": 0.21, "strokes": 1, "texts": 0}}
← {"event": "click", "x": 410, "y": 233, "from": [410, 233]}
```

| Command                   | What it does                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `open`                    | Opens a blank canvas in a new Paint window, maximised, at 100 % zoom                     |
| `draw`                    | Paints operations in order; on a pause, answers `user_active` with how many were painted |
| `listen`                  | Holds the Select tool and sends canvas clicks as events                                  |
| `type`                    | Opens Paint's text box on a field and sends `typing` and `typed` events                  |
| `snapshot`                | Saves the canvas as Paint shows it (`PrintWindow`)                                       |
| `where`                   | The canvas rectangle on the screen                                                       |
| `user_click`, `user_type` | Click and type as the user would, for the demo scripts                                   |
