//! Finding the Flipper's serial port and opening it alone.

use std::process::Command;
use std::time::Duration;

use serialport::{SerialPort, SerialPortType};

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

/// Another program's port is never opened: many open it without a lock, so the
/// open would succeed and the two would steal each other's bytes.
fn check_free(path: &str) -> Result<(), String> {
    let Ok(output) = Command::new("lsof").args(["-Fpc", "--", path]).output() else {
        return Ok(()); // no lsof: the exclusive open below is what is left
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let field = |tag| text.lines().find_map(|line| line.strip_prefix(tag));
    match field('p') {
        Some(pid) => Err(format!("{path} is in use by {} (pid {pid})", field('c').unwrap_or("another program"))),
        None => Ok(()),
    }
}

pub fn open(path: &str, baud: Option<u32>) -> Result<Box<dyn SerialPort>, String> {
    check_free(path)?;
    let mut port = serialport::new(path, baud.unwrap_or(BAUD))
        .timeout(Duration::from_millis(10))
        .open()
        .map_err(|e| format!("cannot open {path}: {e}"))?;
    // The Flipper starts its command line on DTR; a pseudo-terminal has none.
    let _ = port.write_data_terminal_ready(true);
    Ok(port)
}
