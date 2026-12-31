---
paths:
  - "bridge/**"
---

# The bridge

- `device.rs` finds the port and refuses one another program holds (`lsof` on macOS, `/proc` on Linux; Windows itself opens a port once): opening it anyway would make the two steal each other's bytes.
- `rpc.rs` takes the Flipper from its command line into a protobuf RPC session. `Session::stop` must run on the way out, or the Flipper is left streaming. Never flush the port: `tcdrain` has no time limit and sometimes never returns.
- `main.rs` is one loop over requests, incoming frames (at most ten a second go out, repeats are dropped) and signals. Closed stdin counts as `quit`.
- `screen.rs` makes PNGs, `shot.rs` saves them (never over an existing file) or copies them. On Linux a copied picture is served by the bridge itself, so `Clipboard` lives as long as the loop.
- `proto/flipper.proto` is our own minimal schema: names are ours, numbers are the firmware's and must not change. Do not copy files from flipperzero-protobuf: it has no license. `build.rs` compiles it with no `protoc`.

## Building and testing

- `release.sh` builds for all systems on a Mac, or for those named, as `release.sh linux-x64`. The Linux programs are static (musl), so keep C libraries out of the dependencies; Windows needs `mingw-w64`.
- The names `flipper-bridge-<platform>` are in `release.sh`, `bridgePath` in `register.tsx`, `fake_flipper.py` and `ci.yml`.
- `release.sh` uses `install`, not `cp`: macOS may kill a program whose file was overwritten in place.
- After a change of `Cargo.lock` run `python3 bridge/licenses.py`: it rewrites the licenses that ship with the binary, and CI checks them.
- One unit test: `cargo test --locked png_is_turned_upright`.
- `tests/fake_flipper.py` plays a Flipper on a pty for the binary in the mod built for this machine, so run `release.sh` first. `FLIPPER_BRIDGE` names another binary, such as `darwin-x64` under Rosetta. Windows has no ptys: there CI runs the unit tests and a start of the bridge. It has no filter for a single test.
- With a Flipper connected, one frame to a PNG: `plugins/sidefin/bridge/flipper-bridge-darwin-arm64 snapshot out.png`.
