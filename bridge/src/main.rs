//! `flipper-bridge`: the Flipper Zero's screen and buttons as JSON lines.
//!
//! stdin:  {"cmd":"input","key":"up|down|left|right|ok|back","press":"short|long"}
//!         {"cmd":"screenshot","id":1,"scale":4,"colors":"panel|mono","folder":"~/Pictures/Flipper"}
//!         {"cmd":"copy","id":2,"scale":4,"colors":"panel|mono"}
//!         {"cmd":"quit"}  (closing stdin does the same)
//! stdout: {"type":"ready","port":"..."}
//!         {"type":"frame","data":"<base64, 1024 bytes>","png":"<base64>"}
//!         {"type":"saved","id":1,"path":"/full/path.png"}
//!         {"type":"copied","id":2}
//!         {"type":"failed","id":1,"message":"..."}
//!         {"type":"log","message":"..."}
//!         {"type":"error","message":"...","fatal":true|false}
//!         {"type":"closed"}

mod device;
mod rpc;
mod screen;
mod shot;

mod proto {
    #![allow(clippy::all)]
    include!(concat!(env!("OUT_DIR"), "/flipper.rs"));
}

use std::io::{self, BufRead, Write};
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};

use proto::{button_event, packet::Content, ScreenFrame};
use rpc::{status_name, Session};
use screen::{Colors, Style};

const HANDSHAKE: Duration = Duration::from_secs(4);
/// At most ten frames a second leave the bridge.
const FRAME_INTERVAL: Duration = Duration::from_millis(100);
const USAGE: &str = "usage: flipper-bridge [--port PATH] [--baud N]\n       flipper-bridge snapshot FILE.png [--port PATH] [--baud N]";

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "lowercase")]
enum Request {
    Input { key: Key, press: Press },
    Screenshot { id: u64, scale: usize, colors: Colors, folder: String },
    Copy { id: u64, scale: usize, colors: Colors },
    Quit,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Key {
    Up,
    Down,
    Left,
    Right,
    Ok,
    Back,
}

#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Press {
    Short,
    Long,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Event<'a> {
    Ready { port: &'a str },
    Frame { data: String, png: String },
    Saved { id: u64, path: String },
    Copied { id: u64 },
    Failed { id: u64, message: String },
    Log { message: String },
    Error { message: String, fatal: bool },
    Closed,
}

impl From<Key> for button_event::Key {
    fn from(key: Key) -> Self {
        match key {
            Key::Up => Self::Up,
            Key::Down => Self::Down,
            Key::Left => Self::Left,
            Key::Right => Self::Right,
            Key::Ok => Self::Ok,
            Key::Back => Self::Back,
        }
    }
}

struct Options {
    snapshot: Option<String>,
    port: Option<String>,
    baud: Option<u32>,
}

fn parse_args() -> Result<Options, String> {
    let mut options = Options { snapshot: None, port: None, baud: None };
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        let mut value = || args.next().ok_or(USAGE.to_string());
        match arg.as_str() {
            "snapshot" => options.snapshot = Some(value()?),
            "--port" => options.port = Some(value()?),
            "--baud" => options.baud = Some(value()?.parse().map_err(|_| USAGE)?),
            _ => return Err(USAGE.into()),
        }
    }
    Ok(options)
}

fn emit(event: &Event) -> Result<(), String> {
    let line = serde_json::to_string(event).map_err(|e| e.to_string())?;
    let mut out = io::stdout().lock();
    writeln!(out, "{line}").and_then(|_| out.flush()).map_err(|e| format!("stdout is closed: {e}"))
}

fn connect(options: &Options, log: fn(String)) -> Result<(String, Session, u32), String> {
    let path = options.port.clone().map_or_else(device::find, Ok)?;
    log(format!("[SERIAL] Opening {path}"));
    let mut session = Session::start(device::open(&path, options.baud)?, HANDSHAKE, log)?;
    let stream = session.start_stream()?;
    Ok((path, session, stream))
}

/// The frame as a PNG, turned the way its app is.
fn picture(frame: Option<&ScreenFrame>, style: Style) -> Result<Vec<u8>, String> {
    let frame = frame.ok_or("the Flipper has sent no frame yet")?;
    screen::to_png(&frame.data, Style { orientation: frame.orientation(), ..style })
}

fn snapshot(options: &Options, file: &str) -> Result<(), String> {
    let (_, mut session, stream) = connect(options, |_| {})?;
    let deadline = Instant::now() + Duration::from_secs(5);
    let frame = loop {
        if Instant::now() > deadline {
            break Err("the Flipper sent no frame in 5 seconds".to_string());
        }
        let Some(message) = session.poll()? else { continue };
        if message.status != 0 && message.id == stream {
            break Err(format!("the Flipper refused the stream: {}", status_name(&message)));
        }
        if let Some(Content::ScreenFrame(frame)) = message.content {
            break Ok(frame);
        }
    };
    let stopped = session.stop();
    let png = picture(Some(&frame?), Style::default())?;
    std::fs::write(file, png).map_err(|e| format!("cannot write {file}: {e}"))?;
    stopped
}

fn serve(options: &Options) -> Result<(), String> {
    let is_stopping = Arc::new(AtomicBool::new(false));
    let signals = [
        signal_hook::consts::SIGTERM,
        signal_hook::consts::SIGINT,
        #[cfg(unix)]
        signal_hook::consts::SIGHUP,
    ];
    for signal in signals {
        signal_hook::flag::register(signal, is_stopping.clone()).map_err(|e| e.to_string())?;
    }

    // stdin first, so that a quit during the handshake is not lost.
    let (sender, requests) = mpsc::channel();
    std::thread::spawn(move || {
        for line in io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            if sender.send(serde_json::from_str::<Request>(&line)).is_err() {
                return;
            }
        }
        let _ = sender.send(Ok(Request::Quit));
    });

    let (path, mut session, stream) = connect(options, |message| {
        let _ = emit(&Event::Log { message }); // a closed stdout ends the loop by itself
    })?;
    emit(&Event::Ready { port: &path })?;

    let mut shown: Vec<u8> = Vec::new();
    let mut latest: Option<ScreenFrame> = None;
    let mut is_fresh = false; // `latest` came after the last look at it
    let mut last_frame: Option<Instant> = None;
    let mut clipboard = shot::Clipboard::default();
    let outcome = loop {
        if is_stopping.load(Ordering::Relaxed) {
            break Ok(());
        }
        match requests.try_recv() {
            Ok(Ok(Request::Quit)) | Err(mpsc::TryRecvError::Disconnected) => break Ok(()),
            Ok(Ok(Request::Input { key, press })) => session.press(key.into(), press == Press::Long)?,
            Ok(Ok(Request::Screenshot { id, scale, colors, folder })) => {
                let saved = picture(latest.as_ref(), Style { scale, colors, ..Style::default() })
                    .and_then(|png| shot::save(&png, &folder));
                emit(&match saved {
                    Ok(path) => Event::Saved { id, path },
                    Err(message) => Event::Failed { id, message },
                })?;
            }
            Ok(Ok(Request::Copy { id, scale, colors })) => {
                let copied = picture(latest.as_ref(), Style { scale, colors, ..Style::default() })
                    .and_then(|png| clipboard.copy(&png));
                emit(&match copied {
                    Ok(()) => Event::Copied { id },
                    Err(message) => Event::Failed { id, message },
                })?;
            }
            Ok(Err(e)) => emit(&Event::Error { message: format!("bad request: {e}"), fatal: false })?,
            Err(mpsc::TryRecvError::Empty) => {}
        }

        if let Some(message) = session.poll()? {
            if message.status != 0 {
                let is_stream = message.id == stream;
                let text = format!("the Flipper answered {}", status_name(&message));
                if is_stream {
                    break Err(text);
                }
                emit(&Event::Error { message: text, fatal: false })?;
            } else if let Some(Content::ScreenFrame(frame)) = message.content {
                latest = Some(frame); // only the newest one is worth showing
                is_fresh = true;
            }
        }

        if last_frame.map_or(true, |at| at.elapsed() >= FRAME_INTERVAL) {
            let fresh = latest.as_ref().filter(|frame| is_fresh && frame.data != shown);
            is_fresh = false;
            if let Some(ScreenFrame { data, .. }) = fresh {
                let png = STANDARD.encode(screen::to_png(data, Style::default())?);
                emit(&Event::Frame { data: STANDARD.encode(data), png })?;
                shown.clone_from(data);
                last_frame = Some(Instant::now());
            }
        }
    };

    let stopped = session.stop();
    outcome.and(stopped)?;
    emit(&Event::Closed)
}

fn main() -> ExitCode {
    let options = match parse_args() {
        Ok(options) => options,
        Err(usage) => {
            eprintln!("{usage}");
            return ExitCode::from(2);
        }
    };
    let result = match &options.snapshot {
        Some(file) => snapshot(&options, file),
        None => serve(&options),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            if options.snapshot.is_none() {
                let _ = emit(&Event::Error { message: message.clone(), fatal: true });
            }
            eprintln!("flipper-bridge: {message}");
            ExitCode::FAILURE
        }
    }
}
