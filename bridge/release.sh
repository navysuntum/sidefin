#!/bin/sh
# Builds the bridges that ship with the mod and puts them where the mod runs them from.
# With no arguments: for every platform, on a Mac. Else for the platforms named, as darwin-arm64.
# The paths of this machine, which Rust writes into panic messages, are cut out.
set -eu
cd "$(dirname "$0")"

[ $# -gt 0 ] || set -- darwin-arm64 darwin-x64 linux-arm64 linux-x64 win32-x64

# Rust has all it needs to link a static Linux program, from any system.
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld
export CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld
# The oldest macOS for both kinds of Mac.
export MACOSX_DEPLOYMENT_TARGET=11.0

cargo_home=${CARGO_HOME:-$HOME/.cargo}
# The last match wins, so the widest path comes first.
export RUSTFLAGS="--remap-path-prefix=$HOME=/home --remap-path-prefix=$cargo_home=/cargo --remap-path-prefix=$PWD=/bridge"

for platform; do
  suffix=
  case $platform in
    darwin-arm64) target=aarch64-apple-darwin ;;
    darwin-x64) target=x86_64-apple-darwin ;;
    linux-arm64) target=aarch64-unknown-linux-musl ;;
    linux-x64) target=x86_64-unknown-linux-musl ;;
    win32-x64) target=x86_64-pc-windows-gnu suffix=.exe ;;
    *) echo "release.sh: no such platform: $platform" >&2; exit 2 ;;
  esac
  if [ "$platform" = win32-x64 ] && ! command -v x86_64-w64-mingw32-gcc >/dev/null; then
    echo "release.sh: the Windows bridge needs mingw-w64 (brew install mingw-w64)" >&2
    exit 1
  fi
  rustup target add "$target"
  cargo build --release --locked --target "$target"

  built=${CARGO_TARGET_DIR:-target}/$target/release/flipper-bridge$suffix
  if strings "$built" | grep -F "$HOME/"; then
    echo "release.sh: the binary for $platform still names paths of this machine" >&2
    exit 1
  fi
  # Not cp: macOS may kill a program whose file was overwritten in place.
  install -m 755 "$built" "../plugins/sidefin/bridge/flipper-bridge-$platform$suffix"
done
