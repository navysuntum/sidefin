"""Writes the licenses of every crate the bridge is built from next to the binary.

Run after a change of Cargo.lock: python3 licenses.py
"""
import collections, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "plugins", "sidefin", "THIRD_PARTY_LICENSES.md")
OBJC2 = os.path.join(HERE, "licenses", "objc2-MIT.txt")
BOOST = os.path.join(HERE, "licenses", "BSL-1.0.txt")
TARGETS = [
    "aarch64-apple-darwin", "x86_64-apple-darwin",
    "aarch64-unknown-linux-musl", "x86_64-unknown-linux-musl", "x86_64-pc-windows-gnu",
]
# C libraries linked into the programs that are not for macOS.
RUNTIMES = [("musl (Linux)", "musl.txt"), ("MinGW-w64 runtime (Windows)", "mingw-w64-runtime.txt")]


def cargo(*args):
    return subprocess.run(["cargo", *args, "--locked"], cwd=HERE, check=True, capture_output=True, text=True).stdout


def texts(package):
    """The MIT text where a crate offers one, else all its license files; notices always."""
    root = os.path.dirname(package["manifest_path"])
    names = sorted(n for n in os.listdir(root) if re.match(r"(licen[sc]e|copying|unlicense|notice)", n, re.I)
                   and os.path.isfile(os.path.join(root, n)))
    notices = [n for n in names if n.lower().startswith("notice")]
    licenses = [n for n in names if n not in notices]
    chosen = [n for n in licenses if "mit" in n.lower()] or licenses
    files = [os.path.join(root, n) for n in chosen + notices]
    if not files and package["repository"] == "https://github.com/madsmtm/objc2":
        files = [OBJC2]  # its crates are published without the text
    if not files and package["license"] == "BSL-1.0":
        files = [BOOST]  # the same text for all, with no names in it
    return [open(f, encoding="utf-8").read().strip() for f in files]


def main():
    used = set()
    for target in TARGETS:
        tree = cargo("tree", "-e", "normal", "--target", target, "--prefix", "none", "-f", "{p}")
        used |= {tuple(line.split()[:2]) for line in tree.splitlines() if line.strip()}
    packages = [p for p in json.loads(cargo("metadata", "--format-version", "1"))["packages"]
                if (p["name"], "v" + p["version"]) in used and p["source"]]
    packages.sort(key=lambda p: (p["name"], p["version"]))

    holders, missing = collections.OrderedDict(), []
    for package in packages:
        name = f"{package['name']} {package['version']}"
        found = texts(package)
        if not found:
            missing.append(name)
        for text in found:
            holders.setdefault(text, []).append(name)
    for name, file in RUNTIMES:
        with open(os.path.join(HERE, "licenses", file), encoding="utf-8") as text:
            holders[text.read().strip()] = [name]

    lines = [
        "# Third-party licenses", "",
        "The programs in `bridge/` are built from the Rust crates below and the Rust standard library",
        "(MIT OR Apache-2.0, https://github.com/rust-lang/rust). Each holds only the crates of its system.",
        "Those for Linux also hold musl, and the one for Windows the MinGW-w64 runtime: their licenses are",
        "at the end. Where a crate offers a choice that includes MIT, it is used under MIT.", "",
        "`serialport` is under the Mozilla Public License 2.0 and is used unchanged. Its source is at the",
        "link in the table.", "",
        "This file is written by `bridge/licenses.py`.", "",
        "| Crate | License | Source |", "| --- | --- | --- |",
    ]
    for p in packages:
        lines.append(f"| {p['name']} {p['version']} | {p['license']} | https://crates.io/crates/{p['name']}/{p['version']} |")
    for text, names in holders.items():
        fence = "~~~~"
        lines += ["", "## " + ", ".join(names), "", fence + "text", text, fence]
    with open(OUT, "w", encoding="utf-8") as file:
        file.write("\n".join(lines) + "\n")
    print(f"{len(packages)} crates, {len(holders)} texts")
    if missing:
        sys.exit("no license text for: " + ", ".join(missing))


main()
