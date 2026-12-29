//! The flock on the lock screen and in the Dynamic Island: one Live Activity for all agents. The work is
//! Swift's (`swift/FlockBridge.swift`); here is what TSX imports from `flock`. Elsewhere than on an iPhone or
//! iPad it is never available, and every call does nothing.

use nsh_core::prelude::*;

/// What the nshm exports to TSX, imported from `flock`.
#[native_module("flock")]
fn native(registry: &mut Registry) {
    registry.module::<LiveFlock>();
}

#[cfg(all(target_os = "ios", not(target_abi = "macabi")))]
mod bridge {
    use std::ffi::{CStr, CString, c_char, c_void};
    unsafe extern "C" {
        fn flock_available() -> i32;
        fn flock_showing() -> bool;
        fn flock_show(json: *const c_char, start: bool) -> bool;
        fn flock_end(json: *const c_char);
        fn flock_app_id() -> *mut c_char;
        fn flock_sandbox() -> bool;
        fn free(p: *mut c_void);
    }
    pub fn app_id() -> String {
        // SAFETY: a string of strdup's, or null; copied, then freed once.
        unsafe {
            let p = flock_app_id();
            if p.is_null() {
                return String::new();
            }
            let s = CStr::from_ptr(p).to_string_lossy().into_owned();
            free(p.cast());
            s
        }
    }
    pub fn sandbox() -> bool {
        // SAFETY: takes nothing and returns a flag.
        unsafe { flock_sandbox() }
    }
    pub fn available() -> i32 {
        // SAFETY: takes nothing and returns a number.
        unsafe { flock_available() }
    }
    pub fn showing() -> bool {
        // SAFETY: as above.
        unsafe { flock_showing() }
    }
    pub fn show(json: &str, start: bool) -> bool {
        // SAFETY: the string outlives the call, which copies it.
        CString::new(json).is_ok_and(|c| unsafe { flock_show(c.as_ptr(), start) })
    }
    pub fn end(json: Option<&str>) {
        let c = json.and_then(|j| CString::new(j).ok());
        // SAFETY: null, or a string that outlives the call.
        unsafe { flock_end(c.as_ref().map_or(std::ptr::null(), |c| c.as_ptr())) }
    }
}
#[cfg(not(all(target_os = "ios", not(target_abi = "macabi"))))]
mod bridge {
    pub fn available() -> i32 {
        0
    }
    pub fn showing() -> bool {
        false
    }
    pub fn show(_: &str, _: bool) -> bool {
        false
    }
    pub fn end(_: Option<&str>) {}
    pub fn app_id() -> String {
        String::new()
    }
    pub fn sandbox() -> bool {
        false
    }
}

/// The card on the lock screen and in the Dynamic Island.
#[module]
pub struct LiveFlock;

#[module]
impl LiveFlock {
    /// `"none"`: this device has no Live Activities; `"off"`: the user turned them off; `"on"`.
    pub fn available() -> String {
        match bridge::available() {
            0 => "none",
            1 => "off",
            _ => "on",
        }
        .to_owned()
    }

    /// The app's bundle id as it was signed; "" off iOS.
    pub fn app_id() -> String {
        bridge::app_id()
    }

    /// Its push token is for Apple's sandbox: the app is signed for development.
    pub fn sandbox() -> bool {
        bridge::sandbox()
    }

    /// Whether the card is up now.
    pub fn showing() -> bool {
        bridge::showing()
    }

    /// Brings the card up to date with `state` (JSON: `at`, `needs`, `working`, `rows` of `title`, `place?`,
    /// `ask?`, `since?` and `link?`, and `link?`; times in ms). With `start` it is put up when it isn't, which iOS allows only while
    /// the app is in front. Whether it is up afterwards.
    pub fn show(state: String, start: bool) -> bool {
        bridge::show(&state, start)
    }

    /// Takes it down: at once, or with a last `state` after a quarter of an hour.
    pub fn end(state: Option<String>) {
        bridge::end(state.as_deref())
    }
}
