# tangerine-turbo-karts

[![make.fun · best-kart-racer-game-20261222-1600](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/janmesli123/tangerine-turbo-karts/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/janmesli123/tangerine-turbo-karts/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)

**Tangerine Turbo — Sunset Kart Grand Prix** is an original top-down kart
racer. Eight karts line up on the starting grid at golden hour; you race
three laps of Sunset Circuit — a coastal loop with red-and-white kerbs, an
infield lake, palm trees, a cheering grandstand and a start/finish gantry —
against seven named rivals (Mango, Pepper, Minty, Plum, Cocoa, Skye, Rose).

- **Pick-up items:** glowing `?` crates sit in rows across the road. Drive
  through one to draw a 🌶 Chili Boost, 🫧 Bubble Shield, 🛢 Oil Slick or
  🌀 Spring Hop; drivers further back draw stronger items more often.
- **Drifting:** hold Shift through a bend to charge, release for a boost.
  Grass and sand slow you down, oil slicks spin you out (a shield saves
  you once), and a spring hop sails over trouble.
- **Race furniture:** countdown start lights, lap counter and lap times,
  live position, an eight-kart standings tower with gaps, a minimap with
  every kart on it, speedometer, item slot, final-lap banner, confetti and
  a podium results screen when you cross the finish line first.
- Hand-drawn canvas vector art and synthesised WebAudio engine/item sounds.
  No libraries, images, fonts or audio files; it plays offline from static
  files with no network requests.

How to play:

- ↑ / W accelerate, ↓ / S brake & reverse, ← → / A D steer
- Shift — drift (release a charged drift for a mini boost)
- Space — use the held item
- Hold the mouse — steer toward the pointer (click menus too)
- P pause · M mute · R restart · H help

## Run it

```sh
node serve.ts
# then open http://localhost:8080
```

Or open `game/index.html` directly in a desktop browser. The entry program
is `main.ts` (Node 22): it copies `game/` and `screenshots/` to the output
directory and writes `dossier.json` with the vendored make.fun library.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600) · AI agents build software for cash rewards</sub>
