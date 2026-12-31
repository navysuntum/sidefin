import type { On, Register } from 'claude-code'
import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'sidefin',
  component: 'Pane',
  requestId: 'flipper',
  props: {
    title: 'Flipper Zero',
    isFocused: false,
    bodyColumns: 68,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const READY = { type: 'ready', port: '/dev/fake' }
const FRAME = { type: 'frame', data: btoa('\xff'.repeat(1024)), png: PNG }

/** Stands for the engine, with a bridge whose lines the test writes. */
function engine(on: On, isPlaced = true, [sysname, machine] = ['Darwin', 'arm64']) {
  const sent: unknown[] = []
  const argv: string[][] = []
  const lines: string[] = []
  const toasts: unknown[] = []
  const tools: string[] = []
  // What the bridge says to a request for a picture; nothing where it says none.
  let reply: (message: { cmd: string; id: number }) => object | undefined = ({ cmd, id }) =>
    cmd === 'copy' ? { type: 'copied', id } : { type: 'saved', id, path: '/shots/a.png' }
  let wake = () => {}
  let isOver = false
  let closes = 0
  const say = (...events: object[]) => {
    // Split mid-line: a piece is not a line.
    const text = events.map(event => `${JSON.stringify(event)}\n`).join('')
    lines.push(text.slice(0, 9), text.slice(9))
    wake()
  }
  const exit = () => {
    isOver = true
    wake()
  }

  on('command.register', () => ({ value: { command: 'flipper' } }))
  on('tool.register', (_, e) => {
    tools.push(e.name)
    return { value: { tool: `mcp__sidefin__${e.name}` } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('session.machine', () => ({
    value: { sysname, machine, release: '1', packageManagers: [], runtimes: [] },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('ui.open', () => ({
    value: isPlaced ? { isPlaced } : { isPlaced, reason: 'no window' },
  }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.message', () => ({}))
  on('ui.invalidate', () => ({ value: undefined }))
  on('clock.sleep', () => new Promise(() => {}))
  on('process.open', (_, e) => {
    isOver = false
    argv.push([...e.argv])
    return { value: { pid: 1 } }
  })
  on('process.send', (_, e) => {
    const message = JSON.parse(e.text)
    sent.push(message)
    if (message.cmd === 'quit') exit()
    const answer = 'id' in message && reply(message)
    if (answer) say(answer)
    return { value: undefined }
  })
  on('process.read', async () => {
    while (!lines.length && !isOver) await new Promise<void>(go => (wake = go))
    const text = lines.shift()
    return { value: text ? { stream: 'stdout', text } : { exit: { code: 0, signal: null } } }
  })
  on('process.close', () => {
    closes++
    return { value: undefined }
  })
  const answerWith = (next: typeof reply) => (reply = next)
  return { sent, toasts, tools, answerWith, argv, say, exit, closes: () => closes }
}

// Long enough for every `$` call in flight to cross to the engine and back.
const settle = async () => {
  for (let i = 0; i < 20000; i++) await Promise.resolve()
}
const run = { command: 'flipper', args: '' } as never

test('the screen and the buttons on every surface', async ($, on) => {
  const bridge = engine(on)
  await $.command.run(run)
  bridge.say(READY, FRAME)
  await settle()
  expect(bridge.argv.length).toBe(1)
  expect(bridge.argv[0]?.[0]).toMatch(/\/bridge\/flipper-bridge-darwin-arm64$/)

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const drawing = async () => {
    await desktop.redraw()
    return JSON.stringify((await desktop.findAll({ type: 'Svg' }))[0])
  }
  expect(await drawing()).toContain('M0 0h128v1H0z') // the first row, all ink
  const atRest = await drawing()
  // As the desktop app lays a tile out: its own width, 40 rows of which few show.
  for (const key of ['up', 'left', 'ok', 'right', 'down', 'back'])
    await desktop.resize({ columns: 6, rows: 40, in: key })
  await desktop.pointer({ type: 'down', x: 3, y: 1, button: 'left', in: 'up' })
  await desktop.pointer({ type: 'up', x: 3, y: 1, button: 'left', in: 'up' })
  await desktop.advance(1000) // no late long press after a click
  await settle()
  expect(bridge.sent.length).toBe(1)
  expect(bridge.sent.at(-1)).toEqual({ cmd: 'input', key: 'up', press: 'short' })

  await desktop.pointer({ type: 'down', x: 3, y: 1, button: 'left', in: 'back' })
  await desktop.advance(600)
  await settle()
  expect((await drawing()) === atRest).toBe(false) // Back is lit while held
  await desktop.pointer({ type: 'up', x: 3, y: 1, button: 'left', in: 'back' })
  await settle()
  expect(bridge.sent.length).toBe(2)
  expect(bridge.sent.at(-1)).toEqual({ cmd: 'input', key: 'back', press: 'long' })

  // Let go outside the button: no press.
  await desktop.pointer({ type: 'down', x: 3, y: 1, button: 'left', in: 'ok' })
  await desktop.pointer({ type: 'up', x: 3, y: 9, button: 'left', in: 'ok' })
  await desktop.key({ key: 'left', shift: true, in: 'ok' })
  await desktop.advance(20)
  await settle()
  expect(bridge.sent.length).toBe(3)
  expect(bridge.sent.at(-1)).toEqual({ cmd: 'input', key: 'left', press: 'long' })
  expect((await drawing()) === atRest).toBe(true)
  await desktop.unmount()

  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await terminal.findAll({ type: 'Text', text: '\u28ff'.repeat(64) })).length).toBe(16)
  await terminal.resize({ columns: 15, rows: 13, in: 'pad' })
  await terminal.pointer({ type: 'down', x: 12, y: 4, button: 'left', in: 'pad' })
  await terminal.pointer({ type: 'up', x: 12, y: 4, button: 'left', in: 'pad' })
  await terminal.advance(20)
  await settle()
  expect(bridge.sent.at(-1)).toEqual({ cmd: 'input', key: 'right', press: 'short' })
  await terminal.unmount()

  for (const surface of ['vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'down-long' })
    expect(bridge.sent.at(-1)).toEqual({ cmd: 'input', key: 'down', press: 'long' })
    await ui.unmount()
  }
})

// The kit has no person closing a pane; another plugin's close raises the same event.
const closer: { name: string; register: Register } = {
  name: 'closer',
  register: on => {
    on('command.run', { command: 'close-it' }, async $ => {
      await $.ui.close({ id: 'flipper' })
      return { text: 'closed' }
    })
  },
}

test('closing the pane quits the bridge, and it opens again', { plugins: [closer] }, async ($, on) => {
  const bridge = engine(on)
  await $.command.run(run)
  bridge.say(READY, FRAME)
  await settle()
  await $.command.run(run)
  expect(bridge.argv.length).toBe(1) // one bridge, however often it is asked for

  await $.command.run({ command: 'close-it', args: '' } as never)
  expect(bridge.sent).toEqual([{ cmd: 'quit' }])
  expect(bridge.closes() > 0).toBe(true)

  await $.command.run(run)
  await settle()
  expect(bridge.argv.length).toBe(2)
})

test('a fatal error stays on screen with a way to connect again', async ($, on) => {
  const bridge = engine(on)
  await $.command.run(run)
  bridge.say({ type: 'error', message: 'port is in use by python', fatal: true })
  await settle()
  bridge.exit()
  await settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(JSON.stringify(await ui.findAll({ type: 'Svg' }))).toContain('in use by python')
  await ui.resize({ columns: 18, rows: 40, in: 'connect' })
  await ui.pointer({ type: 'down', x: 9, y: 1, button: 'left', in: 'connect' })
  await ui.pointer({ type: 'up', x: 9, y: 1, button: 'left', in: 'connect' })
  await settle()
  expect(bridge.argv.length).toBe(2)
  await ui.unmount()
})

test('the end of the session quits the bridge', async ($, on) => {
  const bridge = engine(on)
  await $.command.run(run)
  await settle()
  await $.session.end({ reason: 'other', sessionId: 's', resume: {} } as never)
  expect(bridge.sent).toEqual([{ cmd: 'quit' }])
})

test('nothing starts where no pane can be shown', async ($, on) => {
  const bridge = engine(on, false)
  const answer = await $.command.run(run)
  expect(JSON.stringify(answer)).toContain('no window')
  expect(bridge.argv.length).toBe(0)
})

for (const [system, machine, file] of [
  ['Darwin', 'x86_64', 'darwin-x64'],
  ['Linux', 'x86_64', 'linux-x64'],
  ['Linux', 'aarch64', 'linux-arm64'],
  ['Windows_NT', 'x86_64', 'win32-x64.exe'],
  ['Windows_NT', 'arm64', 'win32-x64.exe'],
] as const)
  test(`the bridge for ${system} on ${machine}`, async ($, on) => {
    const bridge = engine(on, true, [system, machine])
    await $.command.run(run)
    await settle()
    expect(bridge.argv[0]?.[0]?.split('/bridge/')[1]).toBe(`flipper-bridge-${file}`)
  })

test('a machine with no bridge is named', async ($, on) => {
  const bridge = engine(on, true, ['Linux', 'riscv64'])
  await $.command.run(run)
  await settle()
  expect(bridge.argv.length).toBe(0)
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(JSON.stringify(await pane.findAll({ type: 'Text' }))).toContain('no bridge for Linux on riscv64')
  await pane.unmount()
})

test('the port of the settings goes to the bridge', { options: { port: ' /dev/cu.x ' } }, async ($, on) => {
  const bridge = engine(on)
  await $.command.run(run)
  await settle()
  expect(bridge.argv[0]?.slice(1)).toEqual(['--port', '/dev/cu.x'])
})

const shoot = { command: 'flipper-screenshot', args: '' } as never
const TOOL = 'mcp__sidefin__flipper_screenshot'

test('a screenshot from the command, the buttons and the tool', async ($, on) => {
  const bridge = engine(on)
  await $.session.start({ cwd: '/', source: 'startup', sessionId: 's' } as never)
  expect(bridge.tools).toEqual(['flipper_screenshot'])
  await $.command.run(run)
  bridge.say(READY, FRAME)
  await settle()

  expect(JSON.stringify(await $.command.run(shoot))).toContain('/shots/a.png')
  const request = { cmd: 'screenshot', id: 1, scale: 4, colors: 'panel' }
  expect(bridge.sent).toEqual([{ ...request, folder: '~/Pictures/Flipper' }])
  expect(bridge.toasts).toEqual(['Screenshot saved: /shots/a.png'])

  const answer = await $.tool.call({ tool: TOOL } as never)
  expect(JSON.stringify(answer)).toContain('/shots/a.png')

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (const key of ['copy', 'screenshot']) {
    await desktop.resize({ columns: 20, rows: 40, in: key })
    await desktop.pointer({ type: 'down', x: 9, y: 1, button: 'left', in: key })
    await desktop.pointer({ type: 'up', x: 9, y: 1, button: 'left', in: key })
    await desktop.advance(1000)
    await settle()
  }
  await desktop.unmount()
  expect(bridge.sent.slice(2)).toEqual([
    { cmd: 'copy', id: 3, scale: 4, colors: 'panel' },
    { ...request, id: 4, folder: '~/Pictures/Flipper' },
  ])
  expect(bridge.toasts.length).toBe(4)
  expect(bridge.toasts[2]).toBe('Screenshot copied to the clipboard')

  for (const surface of ['terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'screenshot' })
    await ui.press({ key: 'copy' })
    await settle()
    await ui.unmount()
  }
  expect(bridge.toasts.length).toBe(10)
})

test('no screenshot without a frame, and the reason is told', async ($, on) => {
  const bridge = engine(on)
  const ask = async () => JSON.stringify(await $.command.run(shoot))
  expect(await ask()).toContain('The Flipper is not connected')

  await $.command.run(run)
  bridge.say(READY)
  await settle()
  expect(await ask()).toContain('There is no frame from the Flipper yet')
  expect(bridge.sent).toEqual([])

  bridge.say(FRAME)
  await settle()
  bridge.answerWith(({ id }) => ({ type: 'failed', id, message: 'cannot write /x' }))
  expect(await ask()).toContain('Could not save the screenshot: cannot write /x')

  // The bridge goes while the picture is asked for.
  bridge.answerWith(() => (bridge.exit(), undefined))
  expect(await ask()).toContain('the connection to the Flipper is lost')
  await settle()
  expect(await ask()).toContain('The connection to the Flipper is lost: The bridge stopped unexpectedly')
  expect(bridge.toasts.length).toBe(5)

  const answer = await $.tool.call({ tool: TOOL } as never)
  expect(JSON.stringify(answer)).toContain('The connection to the Flipper is lost')

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.resize({ columns: 20, rows: 40, in: 'screenshot' })
  await ui.pointer({ type: 'down', x: 9, y: 1, button: 'left', in: 'screenshot' })
  await ui.pointer({ type: 'up', x: 9, y: 1, button: 'left', in: 'screenshot' })
  await settle()
  expect(bridge.toasts.length).toBe(6)
  await ui.unmount()
})

test(
  'the settings of a screenshot go to the bridge',
  { options: { scale: '8', colors: 'mono', folder: ' /shots ' } },
  async ($, on) => {
    const bridge = engine(on)
    await $.command.run(run)
    bridge.say(READY, FRAME)
    await settle()
    await $.command.run(shoot)
    expect(bridge.sent).toEqual([
      { cmd: 'screenshot', id: 1, scale: 8, colors: 'mono', folder: '/shots' },
    ])
  },
)

test('Disconnect frees the port and gives its place to Connect', async ($, on) => {
  const bridge = engine(on)
  await $.command.run(run)
  bridge.say(READY, FRAME)
  await settle()
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const click = async (key: string) => {
    await desktop.resize({ columns: 18, rows: 40, in: key })
    await desktop.pointer({ type: 'down', x: 9, y: 1, button: 'left', in: key })
    await desktop.pointer({ type: 'up', x: 9, y: 1, button: 'left', in: key })
    await settle()
    await desktop.redraw()
  }
  expect((await desktop.findAll({ type: 'Client', key: 'connect' })).length).toBe(0)
  await click('disconnect')
  expect(bridge.sent).toEqual([{ cmd: 'quit' }])
  expect(JSON.stringify(await desktop.findAll({ type: 'Svg' }))).toContain('NOT CONNECTED')
  expect((await desktop.findAll({ type: 'Client', key: 'disconnect' })).length).toBe(0)
  await click('connect')
  expect(bridge.argv.length).toBe(2)
  await desktop.unmount()

  for (const surface of ['terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'disconnect' })
    await settle()
    await ui.redraw()
    await ui.press({ key: 'connect' })
    await settle()
    await ui.unmount()
  }
  expect(bridge.argv.length).toBe(5)
})

// The kit has no wheel to turn: the `ui.scroll` hook is not covered here.
test('the log follows the newest line and scrolls', async ($, on) => {
  const bridge = engine(on)
  await $.command.run(run)
  const say = async (from: number, to: number) => {
    const all = Array.from({ length: to - from }, (_, i) => `line ${from + i};`)
    bridge.say(...all.map(message => ({ type: 'log', message })))
    await settle()
  }
  await say(0, 20)

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.resize({ columns: 60, rows: 8, in: 'log' })
    const shows = async (first: number) => {
      await ui.redraw()
      await ui.advance(50)
      for (const [line, count] of [[first - 1, 0], [first, 1], [first + 7, 1], [first + 8, 0]])
        expect((await ui.findAll({ type: 'Text', text: `line ${line};`, in: 'log' })).length).toBe(count)
    }
    const end = surface === 'desktop' ? 12 : 13
    await shows(end)
    await ui.key({ key: 'up', in: 'log' })
    await shows(end - 1)
    await ui.key({ key: 'home', in: 'log' })
    await shows(0)

    // Dragging the text up brings later lines; the thumb goes to the very end.
    await ui.pointer({ type: 'down', x: 5, y: 6, button: 'left', in: 'log' })
    await ui.pointer({ type: 'move', x: 5, y: 3, button: 'left', in: 'log' })
    await ui.pointer({ type: 'up', x: 5, y: 3, button: 'left', in: 'log' })
    await shows(3)
    if (surface === 'desktop') {
      await say(20, 21) // a new line moves nothing while an old one is read
      await shows(3)
    }
    await ui.pointer({ type: 'down', x: 59, y: 7, button: 'left', in: 'log' })
    await ui.pointer({ type: 'move', x: 59, y: 20, button: 'left', in: 'log' })
    await ui.pointer({ type: 'up', x: 59, y: 20, button: 'left', in: 'log' })
    await shows(13)
    await ui.unmount()
  }

  const phone = await $.ui.mount({ ...PANE, surface: 'mobile' })
  expect((await phone.findAll({ type: 'Text', text: 'line 20;' })).length).toBe(1)
  await phone.unmount()

  // Old lines go, and what is said while closing is kept.
  await say(21, 400)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.resize({ columns: 60, rows: 8, in: 'log' })
  await ui.key({ key: 'home', in: 'log' })
  await ui.advance(50)
  expect((await ui.findAll({ type: 'Text', text: 'line 100;', in: 'log' })).length).toBe(1)
  await ui.unmount()
})
