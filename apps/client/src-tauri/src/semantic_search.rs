use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};

use tokio_util::sync::CancellationToken;

use crate::inference::omnievie::{self, index::Index};

const SAVE_INTERVAL: Duration = Duration::from_secs(30);
const FUSION_OFFSET: f32 = 60.0;

pub(crate) enum Content {
    Text(String),
    Image(PathBuf),
}

pub(crate) struct Document {
    pub(crate) id: String,
    pub(crate) fingerprint: String,
    pub(crate) content: Content,
}

struct Library {
    path: PathBuf,
    index: Mutex<Index>,
    syncing: AtomicBool,
}

static LIBRARIES: Mutex<Option<HashMap<PathBuf, Arc<Library>>>> = Mutex::new(None);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn library(path: &Path) -> Result<Arc<Library>, String> {
    let mut libraries = lock(&LIBRARIES);
    let libraries = libraries.get_or_insert_with(HashMap::new);
    if let Some(library) = libraries.get(path) {
        return Ok(library.clone());
    }
    let library = Arc::new(Library {
        path: path.to_path_buf(),
        index: Mutex::new(Index::load(path)?),
        syncing: AtomicBool::new(false),
    });
    libraries.insert(path.to_path_buf(), library.clone());
    Ok(library)
}

fn encode(content: &Content) -> Result<Option<Vec<Vec<f32>>>, String> {
    let Some(mut loaded) = omnievie::encoder()? else {
        return Ok(None);
    };
    match content {
        Content::Text(text) => loaded
            .encoder()
            .encode_text(text, &CancellationToken::new())
            .map(Some),
        Content::Image(path) => {
            let image = image::ImageReader::open(path)
                .and_then(|reader| reader.with_guessed_format())
                .map_err(|error| error.to_string())?
                .decode()
                .map_err(|error| error.to_string())?
                .to_rgb8();
            loaded.encoder().encode_image(&image).map(Some)
        }
    }
}

impl Library {
    fn save(&self) -> Result<(), String> {
        lock(&self.index).save(&self.path)
    }

    fn update(&self, documents: Vec<Document>, releases: u64) -> Result<(), String> {
        let pending: Vec<Document> = {
            let mut index = lock(&self.index);
            let current: HashSet<&str> = documents.iter().map(|document| document.id.as_str()).collect();
            index.retain(|id| current.contains(id));
            documents
                .into_iter()
                .filter(|document| index.fingerprint(&document.id) != Some(document.fingerprint.as_str()))
                .collect()
        };
        let mut saved = Instant::now();
        for document in pending {
            if omnievie::releases() != releases {
                break;
            }
            match encode(&document.content) {
                Ok(Some(vectors)) => lock(&self.index).insert(&document.id, &document.fingerprint, &vectors)?,
                Ok(None) => break,
                Err(error) => eprintln!("Semantic search could not index {}: {error}", document.id),
            }
            if saved.elapsed() >= SAVE_INTERVAL {
                self.save()?;
                saved = Instant::now();
            }
        }
        self.save()
    }

    fn sync(self: Arc<Self>, documents: Vec<Document>) {
        if self.syncing.swap(true, Ordering::AcqRel) {
            return;
        }
        let releases = omnievie::releases();
        std::thread::spawn(move || {
            if let Err(error) = self.update(documents, releases) {
                eprintln!("Semantic search index {}: {error}", self.path.display());
            }
            self.syncing.store(false, Ordering::Release);
        });
    }
}

pub(crate) struct Found {
    pub(crate) ids: Vec<String>,
    pub(crate) pending: usize,
}

pub(crate) fn search(index_path: &Path, documents: Vec<Document>, query: &str, limit: usize) -> Result<Found, String> {
    let library = library(index_path)?;
    let Some(mut loaded) = omnievie::encoder()? else {
        return Ok(Found {
            ids: Vec::new(),
            pending: documents.len().max(1),
        });
    };
    let query = loaded.encoder().encode_query(query)?;
    drop(loaded);
    let (results, pending) = {
        let index = lock(&library.index);
        let pending = documents
            .iter()
            .filter(|document| index.fingerprint(&document.id) != Some(document.fingerprint.as_str()))
            .count();
        (index.search(&query.vectors, &query.weights, limit), pending)
    };
    library.sync(documents);
    Ok(Found {
        ids: results.into_iter().map(|(id, _)| id).collect(),
        pending,
    })
}

pub(crate) fn fuse(rankings: &[&[String]], limit: usize) -> Vec<String> {
    let mut scores: HashMap<&str, (f32, usize)> = HashMap::new();
    let mut order = 0;
    for ranking in rankings {
        for (rank, id) in ranking.iter().enumerate() {
            let entry = scores.entry(id.as_str()).or_insert_with(|| {
                order += 1;
                (0.0, order)
            });
            entry.0 += 1.0 / (FUSION_OFFSET + rank as f32 + 1.0);
        }
    }
    let mut fused: Vec<(&str, (f32, usize))> = scores.into_iter().collect();
    fused.sort_by(|left, right| right.1 .0.total_cmp(&left.1 .0).then(left.1 .1.cmp(&right.1 .1)));
    fused.into_iter().take(limit).map(|(id, _)| id.to_string()).collect()
}

#[cfg(test)]
mod tests {
    use super::{fuse, search, Content, Document};

    #[test]
    fn search_reports_pending_while_a_gpu_job_runs() {
        let _gpu = crate::inference::claim_gpu();
        let documents = vec![Document {
            id: "lake".to_string(),
            fingerprint: "digest".to_string(),
            content: Content::Text("A mountain lake".to_string()),
        }];
        let index = std::env::temp_dir().join("machdoch-search-while-gpu-busy.bin");
        let found = search(&index, documents, "lake", 5).unwrap();
        assert!(found.ids.is_empty());
        assert_eq!(found.pending, 1);
        assert!(!index.exists());
    }

    #[test]
    fn fusion_ranks_shared_results_first() {
        let lexical = ["a".to_string(), "b".to_string()];
        let semantic = ["c".to_string(), "b".to_string()];
        assert_eq!(fuse(&[&lexical, &semantic], 3), ["b", "a", "c"]);
    }
}
