use serde::Serialize;
use tauri::AppHandle;

use super::{
    database,
    error::{command_result, MediaCommandResult},
    transform::cas_relative_path,
    MediaResult, MediaRuntimePaths,
};
use crate::semantic_search::{self, Content, Document};

const INDEX_FILE: &str = "semantic-index.bin";

fn image_documents(paths: &MediaRuntimePaths) -> MediaResult<Vec<Document>> {
    let connection = database::open(paths)?;
    let mut statement = connection
        .prepare(
            "SELECT a.id, a.blob_digest FROM assets a JOIN blobs b ON b.digest = a.blob_digest\n\
             WHERE a.deleted_at IS NULL AND b.available = 1 AND a.kind = 'image'\n\
               AND a.mime_type IN ('image/png', 'image/jpeg', 'image/webp')\n\
             ORDER BY a.created_at DESC",
        )
        .map_err(|error| format!("failed to list images for search: {error}"))?;
    let rows = statement
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
        .map_err(|error| format!("failed to list images for search: {error}"))?;
    rows.map(|row| {
        let (id, digest) = row.map_err(|error| format!("failed to list images for search: {error}"))?;
        Ok(Document {
            id,
            content: Content::Image(paths.blobs.join(cas_relative_path(&digest))),
            fingerprint: digest,
        })
    })
    .collect()
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MediaSemanticSearch {
    asset_ids: Vec<String>,
    pending: usize,
}

#[tauri::command]
pub(crate) async fn media_semantic_search(
    app: AppHandle,
    query: String,
    limit: u32,
) -> MediaCommandResult<MediaSemanticSearch> {
    let result = tauri::async_runtime::spawn_blocking(move || -> MediaResult<MediaSemanticSearch> {
        if !crate::inference::omnievie::installed() || query.trim().is_empty() {
            return Ok(MediaSemanticSearch::default());
        }
        let paths = MediaRuntimePaths::resolve(&app)?;
        database::ensure_initialized(&paths)?;
        let documents = image_documents(&paths)?;
        let found = semantic_search::search(
            &paths.database.with_file_name(INDEX_FILE),
            documents,
            &query,
            limit.clamp(1, 200) as usize,
        )?;
        Ok(MediaSemanticSearch {
            asset_ids: found.ids,
            pending: found.pending,
        })
    })
    .await
    .map_err(|error| format!("Media Studio search worker failed: {error}"))
    .and_then(|result| result);
    command_result("media_semantic_search", result)
}
