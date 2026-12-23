---
paths:
  - "bridge/**"
---

# The bridge

- `device.rs` finds the port and refuses one another program holds (`lsof`): opening it anyway would make the two steal each other's bytes.
- `rpc.rs` takes the Flipper from its command line into a protobuf RPC session. `Session::stop` must run on the way out, or the Flipper is left streaming. Never flush the port: `tcdrain` has no time limit and sometimes never returns.
- `main.rs` is one loop over requests, incoming frames (at most ten a second go out, repeats are dropped) and signals. Closed stdin counts as `quit`.
- `screen.rs` makes PNGs, `shot.rs` saves them (never over an existing file) or copies them.
- `proto/flipper.proto` is our own minimal schema: names are ours, numbers are the firmware's and must not change. Do not copy files from flipperzero-protobuf: it has no license. `build.rs` compiles it with no `protoc`.

## Building and testing

- `release.sh` uses `install`, not `cp`: macOS may kill a program whose file was overwritten in place.
- After a change of `Cargo.lock` run `python3 bridge/licenses.py`: it rewrites the licenses that ship with the binary, and CI checks them.
- One unit test: `cargo test --locked png_is_turned_upright`.
- `tests/fake_flipper.py` plays a Flipper on a pty for the binary in `target/release`, so build first. `FLIPPER_BRIDGE` names another binary, such as the one that ships. It has no filter for a single test.
- With a Flipper connected, one frame to a PNG: `bridge/target/release/flipper-bridge snapshot out.png`.
