// The look of the panel, after qFlipper: orange on black, the screen at the left,
// the round pad and Back at the right, the status line below.
import { ICONS, textPath, widthOf, wrap } from './pixels'
import { isInk } from './screen'

export const ORANGE = '#ff8c29'
export const BROWN = '#4a1e00'
export const INK = '#000000'

/** A pressable rectangle, in the units of the canvas it belongs to. */
export type Zone = {
  key: string
  x: number
  y: number
  width: number
  height: number
  label?: string
}
export type Pad = {
  width: number
  height: number
  zones: Zone[]
  /** One see-through button over the drawing; its region is taller than it shows. */
  isTile?: true
}

const FULL_WIDTH = 820
const BARE_WIDTH = 602
const HEIGHT = 396
const ACTIONS_HEIGHT = 48 // the row of drawn buttons under the screen
const PERCENT = FULL_WIDTH / 100
// Across, the buttons keep to whole percents: a Box takes no finer share.
const PAD = { x: 83.5 * PERCENT, y: 143, r: 10.5 * PERCENT }
const BACK = { x: 92 * PERCENT, y: 257, r: 26 }
const BACK_REACH = 4 * PERCENT // a little past the drawn edge
const THIRD = (PAD.r * 2) / 3

/** The buttons under the screen, the last one ending where the screen does. */
const ACTIONS = [
  { key: 'connect', label: 'CONNECT', x: 4 * PERCENT, width: 21 * PERCENT },
  { key: 'copy', label: 'COPY', x: 27 * PERCENT, width: 12 * PERCENT },
  { key: 'screenshot', label: 'SAVE SCREENSHOT', x: 41 * PERCENT, width: 28 * PERCENT },
] as const
const ACTION = { y: 320, height: 42 }
/** Takes the place of Connect while there is a connection. */
const DISCONNECT = { key: 'disconnect', label: 'DISCONNECT' } as const
export type Action = (typeof ACTIONS)[number]['key'] | 'disconnect'
export const isAction = (key: string): key is Action =>
  key === DISCONNECT.key || ACTIONS.some(action => action.key === key)
/** What the button drawn in the place of `key` does now. */
export const shownKey = (key: string, isConnected: boolean) =>
  key === 'connect' && isConnected ? DISCONNECT.key : key

/** A see-through piece laid over the drawing, in the drawing's units. */
export type Tile = { key?: string; width: number; height: number }

const button = (key: string): Tile => ({ key, width: THIRD, height: THIRD })
const gap = (width: number): Tile => ({ width, height: 0 })

/**
 * The buttons over the drawing, row under row. The desktop app has no unit that
 * both a drawing and a Client count in, so each piece is a share of the width.
 */
export const TILES: Tile[][] = [
  [{ width: FULL_WIDTH, height: PAD.y - PAD.r }],
  [gap(PAD.x - PAD.r + THIRD), button('up')],
  [gap(PAD.x - PAD.r), button('left'), button('ok'), button('right')],
  [gap(PAD.x - PAD.r + THIRD), button('down')],
  [
    gap(BACK.x - BACK_REACH),
    {
      key: 'back',
      width: BACK_REACH * 2,
      height: BACK.y + BACK_REACH - (PAD.y + PAD.r),
    },
  ],
  [{ width: FULL_WIDTH, height: ACTION.y - (BACK.y + BACK_REACH) }],
  ACTIONS.flatMap(({ key, x, width }, i) => {
    const before = ACTIONS[i - 1]
    return [
      gap(x - (before ? before.x + before.width : 0)),
      { key, width, height: ACTION.height },
    ]
  }),
]

export const share = (width: number) => `${Math.round(width / PERCENT)}%`

/** An empty drawing: what gives a piece its height, whatever its width. */
export const blank = ({ width, height }: Tile) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"></svg>`

export const tilePad = (key: string): Pad => ({
  isTile: true,
  width: 1,
  height: 1,
  zones: [{ key, x: 0, y: 0, width: 1, height: 1 }],
})

const cell = (key: string, label: string, x: number, y: number): Zone => ({
  key,
  label,
  x,
  y,
  width: 5,
  height: 3,
})

/** The same pad in terminal cells. */
export const CELL_PAD: Pad = {
  width: 15,
  height: 13,
  zones: [
    cell('up', '▲', 5, 0),
    cell('left', '◀', 0, 3),
    cell('ok', 'OK', 5, 3),
    cell('right', '▶', 10, 3),
    cell('down', '▼', 5, 6),
    cell('back', '↩', 10, 10),
  ],
}

/** The ink of a frame as SVG path data, one bar for each run of pixels. */
function inkPath(base64: string): string {
  const data = atob(base64)
  let path = ''
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 128; x++) {
      if (!isInk(data, x, y)) continue
      const start = x
      while (x < 128 && isInk(data, x, y)) x++
      path += `M${start} ${y}h${x - start}v1H${start}z`
    }
  }
  return path
}

function buttons(held: string | undefined): string {
  const { x, y, r } = PAD
  const fill = (key: string) => (held === key ? ORANGE : 'none')
  const arrow = (key: string, turn: number) =>
    `<path d="M${x} ${y - 70}L${x + 15} ${y - 45}H${x - 15}z" transform="rotate(${turn} ${x} ${y})" fill="${fill(key)}"/>`
  const isBack = held === 'back'
  return `<g stroke="${ORANGE}" stroke-width="2" stroke-linejoin="round">
<circle cx="${x}" cy="${y}" r="${r}" fill="${BROWN}"/>
${arrow('up', 0)}${arrow('right', 90)}${arrow('down', 180)}${arrow('left', 270)}
<circle cx="${x}" cy="${y}" r="26" fill="${fill('ok')}"/>
<circle cx="${BACK.x}" cy="${BACK.y}" r="${BACK.r}" fill="${isBack ? ORANGE : BROWN}"/>
<path transform="translate(${BACK.x} ${BACK.y})" d="M-17 -7L-8 -15V-10H6A11 11 0 0 1 6 13H-10V6H5A4 4 0 0 0 5 -4H-8V1z" fill="none" stroke="${isBack ? INK : ORANGE}" stroke-width="1.5"/>
</g>`
}

const DOT = 2 // the side of a pixel of text, in the drawing's units

const pixels = (path: string, x: number, y: number, color: string) =>
  `<path transform="translate(${x} ${y}) scale(${DOT})" d="${path}" fill="${color}" shape-rendering="crispEdges"/>`

function actions(held: string | undefined, isConnected: boolean): string {
  return ACTIONS.map(({ x, width, ...action }) => {
    const { key, label } = action.key === 'connect' && isConnected ? DISCONNECT : action
    const isHeld = held === key
    const color = isHeld ? INK : ORANGE
    const middle = ACTION.y + ACTION.height / 2
    return `<rect x="${x}" y="${ACTION.y}" width="${width}" height="${ACTION.height}" rx="5" fill="${isHeld ? ORANGE : BROWN}" stroke="${ORANGE}" stroke-width="2"/>
${pixels(ICONS[key], x + 10, middle - 11, color)}
${pixels(textPath(label), x + 38, middle - 7, color)}`
  }).join('\n')
}

const MESSAGE_WIDTH = 240 // of the dark screen, in pixels of text
const MESSAGE_LINES = 12
const LINE_HEIGHT = 20

/** Why the screen is dark, in the middle of it. */
function message(text: string): string {
  const lines = wrap(text, MESSAGE_WIDTH).slice(0, MESSAGE_LINES)
  const top = 28 + (277 - lines.length * LINE_HEIGHT) / 2
  return lines
    .map((line, i) =>
      pixels(textPath(line), 301 - widthOf(line) * (DOT / 2), top + i * LINE_HEIGHT, ORANGE),
    )
    .join('\n')
}

export type Face = {
  /** The base64 framebuffer; none shows a dark screen. */
  data?: string
  status: string
  detail?: string
  held?: string
  /** Shown on the dark screen, where there is no frame. */
  problem?: string
  isConnected?: boolean
  /** False where nothing can be pressed on the drawing: the screen alone. */
  hasPad: boolean
}

export function drawFace(face: Face): string {
  const { data, status, detail = '', held, problem, isConnected = false, hasPad } = face
  const width = hasPad ? FULL_WIDTH : BARE_WIDTH
  const extra = hasPad ? ACTIONS_HEIGHT : 0
  const height = HEIGHT + extra
  const screen = data
    ? `<rect x="35" y="28" width="532" height="277" rx="9" fill="${ORANGE}" stroke="#a85a1c" stroke-width="3"/>
<path transform="translate(45 38.5) scale(4)" d="${inkPath(data)}" fill="${INK}" shape-rendering="crispEdges"/>`
    : `<rect x="35" y="28" width="532" height="277" rx="9" fill="${BROWN}" stroke="#a85a1c" stroke-width="3"/>
${problem ? message(problem) : ''}`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs><linearGradient id="shade" x2="0" y2="1"><stop stop-color="#000"/><stop offset="1" stop-color="#241000"/></linearGradient>
<pattern id="grid" width="26.6" height="26.6" patternUnits="userSpaceOnUse"><path d="M26.6 0H0V26.6" fill="none" stroke="#3a1a04" stroke-width="2"/></pattern></defs>
<rect width="${width}" height="${height}" rx="10" fill="#000"/>
<rect x="8" y="8" width="${width - 16}" height="${325 + extra}" rx="7" fill="url(#shade)"/>
<rect x="8" y="8" width="${width - 16}" height="${325 + extra}" rx="7" fill="url(#grid)" stroke="${ORANGE}" stroke-width="3"/>
${screen}
${hasPad ? buttons(held) + actions(held, isConnected) : ''}
<g transform="translate(0 ${extra})">
<rect x="8" y="345" width="${width - 16}" height="42" fill="${BROWN}"/>
${pixels(ICONS.info, 18, 355, ORANGE)}
${pixels(textPath(status), 50, 359, ORANGE)}
<g opacity="0.7">${pixels(textPath(detail), width - 20 - widthOf(detail) * DOT, 359, ORANGE)}</g>
</g>
</svg>`
}
