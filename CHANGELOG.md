# Changelog

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.5.0] - 2026-12-31

### Added

- Support for Macs with Intel, Linux (x86-64 and ARM64) and Windows (x86-64). The mod picks the right bridge by itself.
- On Linux, the pane explains what to do when there is no permission to open the port.

## [0.4.0] - 2026-12-26

The first public release, for Macs with Apple Silicon.

### Added

- `/flipper`: a pane with the live screen of the Flipper Zero, its buttons and a log.
- `/flipper-screenshot` and the "Save screenshot" button: the screen as a PNG. "Copy" puts it on the clipboard.
- The `flipper_screenshot` tool, with which Claude takes a screenshot by itself.
- Settings for the port and for the scale, folder and colors of screenshots.

[0.5.0]: https://github.com/navysuntum/sidefin/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/navysuntum/sidefin/releases/tag/v0.4.0
