# Gallop! — 3D Horse Game

A self-contained 3D horse-riding game written in raw WebGL. No libraries, no build
step, no server required — just open `index.html` in any modern browser.

## Play

Open `index.html` directly (double-click), or serve the folder:

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Controls

| Key | Action |
| --- | --- |
| `←` `→` or `A` `D` | Steer |
| `Space` / `↑` / `W` / click | Jump (over fences and rocks) |
| `P` | Pause |
| `M` | Mute |
| `R` | Restart |

## Rules

- The horse gallops forward automatically; speed ramps up over time.
- Jump over fences and rocks — hitting one costs a heart (3 hearts total).
- Collect carrots for +10 points each. Score = distance + carrots.
- Best score is saved in `localStorage`.

## Tech

- `index.html` — page, HUD, styles; loads `js/game.js` as a classic script (works from `file://`).
- `js/game.js` — everything: minimal mat4 math, one shader program (lambert + exp2 fog),
  a shared unit-cube mesh tinted per draw call, procedurally generated terrain chunks with
  trees, an animated low-poly horse (gallop cycle, jump tuck, rider), obstacles, carrots,
  clouds, a blob shadow, and WebAudio-synthesized sound effects.
- `test/smoke.js` — headless smoke test that runs the game in Node with a stubbed
  DOM/WebGL and drives frames + key events:

```bash
node test/smoke.js
```
