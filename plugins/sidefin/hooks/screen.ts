const WIDTH = 128
const HEIGHT = 64
// Braille dots by column, then row, as Unicode numbers them.
const DOTS = [
  [0x01, 0x02, 0x04, 0x40],
  [0x08, 0x10, 0x20, 0x80],
] as const

/** Whether a pixel of the decoded framebuffer is dark: eight-row pages, LSB on top. */
export function isInk(data: string, x: number, y: number): boolean {
  return ((data.charCodeAt((y >> 3) * WIDTH + x) >> (y & 7)) & 1) === 1
}

/** The base64 framebuffer (1024 bytes) as 16 lines of 64 braille characters. */
export function toBraille(base64: string): string[] {
  const data = atob(base64)
  const lines: string[] = []
  for (let top = 0; top < HEIGHT; top += 4) {
    let line = ''
    for (let left = 0; left < WIDTH; left += 2) {
      let code = 0x2800
      DOTS.forEach((column, dx) =>
        column.forEach((dot, dy) => {
          if (isInk(data, left + dx, top + dy)) code |= dot
        }),
      )
      line += String.fromCharCode(code)
    }
    lines.push(line)
  }
  return lines
}
