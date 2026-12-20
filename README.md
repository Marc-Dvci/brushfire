# Brushfire

Brushfire paints an AI answer in Microsoft Paint, with Paint's own tools, and then the painted app works: drag a
painted slider and Paint repaints the numbers that depend on it.

The model answers in [OpenUI Lang](https://openui.com). OpenUI's own runtime evaluates the answer, Brushfire lays it out
on Paint's canvas, and a pen of its own draws it with the Rectangle, Oval, Line, Text, Pencil and Fill tools. Every part
is painted as soon as the streaming answer has settled it. When it is done, the canvas is the app.

![Microsoft Paint painting a Christmas turkey planner by itself, at four times the real speed: a title, four cards with times and icons, a card with two sliders and a dropdown, then tabs over a table of side dishes](docs/brushfire.gif)

_A screen recording of a real run, at 4x: Paint paints a Gemini 4 answer to "I'm roasting a 6 kg turkey on Christmas
Day. How long does it need, and what can go in the oven with it?" Every shape, letter and colour is made with Paint's
own tools._

**The film (83 s):** https://youtu.be/kWa2e2w5ylA (also in the [latest release](https://github.com/Marc-Dvci/brushfire/releases/latest/download/brushfire_film.mp4))

![The finished turkey planner on Paint's canvas: roast time 3h 30m, 180°C fan, in the oven at 10:45, rest 45 minutes, sliders for 6 kg and 15:00, an unstuffed dropdown, a Reset button, and a table of side dishes with the times they go in](docs/turkey-in-paint.png)

## Try it

Brushfire runs on Windows 11 with Microsoft Paint, Node.js 22 or later and Python 3.12 or later.

```powershell
git clone https://github.com/Marc-Dvci/brushfire
cd brushfire
npm install
npm run setup                      # the Python driver that holds Paint, in .venv
npx brushfire --example turkey     # paints a recorded answer: no key needed
```

Paint opens, maximised, and the answer appears part by part. Click the painted controls: the sliders, the dropdown and
the tabs all work. Press Ctrl+C in the terminal to finish.

| Example     | What it shows                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------- |
| `turkey`    | A roast planner: the oven time follows the weight slider, the time it goes in follows the dinner time |
| `party`     | A budget as a pie chart: move a slider and Paint pours the slices again with the bucket               |
| `run`       | A six-week running plan: a bar chart, checkboxes, tabs and an accordion                               |
| `bill`      | A bill split with a tip slider and a table of tips                                                    |
| `gallery`   | A program that uses all 82 components of OpenUI's default library, over five pages                    |
| `christmas` | Asked live: a Christmas dinner plan, and a painted button that asks the model for the recipe          |

`npm run demo -- turkey` paints the same answer, then clicks through it with the mouse: both sliders, the dropdown, a
tab and the Reset button. `party`, `gallery` and `christmas` have demo scripts too.

To ask your own question, give Brushfire a key for the [OpenUI Gateway](https://openui.com) (`THESYS_API_KEY`, or the
key that `npx @openuidev/cli generate-api-key` saves):

```powershell
npx brushfire "Plan a 5 km run for this week, three days, with paces"
npx brushfire --model google/gemini-4-hydrogen-free "Compare three phone plans"
```

| Option                  | What it does                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------- |
| `--example <name>`      | Paints an example from `examples/`, at the pace the answer arrived (`--list` shows them) |
| `--preview <file.png>`  | Writes the picture Paint would paint, without opening Paint                              |
| `--speed <n>`           | Plays a recorded answer faster (`2`) or all at once (`0`)                                |
| `--pace <n>`            | Slows the pen down for watching                                                          |
| `--size <WxH>`          | Canvas size in pixels (default: what fits Paint's window at 100 % zoom)                  |
| `--snapshot <file.png>` | Saves Paint's canvas once the answer is painted                                          |
| `--once`                | Paints and exits, without waiting for clicks                                             |

While Brushfire paints, your mouse cursor stays yours: the pen is a separate pointer. A click on the canvas goes to the
painted app. Pressing a key or clicking another window pauses the pen, and it carries on from where it stopped once you
leave the computer alone again.

## Using the painted app

Once the answer is painted, the canvas is the app. A click on a painted control goes through OpenUI's runtime, and Paint
repaints only what changed.

![The party budget after the Food slider was dragged to €300 in Paint: the banner has turned into a yellow "Over €600 budget" warning, the cards show €660 allocated and -€60 remaining, the table shows 45.5 % for food, and the pie has been poured again with a bigger food slice](docs/party-in-paint.png)

_The `party` answer after a drag of the Food slider to €300. OpenUI's runtime recomputed every total and share; the
banner turned into a warning; the table, the cards and the pie were painted again, the pie with the bucket._

![Page 3 of the gallery in Paint: a line chart, a step area chart, a donut, a half pie, progress bars, a radar chart and a form whose Name field reads Ada Lovelace](docs/gallery-in-paint.png)

_Page 3 of the five-page `gallery`, which uses all 82 components. "Ada Lovelace" was typed into the Name field with
Paint's own text box: a click on a text field blanks it and opens the box there, and the field takes what you typed._

### A painted button asks the model again

![Paint showing a Christmas dinner plan asked live, after the guests slider was dragged to 12: the title reads 12 guests, the shopping list says 3 kg of beef tenderloin and 720 g of butter and cream, a cooking timeline and a menu with a Get Main Course Full Recipe button](docs/live-twelve-guests.png)

_Asked live through the OpenUI Gateway (Gemini 4 hydrogen): "We're 8 for Christmas dinner. Plan the menu, a shopping
list whose quantities follow the number of guests, and a cooking timeline. Under the menu, add a button that asks you
for the full recipe of the main course." Then the guests slider dragged to 12 in Paint: the title and every quantity
were painted again._

![The model's reply painted in Paint: Herb-Crusted Beef Tenderloin for 12 guests, with a guests slider, a doneness dropdown, four timings, six preparation steps, the ingredients scaled for 12 and a serving tip](docs/live-recipe.png)

_Then a click on the painted Get Main Course Full Recipe button. OpenUI's runtime sent its `@ToAssistant` message, "Give
me the full recipe for the Herb-Crusted Beef Tenderloin for 12 guests.", with the 12 set in Paint; the model answered,
and Paint painted the reply as a new screen. Both answers are kept as the `christmas` example._

## How it works

```mermaid
flowchart LR
  M["Model on the OpenUI Gateway"] -- "OpenUI Lang, streamed" --> R["OpenUI runtime<br/>@openuidev/lang-core"]
  R -- "evaluated tree, state" --> L["Brushfire layout<br/>82 painters"]
  L -- "ops: rect, oval, line,<br/>text, fill, pencil" --> D["Python driver"]
  D -- "UI Automation: tools, colours, sizes<br/>injected pen: strokes" --> P["Microsoft Paint"]
  P -- "clicks on the canvas" --> D
  D -- "click at (x, y)" --> L
  L -- "field value, action" --> R
```

1. **The answer streams in.** Brushfire sends the question with OpenUI's own system prompt for its default component
   library, plus a few lines about the canvas. The model writes OpenUI Lang, one statement per line.
2. **OpenUI's runtime evaluates it.** `createRendererRuntime` from `@openuidev/lang-core` parses the answer, resolves
   references, keeps `$variables` and form fields, and runs actions. Brushfire never evaluates OpenUI Lang itself.
3. **Each part is painted once it is settled.** Paint has no undo to spare, so a part is painted only when nothing it
   shows can change: its statement has ended and every statement it reaches is resolved. Parts flow into columns like
   a masonry wall, so a part painted while the answer streams never has to move.
4. **Painters turn components into Paint operations.** Each of the 82 components of `@openuidev/react-ui`'s default
   library has a painter that emits operations in Paint's terms: its 20 palette colours, its 16 text sizes, its 1, 3,
   5 and 8 px shape outlines. Text is placed with font metrics measured in Paint.
5. **The driver holds Paint.** Paint's canvas reads only real pointer input, so the driver draws with a pen device of its
   own (`InjectSyntheticPointerInput`) and picks tools, colours, sizes and fonts through UI Automation. Before every stroke
   it checks that Paint's window is in front and under the pen.
6. **Clicks run through OpenUI.** A low-level mouse hook takes clicks on the canvas. Brushfire finds the painted control
   under the click, updates the field or runs the action through the runtime, lays the answer out again, and repaints
   only what changed: white rectangles over the old parts, then the new ones.

The [driver page](docs/paint.md) lists the Paint behaviours the driver works with, and its protocol.

| OpenUI                                         | In Paint                                                                   |
| ---------------------------------------------- | -------------------------------------------------------------------------- |
| Cards, tables, inputs, buttons                 | Rectangle and Rounded rectangle, outline and fill from the palette         |
| Text, labels, table cells                      | Text tool, Segoe UI or Consolas, one line per box                          |
| Radios, slider thumbs, avatars, icons          | Oval, with white pencil strokes for the pictogram                          |
| Pie and donut slices, area charts              | Line, then Fill (the bucket) inside the closed outline                     |
| Chevrons, ticks, check marks, slider marks     | Pencil, in one stroke each                                                 |
| Hearts, stars, arrows, lightning               | Paint's own shapes gallery                                                 |
| `Input`, `TextArea`, `DatePicker`, table cells | Paint's text box opens on the field; you type, and the field gets the text |

## What it covers

- All 82 components of OpenUI's default library, including 9 chart types, tables, forms, tabs, accordions, carousels
  and modals ([`tests/fixtures/gallery.oui`](tests/fixtures/gallery.oui) uses every one).
- Interaction through the runtime: sliders and ranges, checkboxes, radios, switches, chips, selects (painted as a list
  you pick from), tabs, accordions, carousels, editable tables, text fields, and buttons with `@Set`, `@Reset`,
  `@ToAssistant` (a new question, painted as a new answer) and `@OpenUrl`.
- `$variables` and computed expressions: the turkey's oven time follows its weight slider, and the time it goes in
  follows the dinner time.
- Streaming: parts appear while the model is still writing, in reading order, each painted once.
- Pages: an answer taller than the canvas gets Back and Next buttons, painted.

## Tests

```powershell
npm run check            # types, ESLint, Prettier, 125 tests with coverage
cd driver; ..\.venv\Scripts\python -m pytest   # 47 driver tests
npm run live             # 10 tests that draw in the real Paint and read the pixels back
```

- **Repaints equal a fresh painting.** After every click of a session through the turkey (sliders, dropdown, tabs, Reset), the
  canvas built from repaints is compared pixel by pixel with the same state painted from scratch.
- **The driver's Paint habits are tested without Paint.** Paint takes a tool change a moment late, keeps one stroke size
  for all its shapes, and prints a text box only when the next tool is picked. The stand-in Paint does the same.
- **The live suite reads Paint's pixels.** Outlines and fills, lines that share an end, pencil marks, white text on a
  coloured disc, ten texts each followed at once by a tool change, the last text of a batch, the bucket, and a
  captured click.

Coverage: 97 % of lines in the TypeScript core.

## Layout

```
src/
  cli.ts, session.ts      the command line; one conversation, its clicks and repaints
  runtime.ts              OpenUI's renderer runtime with the default library
  model/                  the Gateway client, the system prompt, recorded answers
  render/                 layout, settling, the repaint diff, pictograms, 82 painters
  paint/                  operations, Paint's palette, the preview renderer
  layout/                 Paint's font metrics
driver/brushfire_paint/   the Python driver: pen, UI Automation, input hooks, JSON-lines server
examples/                 recorded model answers, the gallery, demo scripts
tools/                    recording answers, the demo run, font measurement
```

## License

MIT
