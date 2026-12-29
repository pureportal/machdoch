#[cfg(windows)]
use windows::Win32::System::Threading::{
    GetCurrentThread, GetThreadPriority, SetThreadPriority, THREAD_PRIORITY,
    THREAD_PRIORITY_ABOVE_NORMAL,
};

pub(super) struct RaisedPriority {
    #[cfg(windows)]
    previous: THREAD_PRIORITY,
}

#[cfg(windows)]
impl RaisedPriority {
    pub(super) fn new() -> Result<Self, String> {
        unsafe {
            let previous = THREAD_PRIORITY(GetThreadPriority(GetCurrentThread()));
            SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL)
                .map_err(|error| format!("Could not prepare the drawing thread: {error}"))?;
            Ok(Self { previous })
        }
    }
}

#[cfg(windows)]
impl Drop for RaisedPriority {
    fn drop(&mut self) {
        if let Err(error) = unsafe { SetThreadPriority(GetCurrentThread(), self.previous) } {
            eprintln!("Could not restore the thread priority: {error}");
        }
    }
}

#[cfg(not(windows))]
impl RaisedPriority {
    pub(super) fn new() -> Result<Self, String> {
        Ok(Self {})
    }
}
