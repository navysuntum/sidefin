// Text and icons made of square pixels, as SVG path data.

/** ASCII from the space on: five columns a glyph, the lowest bit on top, bit 7 a descender. */
const GLYPHS = `
0000000000 00005F0000 0007000700 147F147F14 242A7F2A12 2313086462 3649562050 0000070000
001C224100 0041221C00 2A1C7F1C2A 08083E0808 0080600000 0808080808 0000400000 2010080402
3E5149453E 00427F4000 7249494946 2141494D33 1814127F10 2745454539 3C4A494931 4121110907
3649494936 464949291E 0000140000 0080680000 0008142241 1414141414 0041221408 0201590906
3E415D594E 7E1111117E 7F49494936 3E41414122 7F4141413E 7F49494941 7F09090901 3E41415173
7F0808087F 00417F4100 2040413F01 7F08142241 7F40404040 7F021C027F 7F0408107F 3E4141413E
7F09090906 3E4151215E 7F09192946 2649494932 01017F0101 3F4040403F 1F2040201F 3F4038403F
6314081463 0304780403 6151494543 007F414100 0204081020 0041417F00 0402010204 4040404040
0001020000 2054545478 7F48444438 3844444428 384444487F 3854545418 00087E0902 18A4A4A47C
7F08040478 00447D4000 4080847D00 7F10284400 00417F4000 7C04780478 7C08040478 3844444438
FC24242418 18242424FC 7C08040408 4854545424 04043F4424 3C4040207C 1C2040201C 3C4030403C
4428102844 1CA0A0A07C 4464544C44 0008364100 00007F0000 0041360800 0201020402`
  .trim()
  .split(/\s+/)
const UNKNOWN = '7F4141417F'
const SPACE = [0, 0, 0]

function columnsOf(char: string): number[] {
  if (char === ' ') return SPACE
  const hex = GLYPHS[char.charCodeAt(0) - 32] ?? UNKNOWN
  const columns = (hex.match(/../g) ?? []).map(pair => parseInt(pair, 16))
  // No wider than its ink, so an `I` takes less room than an `M`.
  while (columns[0] === 0) columns.shift()
  while (columns.at(-1) === 0) columns.pop()
  return columns
}

/** The width of a line in pixels. */
export const widthOf = (text: string) =>
  [...text].reduce((sum, char) => sum + columnsOf(char).length + 1, -1)

/** A line of text, capitals seven pixels tall, its top left corner at 0, 0. */
export function textPath(text: string): string {
  let path = ''
  let x = 0
  for (const char of text) {
    for (const column of columnsOf(char)) {
      for (let y = 0; y < 8; y++) if ((column >> y) & 1) path += `M${x} ${y}h1v1h-1z`
      x++
    }
    x++
  }
  return path
}

/** The text in lines no wider than `width`; a word too long for one is cut. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (let word of text.split(/\s+/).filter(Boolean)) {
    if (line && widthOf(`${line} ${word}`) <= width) {
      line += ` ${word}`
      continue
    }
    if (line) lines.push(line)
    while (widthOf(word) > width) {
      let end = word.length - 1
      while (end > 1 && widthOf(word.slice(0, end)) > width) end--
      lines.push(word.slice(0, end))
      word = word.slice(end)
    }
    line = word
  }
  return line ? [...lines, line] : lines
}

const icon = (rows: string) =>
  rows
    .trim()
    .split('\n')
    .flatMap((row, y) =>
      [...row].map((dot, x) => (dot === '#' ? `M${x} ${y}h1v1h-1z` : '')),
    )
    .join('')

export const ICONS = {
  info: icon(`
.#########.
#.........#
#....#....#
#.........#
#...##....#
#....#....#
#....#....#
#....#....#
#...###...#
#.........#
.#########.`),
  screenshot: icon(`
.#########.
#..#...#..#
#..#...#..#
#..#####..#
#.........#
#....#....#
#...###...#
#....#....#
#.........#
#.........#
.#########.`),
  copy: icon(`
...#######.
...#.....#.
...#.....#.
#######..#.
#.....#..#.
#.....#..#.
#.....#..#.
#.....####.
#.....#....
#.....#....
#######....`),
  connect: icon(`
...#...#...
...#...#...
...#...#...
.#########.
.#.......#.
.#.......#.
.#.......#.
..#.....#..
...#####...
.....#.....
.....#.....`),
  disconnect: icon(`
...#...#...
...#...#...
.#########.
.#.......#.
.#..#.#..#.
.#...#...#.
.#..#.#..#.
..#.....#..
...#####...
.....#.....
.....#.....`),
}
