import type { ClientSurface } from 'claude-code'

import { BROWN, ORANGE } from './face'

export type Log = {
  lines: string[]
  /** How many lines came before the first of these and are kept no more. */
  dropped: number
  /** Rows the wheel has asked for so far, where the surface tells of it. */
  wheeled: number
}
/** `top` counts from the first line there ever was; none follows the newest. */
type State = {
  top?: number
  wheeled: number
  drag?: { isThumb: boolean; y: number; top: number }
}

const BAR = 2 // columns at the right that take hold of the scrollbar

/**
 * The log, in a window of its own: neither a graphical surface nor a Client has
 * a part that scrolls. It moves by the bar, by dragging the text and by keys.
 */
export default function LogView(log: Log, surface: ClientSurface<State>) {
  const { Box, Text } = surface.elements
  const { lines, dropped } = log
  const rows = Math.max(1, Math.floor(surface.rows))
  const last = dropped + Math.max(0, lines.length - rows)
  const room = last - dropped

  const state = surface.state ?? { wheeled: log.wheeled }
  const clamp = (top: number) => Math.max(dropped, Math.min(last, Math.round(top)))
  const topOf = (now: State) => clamp((now.top ?? last) + log.wheeled - now.wheeled)
  const top = topOf(state)

  /** At the end the window follows new lines again. */
  const move = (to: number, drag?: State['drag']) => {
    const next = clamp(to)
    surface.setState({ top: next < last ? next : undefined, wheeled: log.wheeled, drag })
  }
  if (!surface.state || state.wheeled !== log.wheeled) move(top, state.drag)

  const thumb = Math.max(1, Math.round((rows * rows) / Math.max(rows, lines.length)))
  const free = rows - thumb

  surface.onPointer(event => {
    const now = surface.state ?? state
    const y = event.fine?.y ?? event.y + 0.5
    if (event.type === 'down' && event.button === 'left') {
      const at = topOf(now)
      const isThumb = event.x >= surface.columns - BAR
      const start = room ? ((at - dropped) / room) * free : 0
      // A press on the bar outside the thumb brings its middle there first.
      const isOff = isThumb && (y < start || y > start + thumb)
      const to = isOff && free ? clamp(dropped + ((y - thumb / 2) / free) * room) : at
      move(to, { isThumb, y, top: to })
    } else if (event.type === 'move' && now.drag) {
      const { isThumb, y: from, top: held } = now.drag
      const by = isThumb ? (free ? ((y - from) / free) * room : 0) : from - y
      move(held + by, now.drag)
    } else if (event.type === 'up' && now.drag) move(topOf(now))
  })
  surface.onKey(event => {
    const at = topOf(surface.state ?? state)
    const to: Record<string, number> = {
      up: at - 1,
      down: at + 1,
      pageup: at - rows,
      pagedown: at + rows,
      home: dropped,
      end: last,
    }
    const target = to[event.key]
    if (target !== undefined) move(target)
  })

  return (
    <Box width="100%" height="100%" flexDirection="column" overflow="hidden">
      {lines.slice(top - dropped, top - dropped + rows).map(line => (
        <Box height={1} flexShrink={0} paddingRight={BAR}>
          <Text color={ORANGE} wrap="truncate-end">
            {line || ' '}
          </Text>
        </Box>
      ))}
      {room > 0 && (
        <Box position="absolute" top={0} right={0} width={1} height={rows} backgroundColor={BROWN} />
      )}
      {room > 0 && (
        <Box
          position="absolute"
          top={Math.round(((top - dropped) / room) * free)}
          right={0}
          width={1}
          height={thumb}
          backgroundColor={ORANGE}
        />
      )}
    </Box>
  )
}
