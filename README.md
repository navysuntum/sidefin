# Sidefin

The screen and buttons of a Flipper Zero in a side pane of Claude Code.

- `/flipper` opens a pane with the live 128×64 screen and the ↑ ↓ ← → OK Back buttons.
- `/flipper-screenshot` saves the screen as a PNG.
- Claude can take a screenshot and look at it by itself, with the `flipper_screenshot` tool.

<img src="docs/pane.png" width="600" alt="The pane: the screen, the round pad and Back, the buttons Disconnect, Copy and Save screenshot, and the log">

Sidefin is an unofficial project. It is not affiliated with or endorsed by Flipper Devices Inc. or Anthropic. Flipper Zero is a trademark of its owner.

## Requirements

- One of these systems:
  - macOS 11 or later, Apple Silicon or Intel;
  - Linux, x86-64 or ARM64, any distribution (see [Linux](#linux));
  - Windows 10 or later, x86-64. On ARM the same bridge runs through emulation.
- Claude Code. Tested with 2.1.357.
- A Flipper Zero connected over USB.

## Installation

```bash
claude plugin marketplace add navysuntum/sidefin
```

```bash
claude plugin install sidefin@sidefin
```

Start a new session, or run `/reload-plugins` in the terminal, then type `/flipper`.

To turn the mod on in one project only, run the second command in its folder with `--scope local`.

Update:

```bash
claude plugin marketplace update sidefin
```

```bash
claude plugin update sidefin@sidefin
```

Remove:

```bash
claude plugin uninstall sidefin@sidefin
```

```bash
claude plugin marketplace remove sidefin
```

## Linux

The port of the Flipper, such as `/dev/ttyACM0`, usually belongs to a group that you have to be in. If the pane says there is no permission to open it, look up the group and add yourself to it, then log out and in:

```bash
stat -c %G /dev/ttyACM0
```

```bash
sudo usermod -aG dialout $USER
```

The group is `dialout` on Debian, Ubuntu and Fedora, and `uucp` on Arch.

A copied screenshot stays on the clipboard while the pane is connected. To keep it for longer, use a clipboard manager.

In WSL a USB device is not there until it is passed through with [usbipd-win](https://learn.microsoft.com/en-us/windows/wsl/connect-usb).

## The pane

- The screen is on the left, a round pad with OK in its center and Back are on the right, and the status and the port are at the bottom. A pressed button lights up.
- Click a button for a short press. Hold it for 0.5 s or more for a long one.
- After a click on the pane the keyboard works too: arrows, Enter (OK) and Backspace (Back). With Shift the press is long.
- In the terminal the screen and buttons are drawn with characters. The buttons stand to the right of the screen if the pane has 82 columns, and under it if not.
- VS Code and the mobile app have no holding, so there are two rows of buttons instead of the pad: "Short press" and "Long press".
- "Disconnect" stops the stream and frees the port, and the pane stays open. "Connect" takes its place.
- Closing the pane or leaving the session also stops the stream and frees the port.

Only one program can hold the port. If it is busy (qFlipper, `ufbt cli`, a logging script), Sidefin leaves it alone and says in the pane who holds it (Windows does not tell which program that is). Close that program and press "Connect".

## The log

The last 8 lines of the log are always visible under the screen: the opening of the port, requests to the Flipper and its answers, errors, screenshots. The last 300 lines are kept, and disconnecting does not clear them.

- Scroll with the slider on the right or by dragging the text. After a click on the log, ↑ ↓, Page Up, Page Down, Home and End work.
- The mouse wheel scrolls the log in the terminal only. In the desktop app it moves the whole pane.
- At the bottom the log follows new lines; higher up it stays where it is.
- VS Code and the mobile app show the last 8 lines, with no scrolling.

## Screenshots

- "Save screenshot" and `/flipper-screenshot` save the last frame as a PNG and show its full path.
- "Copy" puts the same picture on the clipboard and makes no file.
- For the `flipper_screenshot` tool, the pane must be open and connected.

The file holds the screen alone. If the app on the Flipper is turned, the picture is turned to read upright: a vertical app gives 256×512. A file is named like `flipper_2026-12-22_14-30-05.png`; if the name is taken, `_2`, `_3` and so on is added.

## Settings

| Setting | What it sets | Default |
| --- | --- | --- |
| `port` | the serial port, such as `/dev/cu.usbmodemflip_Name1`, `/dev/ttyACM0` or `COM3`; needed only with several Flippers | found automatically |
| `scale` | screenshot scale: 1, 2, 3, 4, 5, 6, 8, 10 or 16 | `4` (512×256) |
| `folder` | screenshot folder: a full path or one from `~/` | `~/Pictures/Flipper` |
| `colors` | `panel` (as in the pane) or `mono` (black on white) | `panel` |

Set them when you install, for example:

```bash
claude plugin install sidefin@sidefin --config scale=8 --config colors=mono
```

A changed setting reloads the mod. If the pane has disconnected, press "Connect".

## Development

| Folder | What is in it |
| --- | --- |
| `bridge/` | the bridge in Rust: it talks to the Flipper over USB and to the mod over stdin/stdout |
| `plugins/sidefin/` | the mod, with the built bridges in `bridge/`, one for each system |
| `.claude-plugin/marketplace.json` | the `sidefin` marketplace |

To run the mod from a clone, add the clone as the marketplace instead of the GitHub repository. Claude Code then reads the mod straight from the folder:

```bash
claude plugin marketplace add ./sidefin
```

Build the bridges for all systems and put them into the mod. This needs a Mac with Rust from rustup, and `brew install mingw-w64` for the Windows one:

```bash
bridge/release.sh
```

Or build for one system only, on a Mac or on that system: `darwin-arm64`, `darwin-x64`, `linux-arm64`, `linux-x64` or `win32-x64`:

```bash
bridge/release.sh linux-x64
```

Run the tests, with no Flipper needed. `fake_flipper.py` checks the bridge in the mod for your system, and does not run on Windows:

```bash
(cd bridge && cargo test --locked && python3 tests/fake_flipper.py)
```

```bash
claude plugin test plugins/sidefin
```

The line format between the bridge and the mod is described at the top of `bridge/src/main.rs`.

## License

[MIT](LICENSE). The licenses of the libraries built into the bridge are in [THIRD_PARTY_LICENSES.md](plugins/sidefin/THIRD_PARTY_LICENSES.md).
