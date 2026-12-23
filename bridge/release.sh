#!/bin/sh
# Builds the bridge that ships with the mod and puts it where the mod runs it from.
# The paths of this machine, which Rust writes into panic messages, are cut out.
set -eu
cd "$(dirname "$0")"

cargo_home=${CARGO_HOME:-$HOME/.cargo}
# The last match wins, so the widest path comes first.
RUSTFLAGS="--remap-path-prefix=$HOME=/home --remap-path-prefix=$cargo_home=/cargo --remap-path-prefix=$PWD=/bridge" \
  cargo build --release --locked

built=target/release/flipper-bridge
if strings "$built" | grep -F "$HOME/"; then
  echo "release.sh: the binary still names paths of this machine" >&2
  exit 1
fi
# Not cp: macOS may kill a program whose file was overwritten in place.
install -m 755 "$built" ../plugins/sidefin/bridge/flipper-bridge
