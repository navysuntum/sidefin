//! Finding the Flipper's serial port and opening it alone.

use std::time::Duration;

use serialport::{ErrorKind, SerialPort, SerialPortType};

const FLIPPER_VID: u16 = 0x0483;
const FLIPPER_PID: u16 = 0x5740;
const BAUD: u32 = 230_400;

pub fn find() -> Result<String, String> {
    let ports = serialport::available_ports().map_err(|e| format!("cannot list serial ports: {e}"))?;
    let mut found: Vec<String> = ports
        .into_iter()
        .filter(|port| {
            // macOS lists each device twice; only `cu` opens without waiting for a carrier.
            if port.port_name.starts_with("/dev/tty.") {
                return false;
            }
            let SerialPortType::UsbPort(usb) = &port.port_type else { return false };
            let is_named = [&usb.manufacturer, &usb.product, &usb.serial_number]
                .into_iter()
                .flatten()
                .any(|text| text.to_lowercase().contains("flip"));
            // The ids alone are ST's generic serial port, shared with other boards.
            usb.vid == FLIPPER_VID && usb.pid == FLIPPER_PID && (is_named || port.port_name.contains("flip"))
        })
        .map(|port| port.port_name)
        .collect();
    match found.len() {
        0 => Err("no Flipper Zero found on USB".into()),
        1 => Ok(found.remove(0)),
        _ => Err(format!("several Flippers found, name one with --port: {}", found.join(", "))),
    }
}

/// The program that has the port open, and its pid.
#[cfg(target_os = "macos")]
fn holder(path: &str) -> Option<(String, String)> {
    // No lsof: the exclusive open is what is left.
    let output = std::process::Command::new("lsof").args(["-Fpc", "--", path]).output().ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let field = |tag| text.lines().find_map(|line| line.strip_prefix(tag));
    Some((field('c').unwrap_or("another program").into(), field('p')?.into()))
}

/// The program that has the port open, and its pid. Those of other users are not seen.
#[cfg(target_os = "linux")]
fn holder(path: &str) -> Option<(String, String)> {
    use std::fs;
    let port = fs::canonicalize(path).ok()?; // the setting may be a link from /dev/serial/by-id
    fs::read_dir("/proc").ok()?.flatten().find_map(|process| {
        let pid = process.file_name().into_string().ok()?;
        pid.parse::<u32>().ok()?;
        let mut files = fs::read_dir(process.path().join("fd")).ok()?.flatten();
        files.find(|file| fs::read_link(file.path()).is_ok_and(|open| open == port))?;
        let name = fs::read_to_string(process.path().join("comm")).unwrap_or_default();
        let name = if name.trim().is_empty() { "another program" } else { name.trim() };
        Some((name.to_string(), pid))
    })
}

/// Windows opens a serial port for one program at a time, and does not say for which.
#[cfg(windows)]
fn holder(_path: &str) -> Option<(String, String)> {
    None
}

/// Another program's port is never opened: many open it without a lock, so the
/// open would succeed and the two would steal each other's bytes.
fn check_free(path: &str) -> Result<(), String> {
    match holder(path) {
        Some((name, pid)) => Err(format!("{path} is in use by {name} (pid {pid})")),
        None => Ok(()),
    }
}

/// What the person can do about a port that does not open.
fn explain(path: &str, error: serialport::Error) -> String {
    let is_denied = error.kind() == ErrorKind::Io(std::io::ErrorKind::PermissionDenied);
    if cfg!(target_os = "linux") && is_denied {
        return format!("no permission to open {path}: add yourself to the group that owns it (see Linux in the README)");
    }
    // Windows has one answer for a port that is taken and one that is not there.
    let is_there = || serialport::available_ports().is_ok_and(|ports| ports.iter().any(|port| port.port_name == path));
    if cfg!(windows) && error.kind() == ErrorKind::NoDevice && is_there() {
        return format!("{path} is in use by another program");
    }
    format!("cannot open {path}: {error}")
}

pub fn open(path: &str, baud: Option<u32>) -> Result<Box<dyn SerialPort>, String> {
    check_free(path)?;
    let mut port = serialport::new(path, baud.unwrap_or(BAUD))
        .timeout(Duration::from_millis(10))
        .open()
        .map_err(|e| explain(path, e))?;
    // The Flipper starts its command line on DTR; a pseudo-terminal has none.
    let _ = port.write_data_terminal_ready(true);
    Ok(port)
}
