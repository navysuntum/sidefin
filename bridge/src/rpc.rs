//! The RPC session: the CLI handshake, then length-delimited `Packet` messages.

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::time::{Duration, Instant};

use prost::Message;
use serialport::SerialPort;

use crate::proto::button_event::{Key, Kind};
use crate::proto::packet::{Content, Status};
use crate::proto::{ButtonEvent, Nothing, Packet};

/// Far above any message this bridge asks for; more means the stream is garbled.
const MAX_MESSAGE: usize = 64 * 1024;

/// Collects bytes and cuts them into messages.
#[derive(Default)]
pub struct Decoder {
    buffer: Vec<u8>,
}

impl Decoder {
    pub fn push(&mut self, bytes: &[u8]) {
        self.buffer.extend_from_slice(bytes);
    }

    pub fn next(&mut self) -> Result<Option<Packet>, String> {
        let mut length = 0usize;
        let mut header = 0;
        loop {
            let Some(&byte) = self.buffer.get(header) else {
                return Ok(None);
            };
            length |= ((byte & 0x7f) as usize) << (7 * header);
            header += 1;
            if length > MAX_MESSAGE || header > 4 {
                return Err("the RPC stream is garbled".into());
            }
            if byte & 0x80 == 0 {
                break;
            }
        }
        if self.buffer.len() < header + length {
            return Ok(None);
        }
        let message = Packet::decode(&self.buffer[header..header + length])
            .map_err(|e| format!("cannot decode an RPC message: {e}"))?;
        self.buffer.drain(..header + length);
        Ok(Some(message))
    }
}

pub struct Session {
    port: Box<dyn SerialPort>,
    decoder: Decoder,
    last_id: u32,
    /// Names of the requests the Flipper has not answered yet.
    waiting: HashMap<u32, String>,
    log: fn(String),
}

impl Session {
    /// Takes a freshly opened port from the CLI prompt into an RPC session.
    /// `log` hears a line for each request and each answer.
    pub fn start(mut port: Box<dyn SerialPort>, timeout: Duration, log: fn(String)) -> Result<Self, String> {
        let mut seen = Vec::new();
        if !read_until(&mut port, &mut seen, b">: ", timeout / 2)? {
            // The banner may have gone before the port opened: ask for a prompt.
            write(&mut port, b"\r")?;
            if !read_until(&mut port, &mut seen, b">: ", timeout / 2)? {
                return Err("no answer from the Flipper command line".into());
            }
        }
        write(&mut port, b"start_rpc_session\r")?;
        let mut echo = Vec::new();
        if !read_until(&mut port, &mut echo, b"\n", timeout)? {
            return Err("the Flipper did not start an RPC session".into());
        }
        let end = echo.iter().position(|&b| b == b'\n').map_or(0, |i| i + 1);
        let mut decoder = Decoder::default();
        decoder.push(&echo[end..]);
        log("[RPC] Session started".into());
        Ok(Self { port, decoder, last_id: 0, waiting: HashMap::new(), log })
    }

    fn send(&mut self, content: Content) -> Result<u32, String> {
        self.last_id += 1;
        let name = name_of(&content);
        let message = Packet {
            id: self.last_id,
            status: Status::Ok as i32,
            has_next: false,
            content: Some(content),
        };
        (self.log)(format!("[RPC] ({}) {name} START", self.last_id));
        write(&mut self.port, &message.encode_length_delimited_to_vec())?;
        self.waiting.insert(self.last_id, name);
        Ok(self.last_id)
    }

    pub fn start_stream(&mut self) -> Result<u32, String> {
        self.send(Content::StartScreen(Nothing {}))
    }

    /// What the firmware's own input service emits for one press of a key.
    pub fn press(&mut self, key: Key, is_long: bool) -> Result<(), String> {
        let middle = if is_long { Kind::Long } else { Kind::Short };
        for kind in [Kind::Press, middle, Kind::Release] {
            self.send(Content::Button(ButtonEvent { key: key as i32, kind: kind as i32 }))?;
        }
        Ok(())
    }

    /// The next message, or `None` when the port has been quiet for its timeout.
    pub fn poll(&mut self) -> Result<Option<Packet>, String> {
        let message = self.receive()?;
        if let Some(answer) = message.as_ref().filter(|m| !m.has_next) {
            if let Some(name) = self.waiting.remove(&answer.id) {
                let outcome = match answer.status {
                    0 => "SUCCESS".to_string(),
                    _ => format!("FAILED: {}", status_name(answer)),
                };
                (self.log)(format!("[RPC] ({}) {name} {outcome}", answer.id));
            }
        }
        Ok(message)
    }

    fn receive(&mut self) -> Result<Option<Packet>, String> {
        if let Some(message) = self.decoder.next()? {
            return Ok(Some(message));
        }
        let mut chunk = [0u8; 4096];
        let count = read(&mut self.port, &mut chunk)?;
        self.decoder.push(&chunk[..count]);
        self.decoder.next()
    }

    /// Stops the stream and the session, waits briefly for the Flipper to agree,
    /// and drops the port, which frees it.
    pub fn stop(mut self) -> Result<(), String> {
        let stream = self.send(Content::StopScreen(Nothing {}))?;
        let deadline = Instant::now() + Duration::from_millis(500);
        while Instant::now() < deadline {
            if self.poll()?.is_some_and(|m| m.id == stream) {
                break;
            }
        }
        self.send(Content::StopSession(Nothing {}))?;
        // Closing the port may drop what has not left yet.
        let deadline = Instant::now() + Duration::from_millis(500);
        while self.port.bytes_to_write().is_ok_and(|left| left > 0) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        (self.log)("[RPC] Session stopped".into());
        Ok(())
    }
}

/// How the log names a request, after qFlipper.
fn name_of(content: &Content) -> String {
    match content {
        Content::StartScreen(_) => "Gui Start Screen Stream".into(),
        Content::StopScreen(_) => "Gui Stop Screen Stream".into(),
        Content::Button(input) => {
            format!("Gui Send Input ({} {})", input.key().as_str_name(), input.kind().as_str_name())
        }
        Content::StopSession(_) => "Stop Session".into(),
        _ => "Request".into(),
    }
}

pub fn status_name(message: &Packet) -> String {
    Status::try_from(message.status)
        .map_or_else(|_| format!("status {}", message.status), |s| s.as_str_name().to_string())
}

fn write(port: &mut impl Write, bytes: &[u8]) -> Result<(), String> {
    // No flush: it waits for the bytes to leave with no time limit, and may never return.
    port.write_all(bytes).map_err(|e| format!("the Flipper is disconnected: {e}"))
}

fn read(port: &mut impl Read, chunk: &mut [u8]) -> Result<usize, String> {
    match port.read(chunk) {
        Ok(0) => Err("the Flipper is disconnected".into()),
        Ok(count) => Ok(count),
        Err(e) if matches!(e.kind(), io::ErrorKind::TimedOut | io::ErrorKind::Interrupted) => Ok(0),
        Err(e) => Err(format!("the Flipper is disconnected: {e}")),
    }
}

fn read_until(
    port: &mut impl Read,
    seen: &mut Vec<u8>,
    end: &[u8],
    timeout: Duration,
) -> Result<bool, String> {
    let deadline = Instant::now() + timeout;
    let mut chunk = [0u8; 1024];
    while Instant::now() < deadline {
        let count = read(port, &mut chunk)?;
        seen.extend_from_slice(&chunk[..count]);
        if seen.windows(end.len()).any(|w| w == end) {
            return Ok(true);
        }
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proto::ScreenFrame;

    #[test]
    fn messages_survive_any_split() {
        let message = Packet {
            id: 0,
            status: 0,
            has_next: false,
            content: Some(Content::ScreenFrame(ScreenFrame { data: vec![7; 1024], orientation: 0 })),
        };
        let bytes = [message.encode_length_delimited_to_vec(), message.encode_length_delimited_to_vec()].concat();
        let mut decoder = Decoder::default();
        let mut count = 0;
        for byte in bytes {
            decoder.push(&[byte]);
            while let Some(decoded) = decoder.next().unwrap() {
                assert_eq!(decoded, message);
                count += 1;
            }
        }
        assert_eq!(count, 2);
    }

    #[test]
    fn a_garbled_length_is_an_error() {
        let mut decoder = Decoder::default();
        decoder.push(&[0xff; 8]);
        assert!(decoder.next().is_err());
    }
}
