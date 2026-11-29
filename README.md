# Portal Defenders (AR prototype)

A browser-based augmented reality shooter test. Your phone camera "detects" invisible
creatures hiding in your room; once revealed they turn hostile and attack, and you fight
back with an on-screen blaster. Outdoors, portals tear open in the sky and release swarms.

## Play

Open the GitHub Pages link in **Chrome on an ARCore Android phone** (tested target: Galaxy S24 FE),
pick Indoors or Outdoors, and tap **Start AR**. Allow camera access.

- Sweep the phone slowly so it can map the floor and furniture.
- The SIGNAL meter rises when you point near a hidden creature. Hold your aim on it to reveal it.
- Tap to shoot, hold for rapid fire. Tap RELOAD (or keep firing when empty).
- Red arrows point at attackers off screen; cyan arrows point at hidden signals.

### Recording clips

Tap **REC** (top right, under ✕) to record up to 1 minute; tap again to stop early. The clip is a
9:16 video with the creatures, the blaster, the score and the game sound. Turn on
**Record my voice in clips** on the start screen to add your microphone too (Chrome asks for the mic
there, because it can't ask once AR is running). Share or save the clip from the start screen or the
end screen. In AR the clip includes the camera picture only when Chrome grants WebXR raw camera
access; if your phone doesn't, Android's own screen recorder (Quick Settings, sound set to
"Media and mic") captures everything.

**Try preview** runs without a camera on any device (drag to look, tap to shoot, WASD to move, R to reload).

## How it is built

- Plain HTML + JavaScript, no build step. 3D with [three.js](https://threejs.org) r160 (vendored in `lib/`).
- WebXR `immersive-ar` with hit-test (and plane detection where available) for room mapping.
- All creature, portal and weapon art is original: creatures are procedural 3D with a custom "ghost" shader
  (dark see-through body, glowing rim, torn fluttering hem, burn-away death); the blaster is a drawn SVG overlay.
  All sound is synthesised with Web Audio.

### The cast

| Creature | Where | Behaviour |
| --- | --- | --- |
| Wraith | Indoors | Small hooded spirit with a void for a face and bone claws. Glides in bursts. |
| Revenant | Indoors | Horned skull under a ragged hood. Slow, takes 3 hits. |
| Wendigo | Indoors, from wave 2 | Gaunt antlered stalker from northern folklore. Freezes while you watch it, closes in when you look away. 5 hits. |
| Skitter | Indoors, from wave 3 | Winged insect horror that clings to your real walls (or the floor), crawls level with you, then leaps at you. 2 hits. |
| Nightwing | Indoors from wave 3, outdoor swarms | Bat spirit that flutters in, bites and peels away. |
| Shade | Outdoors | Bone-winged skull spirit with a smoky tail. Swarms out of sky portals. |
| Gate Warden | Outdoors, from wave 2 | Giant horned, winged boss with a burning core. 14 hits. |

Eyes glow cyan when a creature is first detected and turn red when it turns hostile.

### Realism features (AR mode)

- **Depth occlusion**: uses WebXR depth sensing (ARCore Depth) so creatures are hidden behind real furniture.
- **Room lighting**: WebXR light estimation drives the scene lights and ghost brightness.
- **Camera matching**: grain, flicker and partial see-through on every creature, plus soft contact shadows on the floor.

### 3D model credits (CC BY 4.0)

All models were downloaded from public repositories that redistribute them under their original licence,
then simplified (fewer triangles, smaller textures) and restyled with a ghost shader. Full licence text in `assets/licenses/`.

| Used as | Model | Author | Source |
| --- | --- | --- | --- |
| Wraith | Terrifying Hooded Horror Woman | PurplePoint | https://sketchfab.com/3d-models/terrifying-hooded-horror-woman-f59d17be392f4494a5b85d927df48ffd |
| Revenant, Shade | Human Skull | Sergey Egelsky | https://sketchfab.com/3d-models/human-skull-b0251e48e906418ebae34b7f811ca065 |
| Wendigo | Wendigo | DannyAg | https://sketchfab.com/3d-models/wendigo-28dea1b1f0eb4e348ab8a8afeae1b5ab |
| Skitter | Insectoid Monster Rig | DM-913 | https://sketchfab.com/3d-models/insectoid-monster-rig-01323e4b2563430f9da85cd255b6e176 |
| Nightwing | Bat Animation Fly | Zinaida.Kovrova | https://sketchfab.com/3d-models/bat-animation-fly-f72642a034744cf5966f29a85eba4d05 |
| Gate Warden | Grim Reaper Faceless Death Black Wings Poly | Pigcraft | https://sketchfab.com/3d-models/grim-reaper-faceless-death-black-wings-poly-aedbff3928964abb9ebabfdc94c9f435 |

If a model fails to load, the game falls back to the procedural creatures.

| File | What it does |
| --- | --- |
| `src/main.js` | AR session, room mapping, waves, shooting, game loop |
| `src/creatures.js` | Creature types and behaviour, sky portals |
| `src/weapon.js` | Blaster rules (ammo, fire rate, reload) and its SVG animations |
| `src/audio.js` | Synthesised positional sound |
| `src/fx.js` | Particles and laser tracers |
| `src/recorder.js` | Clip recorder: rebuilds each frame (camera + creatures + HUD) and mixes game sound with your mic |
| `src/hud.js`, `src/style.css` | On-screen HUD and menus |

Run locally with any static server, e.g. `python3 -m http.server`, then open `http://localhost:8000`.
AR itself needs HTTPS, which GitHub Pages provides.
