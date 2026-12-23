---
paths:
  - "plugins/sidefin/**"
  - ".claude-plugin/**"
---

# The mod

- `register.tsx` holds all the hooks and the state, in module variables: the current `run` (one bridge process), `frame`, `problem`. A reload, which a changed setting causes, starts them over. `connect` waits for `ending`, so that the previous bridge has let go of the port.
- The pane is drawn four ways. Desktop: one SVG with see-through `Client` tiles over it. Terminal: braille characters and a cell pad. VS Code: the SVG with native buttons. Mobile: braille with native buttons. A new control needs its place in each.
- `face.ts` draws the SVG. `TILES` must match what is drawn: rows stack from the top, and widths are whole percents of `FULL_WIDTH`, since the desktop app has no unit shared by a drawing and a `Client`.
- `pad.tsx` runs on the surface, not with the hooks: it times holds and posts `{ key, press, isHeld }`, heard by the `ui.message` hook.
- `log.tsx` also runs on the surface: the log's window, with its own scrollbar, since only the terminal has a part of a pane that scrolls. The lines come from the hooks as props. The wheel comes through the `ui.scroll` hook, in the terminal alone, which finds the log by its row: `logPlace` must match what is drawn above it.
- `pixels.ts` is the pixel font and icons for all text in the SVG. ASCII only: any other character draws as a box.
- Settings are `userConfig` in `plugin.json`, read once in `register`.
- `LICENSE` is also in `plugins/sidefin/`, since an installed plugin is that folder alone.

## Testing

- `claude plugin test` has no filter for a single test.
- `validate` reports a missing icon. That is a wish of the public plugin directory, not a fault of the mod.
- With a clone added as the marketplace, Claude Code reads the mod straight from it: changes show in a new session or after `/reload-plugins`, with no reinstall.
