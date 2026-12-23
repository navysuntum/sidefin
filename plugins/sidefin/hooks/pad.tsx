import type { ClientSurface } from 'claude-code'

import type { Pad } from './face'

const LONG_PRESS_MS = 500
const KEYBOARD: Record<string, string> = {
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  return: 'ok',
  backspace: 'back',
}

type State = { held?: string; isLong: boolean; stop?: () => void }

/**
 * The buttons: a click is a short press, a hold is a long one. Zones with a
 * label are drawn here; the others lie, unseen, over a drawing of the pad.
 */
export default function Buttons(pad: Pad, surface: ClientSurface<State>) {
  const { Box, Text } = surface.elements
  const held = surface.state?.held

  // A tile is about square, and a cell at least 1/0.6 times as tall as wide.
  const columns = pad.isTile ? surface.columns + 1 : surface.columns
  const rows = pad.isTile ? columns * 0.6 : surface.rows

  const zoneAt = (event: { x: number; y: number; fine?: { x: number; y: number } }) => {
    const x = ((event.fine?.x ?? event.x + 0.5) / columns) * pad.width
    const y = ((event.fine?.y ?? event.y + 0.5) / rows) * pad.height
    return pad.zones.find(
      zone =>
        x >= zone.x && x < zone.x + zone.width && y >= zone.y && y < zone.y + zone.height,
    )?.key
  }

  surface.onPointer(event => {
    const now = surface.state
    if (event.type === 'down' && event.button === 'left') {
      now?.stop?.()
      const key = zoneAt(event)
      if (!key) return
      const stop = surface.every(LONG_PRESS_MS, () => {
        stop()
        surface.post({ key, press: 'long', isHeld: true })
        surface.setState({ held: key, isLong: true })
      })
      surface.post({ key, isHeld: true })
      surface.setState({ held: key, isLong: false, stop })
    } else if (event.type === 'up' && now?.held) {
      now.stop?.()
      const isShort = !now.isLong && zoneAt(event) === now.held
      surface.post({ key: now.held, isHeld: false, ...(isShort && { press: 'short' }) })
      surface.setState({ isLong: false })
    }
  })
  surface.onKey(event => {
    const key = KEYBOARD[event.key]
    if (key) surface.post({ key, press: event.shift ? 'long' : 'short', isHeld: false })
  })

  return (
    <Box width="100%" height="100%">
      {pad.zones.map(
        ({ key, label, x, y, width, height }) =>
          label && (
            <Box
              position="absolute"
              left={x}
              top={y}
              width={width}
              height={height}
              alignItems="center"
              justifyContent="center"
              backgroundColor={held === key ? '#ff8c29' : '#4a1e00'}
            >
              <Text bold color={held === key ? '#000000' : '#ff8c29'}>
                {label}
              </Text>
            </Box>
          ),
      )}
    </Box>
  )
}
