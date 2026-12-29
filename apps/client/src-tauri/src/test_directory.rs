use std::{
    fs,
    io::ErrorKind,
    ops::Deref,
    path::{Path, PathBuf},
    thread,
};

pub(crate) struct TestDirectory(PathBuf);

impl TestDirectory {
    pub(crate) fn new(path: impl Into<PathBuf>) -> Self {
        Self(path.into())
    }
}

impl Deref for TestDirectory {
    type Target = Path;

    fn deref(&self) -> &Path {
        &self.0
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        match fs::remove_dir_all(&self.0) {
            Err(error) if error.kind() != ErrorKind::NotFound && !thread::panicking() => {
                panic!("the test directory could not be removed: {error}")
            }
            _ => {}
        }
    }
}
