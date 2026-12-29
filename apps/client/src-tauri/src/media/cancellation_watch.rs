use std::{sync::mpsc, time::Duration};

use tokio_util::sync::CancellationToken;

use super::{database, MediaRuntimePaths};

const POLL_INTERVAL: Duration = Duration::from_millis(500);

pub(super) fn start(
    paths: &MediaRuntimePaths,
    run_id: &str,
    stop: &CancellationToken,
) -> mpsc::Sender<()> {
    let (finished, done) = mpsc::channel::<()>();
    let (paths, run_id, stop) = (paths.clone(), run_id.to_string(), stop.clone());
    std::thread::spawn(move || {
        while let Err(mpsc::RecvTimeoutError::Timeout) = done.recv_timeout(POLL_INTERVAL) {
            match database::is_cancellation_requested(&paths, &run_id) {
                Ok(true) => return stop.cancel(),
                Ok(false) => {}
                Err(error) => eprintln!("Run {run_id} could not be read: {error}"),
            }
        }
    });
    finished
}
