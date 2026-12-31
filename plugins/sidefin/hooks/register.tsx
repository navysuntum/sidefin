import type { Child, EngineInterface, Register } from 'claude-code'

import {
  type Action,
  blank,
  BROWN,
  CELL_PAD,
  drawFace,
  INK,
  isAction,
  ORANGE,
  share,
  shownKey,
  tilePad,
  TILES,
} from './face'
import type { Log } from './log'
import { toBraille } from './screen'

const PANE = 'flipper'
const TITLE = 'Flipper Zero'
const TOOL = 'flipper_screenshot'
const QUIT_MS = 2000
const ANSWER_MS = 5000
const TOAST_MS = 8000
const KEYS = [
  { name: 'up', label: '↑' },
  { name: 'down', label: '↓' },
  { name: 'left', label: '←' },
  { name: 'right', label: '→' },
  { name: 'ok', label: 'OK' },
  { name: 'back', label: 'Back' },
] as const
const SCREEN_COLUMNS = 66 // 64 braille characters and the frame
const SCREEN_ROWS = 18
const LOG_ROWS = 8 // of the log to be seen at once
const LOG_KEPT = 300
const LOG_WIDTH = 200 // characters of a line, so that a full log fits in the props

type Frame = { data: string }
type BridgeEvent =
  | { type: 'ready'; port: string }
  | ({ type: 'frame' } & Frame)
  | { type: 'saved'; id: number; path: string }
  | { type: 'copied'; id: number }
  | { type: 'failed'; id: number; message: string }
  | { type: 'log'; message: string }
  | { type: 'error'; message: string; fatal: boolean }
  | { type: 'closed' }
/** One bridge process, from its start to the port being free again. */
type Run = { token?: Child; isClosing: boolean; done: Promise<void> }

let run: Run | undefined
let ending: Promise<void> = Promise.resolve()
let frame: Frame | undefined
let port: string | undefined
let problem: string | undefined
let chosenPort = ''
let style = { scale: 4, colors: 'panel' }
let folder = ''
type Answer = Extract<BridgeEvent, { id: number }>
/** The pictures asked of the bridge and not answered yet. */
const asked = new Map<number, (answer: Answer) => void>()
let lastId = 0
/** What the panel's log shows; it outlives a connection. */
let log: Log = { lines: [], dropped: 0, wheeled: 0 }
/** The rows of the terminal's pane that hold the log, and the row it shows first. */
let logPlace = { row: 0, offset: 0 }
/** The button drawn as pressed. */
let held: string | undefined

function redraw($: EngineInterface) {
  $.ui.invalidate('ui.render')
}

function note($: EngineInterface, text: string) {
  const lines = [...log.lines, text.replace(/\s+/g, ' ').slice(0, LOG_WIDTH)]
  const extra = Math.max(0, lines.length - LOG_KEPT)
  log = { ...log, lines: lines.slice(extra), dropped: log.dropped + extra }
  redraw($)
}

function fail($: EngineInterface, message: string) {
  problem = message
  note($, `[ERROR] ${message}`)
}

function receive($: EngineInterface, line: string, isClosing: boolean) {
  if (!line.trim()) return
  const event = JSON.parse(line) as BridgeEvent
  if (event.type === 'log') return note($, event.message)
  if (isClosing) return
  if ('id' in event) {
    asked.get(event.id)?.(event)
    return
  }
  if (event.type === 'ready') port = event.port
  else if (event.type === 'frame') {
    frame = event
    problem = undefined
  } else if (event.type === 'error') fail($, event.message)
  redraw($)
}

/** The bridge built for this machine; throws where there is none. */
async function bridgePath($: EngineInterface): Promise<string> {
  const { sysname, machine } = await $.session.machine()
  const cpu = /^(arm64|aarch64)$/i.test(machine) ? 'arm64' : /^(x86_64|x64|amd64)$/i.test(machine) ? 'x64' : ''
  const file = {
    Darwin: cpu && `darwin-${cpu}`,
    Linux: cpu && `linux-${cpu}`,
    Windows_NT: cpu && 'win32-x64.exe', // Windows on ARM runs it too
  }[sysname]
  if (!file) throw new Error(`Sidefin has no bridge for ${sysname} on ${machine}`)
  return `${$.plugin.root}/bridge/flipper-bridge-${file}`
}

async function follow($: EngineInterface, mine: Run) {
  try {
    const { token } = await $.process.open({
      argv: [
        await bridgePath($),
        ...(chosenPort ? ['--port', chosenPort] : []),
      ],
    })
    mine.token = token
    if (mine.isClosing) await quit($, token)
    let rest = ''
    for (;;) {
      const piece = await $.process.read({ token })
      if ('exit' in piece) break
      if (!('text' in piece) || piece.stream !== 'stdout') continue
      const lines = (rest + piece.text).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) receive($, line, mine.isClosing)
    }
    await $.process.close({ token }).catch(() => {})
    if (!mine.isClosing && !problem) fail($, 'The bridge stopped unexpectedly')
  } catch (error) {
    if (!mine.isClosing) fail($, `The bridge does not work: ${String(error)}`)
  }
  if (run === mine) {
    run = undefined
    frame = undefined
    redraw($)
  }
}

async function connect($: EngineInterface) {
  await ending // the previous bridge may still be letting go of the port
  if (run) return
  frame = port = problem = held = undefined
  const mine: Run = { isClosing: false, done: Promise.resolve() }
  run = mine
  mine.done = follow($, mine)
  redraw($)
}

async function quit($: EngineInterface, token: Child) {
  await $.process.send({ token, text: '{"cmd":"quit"}\n' }).catch(() => {})
}

/** Asks the bridge to stop the stream and free the port; kills a stuck one. */
function disconnect($: EngineInterface): Promise<void> {
  const mine = run
  if (!mine) return ending
  mine.isClosing = true
  run = undefined
  frame = port = problem = held = undefined
  redraw($)
  ending = (async () => {
    if (mine.token) await quit($, mine.token)
    await Promise.race([mine.done, $.clock.sleep(QUIT_MS)])
    if (mine.token) await $.process.close({ token: mine.token }).catch(() => {})
  })()
  return ending
}

/** Why there is no picture to take now; nothing when there is one. */
function whyNoFrame(): string | undefined {
  if (!run)
    return problem
      ? `The connection to the Flipper is lost: ${problem}. Press Connect in the /flipper panel.`
      : 'The Flipper is not connected. Open the panel with /flipper.'
  if (!frame)
    return problem
      ? `There is no frame from the Flipper: ${problem}`
      : 'There is no frame from the Flipper yet. Wait until the panel shows its screen.'
}

/** Has the bridge save or copy the last frame; throws a text for the person. */
async function take($: EngineInterface, cmd: 'screenshot' | 'copy'): Promise<string> {
  const failure = cmd === 'copy' ? 'Could not copy the screenshot' : 'Could not save the screenshot'
  const reason = whyNoFrame()
  const mine = run
  if (reason || !mine?.token) throw new Error(reason ?? 'The Flipper is not connected.')
  const id = ++lastId
  const answered = new Promise<Answer>(resolve => asked.set(id, resolve))
  try {
    const request = { cmd, id, ...style, ...(cmd === 'screenshot' && { folder }) }
    await $.process
      .send({ token: mine.token, text: `${JSON.stringify(request)}\n` })
      .catch(() => {}) // a bridge that is gone ends `done`
    const answer = await Promise.race([
      answered,
      mine.done.then(() => 'gone' as const),
      $.clock.sleep(ANSWER_MS).then(() => 'late' as const),
    ])
    if (answer === 'gone') throw new Error(`${failure}: the connection to the Flipper is lost.`)
    if (answer === 'late') throw new Error(`${failure}: the bridge did not answer in 5 seconds.`)
    if (answer.type === 'failed') throw new Error(`${failure}: ${answer.message}`)
    return answer.type === 'saved' ? answer.path : ''
  } finally {
    asked.delete(id)
  }
}

const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function announce($: EngineInterface, text: string) {
  $.ui.toast(text, { timeoutMs: TOAST_MS })
  note($, `[SCREEN] ${text}`)
  return text
}

async function save($: EngineInterface): Promise<string> {
  const path = await take($, 'screenshot')
  announce($, `Screenshot saved: ${path}`)
  return path
}

/** What a button does: the outcome, good or bad, is a toast. */
async function act($: EngineInterface, action: Action) {
  if (action === 'connect') return connect($)
  if (action === 'disconnect') return disconnect($)
  try {
    if (action === 'screenshot') await save($)
    else {
      await take($, 'copy')
      announce($, 'Screenshot copied to the clipboard')
    }
  } catch (error) {
    announce($, textOf(error))
  }
}

async function press($: EngineInterface, key: string, kind: string) {
  if (!run?.token || !port) return
  const text = JSON.stringify({ cmd: 'input', key, press: kind })
  await $.process.send({ token: run.token, text: `${text}\n` }).catch(() => {})
}

export const register: Register = (on, options) => {
  chosenPort = typeof options.port === 'string' ? options.port.trim() : ''
  style = {
    scale: Number(options.scale) || 4,
    colors: options.colors === 'mono' ? 'mono' : 'panel',
  }
  folder = typeof options.folder === 'string' ? options.folder.trim() : ''

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'flipper',
      description: 'Open the screen and buttons of the Flipper Zero',
    })
    await $.command.register({
      name: 'flipper-screenshot',
      description: 'Save the screen of the Flipper Zero as a PNG',
    })
    await $.tool.register({
      name: TOOL,
      title: 'Flipper screenshot',
      description:
        "Saves what the connected Flipper Zero's screen shows now as a new PNG file and returns its full path. " +
        'To see the screen, open that path with the Read tool. ' +
        'The Flipper panel must be open and connected: if it is not, the error says so, and the user opens it with /flipper.',
      searchHint: 'Flipper Zero screen screenshot PNG',
    })
    return next(e)
  })

  on('command.run', { command: 'flipper' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: TITLE, columns: 84, rows: 30 })
    if (!opened.isPlaced) {
      await $.ui.close({ id: PANE })
      return { text: `There is nowhere to show the Flipper panel: ${opened.reason}` }
    }
    await connect($)
    return { text: 'The Flipper panel is open.' }
  })

  on('command.run', { command: 'flipper-screenshot' }, async $ => {
    try {
      return { text: `Screenshot saved: ${await save($)}` }
    } catch (error) {
      return { text: announce($, textOf(error)) }
    }
  })

  on('tool.run', { tool: 'mcp__sidefin__flipper_screenshot' }, async $ => {
    try {
      return { result: { path: await save($) } }
    } catch (error) {
      return { deny: textOf(error) }
    }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    const closed = await next(e)
    await disconnect($)
    return closed
  })

  on('session.end', async ($, e, next) => {
    // The pane and its bridge live on through a /clear.
    if (e.reason !== 'clear') await disconnect($)
    return next(e)
  })

  on('ui.message', { requestId: PANE }, async ($, e, next) => {
    const { key, press: kind, isHeld } = e.data as {
      key: string
      press?: string
      isHeld: boolean
    }
    const pressed = isHeld ? key : undefined
    if (held !== pressed) {
      held = pressed
      redraw($)
    }
    if (kind && isAction(key)) await act($, key)
    else if (kind) await press($, key, kind)
    return next(e)
  })

  // Only the terminal says where the wheel is; elsewhere the whole pane scrolls.
  on('ui.scroll', { requestId: PANE }, ($, e, next) => {
    const row = e.pointer ? e.pointer.row + logPlace.offset - logPlace.row : -1
    if (row < 0 || row >= LOG_ROWS) return next(e)
    log = { ...log, wheeled: log.wheeled + e.by }
    redraw($)
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const status = problem
      ? 'ERROR'
      : frame
        ? 'READY.'
        : run
          ? 'CONNECTING...'
          : 'NOT CONNECTED'
    const detail = run && port
    const alt = `Flipper Zero screen. ${status}${problem ? `: ${problem}` : ''}`

    /** Whether a drawn button is there to press. */
    const isLive = (key: string) =>
      isAction(key) || run !== undefined

    /** The screen and the status line in characters, where no Svg will do. */
    const screen = (
      <Box
        flexDirection="column"
        width={SCREEN_COLUMNS}
        borderStyle="round"
        borderColor={ORANGE}
        mono
      >
        {frame ? (
          toBraille(frame.data).map(line => (
            <Text color={INK} backgroundColor={ORANGE} wrap="truncate-end">
              {line}
            </Text>
          ))
        ) : (
          <Box height={16} backgroundColor={BROWN} />
        )}
      </Box>
    )
    const statusLine = (
      <Box backgroundColor={BROWN} paddingX={1} gap={2} justifyContent="space-between">
        <Text color={ORANGE}>{status}</Text>
        <Text color={ORANGE} wrap="truncate-start">
          {detail ?? ''}
        </Text>
      </Box>
    )

    const face = () => {
      if (e.surface === 'desktop') {
        const { Client, Svg } = $.ui.resolve(e)
        const source = drawFace({
          data: frame?.data,
          status,
          detail,
          held,
          problem,
          isConnected: run !== undefined,
          hasPad: true,
        })
        const tiles = TILES.map(row =>
          row.map(tile => ({ ...tile, key: tile.key && shownKey(tile.key, run !== undefined) })),
        )
        return (
          <Box flexDirection="column" gap={1}>
            <Box position="relative">
              {/* The width is cut to the pane's, so the shares below are of the same. */}
              <Svg source={source} alt={alt} width={4096} />
              <Box position="absolute" top={0} left={0} right={0} flexDirection="column">
                {tiles.map(row => (
                  <Box flexDirection="row">
                    {row.map(tile => (
                      <Box position="relative" width={share(tile.width)} flexShrink={0}>
                        {tile.height > 0 && (
                          <Svg source={blank(tile)} alt={tile.key ?? ''} width={4096} />
                        )}
                        {tile.key && isLive(tile.key) && (
                          <Box
                            position="absolute"
                            top={0}
                            bottom={0}
                            left={0}
                            right={0}
                            overflow="hidden"
                          >
                            {/* The app ignores a height in percent here: cut a tall one. */}
                            <Client
                              key={tile.key}
                              module="./pad.tsx"
                              props={tilePad(tile.key)}
                              width="100%"
                              height={40}
                            />
                          </Box>
                        )}
                      </Box>
                    ))}
                  </Box>
                ))}
              </Box>
            </Box>
            <Box borderStyle="round" borderColor={BROWN} backgroundColor={INK} paddingX={1}>
              <Box mono width="100%">
                <Client key="log" module="./log.tsx" props={log} width="100%" height={LOG_ROWS} />
              </Box>
            </Box>
          </Box>
        )
      }
      if (e.surface === 'terminal') {
        const { Client } = $.ui.resolve(e)
        const isWide = e.props.bodyColumns >= SCREEN_COLUMNS + 1 + CELL_PAD.width
        const padRows = run && !isWide ? CELL_PAD.height : 0
        logPlace = { row: SCREEN_ROWS + padRows + 1, offset: e.props.scroll.offset }
        return (
          <Box flexDirection="column">
            <Box
              flexDirection={isWide ? 'row' : 'column'}
              alignItems="center"
              gap={isWide ? 1 : 0}
            >
              {screen}
              {run && (
                <Client
                  key="pad"
                  module="./pad.tsx"
                  props={CELL_PAD}
                  width={CELL_PAD.width}
                  height={CELL_PAD.height}
                />
              )}
            </Box>
            {statusLine}
            <Client key="log" module="./log.tsx" props={log} width="100%" height={LOG_ROWS} />
          </Box>
        )
      }
      if (e.surface === 'vscode') {
        const { Svg } = $.ui.resolve(e)
        const source = drawFace({ data: frame?.data, status, detail, problem, hasPad: false })
        return <Svg source={source} alt={alt} />
      }
      return (
        <Box flexDirection="column">
          {screen}
          {statusLine}
        </Box>
      )
    }

    // No pointer there to time a hold with: a row of buttons for each kind.
    const rows = () =>
      (['short', 'long'] as const).map(kind => (
        <Box flexDirection="column">
          <Text dimColor>{kind === 'short' ? 'Short press' : 'Long press'}</Text>
          <Box flexDirection="row" flexWrap="wrap" gap={1}>
            {KEYS.map(({ name, label }) => (
              <Button key={`${name}-${kind}`} onPress={() => press($, name, kind)}>
                {label}
              </Button>
            ))}
          </Box>
        </Box>
      ))

    const isProblemDrawn = !frame && (e.surface === 'desktop' || e.surface === 'vscode')

    // The desktop app has these drawn under the screen.
    const actions = () => (
      <Box flexDirection="row" flexWrap="wrap" gap={1}>
        <Button key="copy" onPress={() => act($, 'copy')}>
          Copy
        </Button>
        <Button key="screenshot" onPress={() => act($, 'screenshot')}>
          Save screenshot
        </Button>
        {run ? (
          <Button key="disconnect" onPress={() => act($, 'disconnect')}>
            Disconnect
          </Button>
        ) : (
          <Button key="connect" variant="primary" onPress={() => act($, 'connect')}>
            Connect
          </Button>
        )}
      </Box>
    )

    return (
      <Box flexDirection="column" gap={1}>
        {face()}
        {e.surface !== 'desktop' && actions()}
        {problem && !isProblemDrawn && <Text color="error">{problem}</Text>}
        {run && (e.surface === 'vscode' || e.surface === 'mobile') && rows()}
        {(e.surface === 'vscode' || e.surface === 'mobile') && log.lines.length > 0 && (
          <Box flexDirection="column" mono>
            {log.lines.slice(-LOG_ROWS).map(line => (
              <Text dimColor wrap="truncate-end">
                {line}
              </Text>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
