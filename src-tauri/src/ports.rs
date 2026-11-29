// Which of the HubX's ports have something plugged in, as Windows sees them.
// The hub's own screen is a USB device on the hub's port 1; its parent is
// the hub chip, and the chip's other children are whatever is plugged into
// ports 2-4. Windows names each child's place "Port_#000N.Hub_#…".
//
// Nothing here can measure power: USB doesn't report watts per port, so the
// power face shows the voltage (from the hub) and which ports are in use.

use serde::Serialize;

/// Where each of the hub's downstream ports is on the HubX, by Windows' port
/// number (found by plugging things in, 2026-11-30): input on the right,
/// USB-C top and bottom, USB-A on the left. Port 1 is the hub's own screen.
pub const TOP: u32 = 3;
pub const BOTTOM: u32 = 2;
pub const LEFT: u32 = 4;

/// What's in each port: the device's name, or None when the port is empty.
#[derive(Clone, Serialize, Default, PartialEq, Debug)]
pub struct Ports {
    pub top: Option<String>,
    pub bottom: Option<String>,
    pub left: Option<String>,
}

impl Ports {
    /// From (port number, name) pairs.
    pub fn from_list(list: &[(u32, String)]) -> Ports {
        let name = |n: u32| list.iter().find(|(p, _)| *p == n).map(|(_, s)| s.clone());
        Ports { top: name(TOP), bottom: name(BOTTOM), left: name(LEFT) }
    }
}

/// "Port_#0004.Hub_#0008" -> 4
pub fn port_number(location: &str) -> Option<u32> {
    let rest = location.strip_prefix("Port_#")?;
    rest.split('.').next()?.parse().ok()
}

#[cfg(windows)]
pub fn now() -> Option<Ports> {
    windows_impl::children().map(|list| Ports::from_list(&list))
}

#[cfg(not(windows))]
pub fn now() -> Option<Ports> {
    None
}

#[cfg(windows)]
mod windows_impl {
    use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
        CM_Get_Child, CM_Get_DevNode_PropertyW, CM_Get_Device_ID_ListW, CM_Get_Device_ID_List_SizeW, CM_Get_Parent, CM_Get_Sibling, CM_Locate_DevNodeW,
        CM_GETIDLIST_FILTER_ENUMERATOR, CM_GETIDLIST_FILTER_PRESENT, CM_LOCATE_DEVNODE_NORMAL, CR_SUCCESS,
    };
    use windows_sys::Win32::Devices::Properties::{DEVPKEY_Device_BusReportedDeviceDesc, DEVPKEY_Device_FriendlyName, DEVPKEY_Device_DeviceDesc, DEVPKEY_Device_LocationInfo};
    use windows_sys::Win32::Foundation::DEVPROPKEY;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// The instance id of the hub's screen (USB\VID_C019&PID_B300\…, not one of its interfaces).
    fn screen_id() -> Option<String> {
        let filter = wide("USB");
        let flags = CM_GETIDLIST_FILTER_ENUMERATOR | CM_GETIDLIST_FILTER_PRESENT;
        let mut len = 0u32;
        // SAFETY: plain out-parameter calls into cfgmgr32 with buffers we own
        if unsafe { CM_Get_Device_ID_List_SizeW(&mut len, filter.as_ptr(), flags) } != CR_SUCCESS || len == 0 {
            return None;
        }
        let mut buf = vec![0u16; len as usize];
        if unsafe { CM_Get_Device_ID_ListW(filter.as_ptr(), buf.as_mut_ptr(), len, flags) } != CR_SUCCESS {
            return None;
        }
        // the list is NUL-separated ids, ending with an empty one
        String::from_utf16_lossy(&buf)
            .split('\0')
            .find(|id| id.to_ascii_uppercase().starts_with("USB\\VID_C019&PID_B300\\"))
            .map(str::to_string)
    }

    /// A string property of a device, or None.
    fn text(dev: u32, key: &DEVPROPKEY) -> Option<String> {
        let mut kind = 0u32;
        let mut size = 0u32;
        // first ask how big it is, then read it
        unsafe { CM_Get_DevNode_PropertyW(dev, key, &mut kind, std::ptr::null_mut(), &mut size, 0) };
        if size < 2 {
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        if unsafe { CM_Get_DevNode_PropertyW(dev, key, &mut kind, buf.as_mut_ptr(), &mut size, 0) } != CR_SUCCESS {
            return None;
        }
        let units: Vec<u16> = buf.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|&u| u != 0).collect();
        Some(String::from_utf16_lossy(&units)).filter(|s| !s.is_empty())
    }

    /// (port number, name) for everything on the hub chip, the screen included.
    pub fn children() -> Option<Vec<(u32, String)>> {
        let id = wide(&screen_id()?);
        let (mut screen, mut hub, mut child) = (0u32, 0u32, 0u32);
        unsafe {
            if CM_Locate_DevNodeW(&mut screen, id.as_ptr(), CM_LOCATE_DEVNODE_NORMAL) != CR_SUCCESS || CM_Get_Parent(&mut hub, screen, 0) != CR_SUCCESS {
                return None;
            }
            let mut list = Vec::new();
            let mut ok = CM_Get_Child(&mut child, hub, 0) == CR_SUCCESS;
            while ok {
                if let Some(port) = text(child, &DEVPKEY_Device_LocationInfo).as_deref().and_then(super::port_number) {
                    // the name the device gives itself reads best ("Wooting 60HE+"); Windows' own is often "USB Composite Device"
                    let name = text(child, &DEVPKEY_Device_BusReportedDeviceDesc)
                        .or_else(|| text(child, &DEVPKEY_Device_FriendlyName))
                        .or_else(|| text(child, &DEVPKEY_Device_DeviceDesc))
                        .unwrap_or_else(|| "a device".into());
                    list.push((port, name));
                }
                let current = child;
                ok = CM_Get_Sibling(&mut child, current, 0) == CR_SUCCESS;
            }
            Some(list)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_port_numbers() {
        assert_eq!(port_number("Port_#0004.Hub_#0008"), Some(4));
        assert_eq!(port_number("0000.0014.0000.003.004"), None);
    }

    #[test]
    fn places_ports() {
        let p = Ports::from_list(&[(1, "screen".into()), (2, "keyboard".into()), (4, "receiver".into())]);
        assert_eq!(p, Ports { top: None, bottom: Some("keyboard".into()), left: Some("receiver".into()) });
    }

    /// What's in the hub's ports on this PC: cargo test --lib live_ports -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_ports() {
        let t = std::time::Instant::now();
        println!("{:?} in {:?}", now(), t.elapsed());
    }
}
