# Contributing

Bug reports, fixes and ideas are welcome. For a large change, open an issue first, so that we agree on it before you write the code.

## Reporting a bug

Open an [issue](https://github.com/navysuntum/sidefin/issues) with:

- your system and its processor, such as Ubuntu 24.04 on x86-64;
- the versions of Sidefin, of Claude Code (`claude --version`) and of the Flipper's firmware;
- where you use Claude Code: the terminal, the desktop app, VS Code or the mobile app;
- the last lines of the log in the pane. They may hold the name of your Flipper and paths of your computer: replace what you do not want to be public.

Sidefin has not yet been tried with a real Flipper on Linux or Windows, so reports from there help a lot, also when all works.

## Changing the code

How to run the mod from a clone, build the bridge and run the tests is in [Development](README.md#development). What to know about each part before you change it is in [`.claude/rules/`](.claude/rules/): Claude Code reads these files by itself, and they are as useful to people.

- **The mod** (`plugins/sidefin/`) needs no build. Look at a change to the pane in the terminal, the desktop app and VS Code if you can: each draws it differently.
- **The bridge** (`bridge/`) ships as built programs, which are committed. After a change to it run `bridge/release.sh` and commit what it built. That takes a Mac: without one, build and test for your own system, leave the built programs out of the pull request and say so in it.
- **Dependencies of the bridge**: after a change of `Cargo.lock` run `python3 bridge/licenses.py` and commit the result. The Linux programs are static, so a crate that needs a C library will not do.

## Pull requests

- One change in each, with a description of what it does and how you tested it, with a real Flipper or without.
- Add a test where one is possible, and a line to [CHANGELOG.md](CHANGELOG.md) under `## [Unreleased]` at the top if users will notice the change.
- All text in the mod and the docs is in English.
- CI must pass. It tests the bridge on macOS, Linux and Windows, and the mod.

Contributions are under the [MIT license](LICENSE) of the project.
