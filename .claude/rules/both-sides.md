---
paths:
  - "bridge/src/main.rs"
  - "bridge/src/screen.rs"
  - "plugins/sidefin/hooks/{register.tsx,face.ts,screen.ts}"
  - "plugins/sidefin/tests/**"
---

# What the bridge and the mod share

- The protocol is documented at the top of `bridge/src/main.rs`. Its other side is `BridgeEvent`, `receive`, `press` and `take` in `register.tsx`. Change both together, and the fake bridge in `plugins/sidefin/tests/flipper.test.tsx`.
- A framebuffer is 1024 bytes in eight-row pages, lowest bit on top, always laid out as the physical screen. The app's orientation comes in a separate field: screenshots are turned upright by it, while the pane is not, so that its arrows match the physical buttons.
- The panel's orange is defined twice and must stay equal: `ORANGE` in `face.ts` and `Colors::Panel` in `screen.rs`.
