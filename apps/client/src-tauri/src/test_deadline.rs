use std::{
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const SHORTEST_DEADLINE: Duration = Duration::from_secs(4);

/// A deadline that still leaves time to start such a program on a busy computer.
pub(crate) fn deadline_covering_start_of(command: &mut Command) -> Duration {
    let started = Instant::now();
    let status = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .status()
        .expect("the measured program should start");
    assert!(status.success(), "the measured program should succeed");
    (started.elapsed() * 10).max(SHORTEST_DEADLINE)
}
