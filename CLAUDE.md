# CLAUDE.md

Sidefin is a Claude Code mod that shows a Flipper Zero's screen and buttons in a pane (`/flipper`) and takes screenshots (`/flipper-screenshot`, the `flipper_screenshot` tool). Use, settings, installation and development setup are in `README.md`.

Two processes talk in JSON, one object a line, over stdin/stdout:

- `bridge/` (Rust) does what the mod's sandbox cannot: the serial port, files, the clipboard.
- `plugins/sidefin/` (TypeScript) is the mod: hooks, state and the pane. It ships with the built bridges.

Details of each side are in `.claude/rules/`, and load with the files they are about.

## Commands

Run from the repository root.

```bash
bridge/release.sh                                                  # build the bridges for all systems, put them into the mod
(cd bridge && cargo test --locked && python3 tests/fake_flipper.py)  # test the built bridge, no Flipper needed
claude plugin validate plugins/sidefin && claude plugin test plugins/sidefin
```

## Always

- After any change to the bridge run `bridge/release.sh`: the binaries in the mod, one for each system, are committed. Never put a plain `cargo build` there, since it holds the paths of this machine.
- All text of the mod and the docs is in English.
