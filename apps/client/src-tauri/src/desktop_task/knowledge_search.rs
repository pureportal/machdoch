use std::{collections::HashMap, path::Path};

use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};

use crate::{
    inference::omnievie,
    semantic_search::{self, Content, Document},
};

const STATE_DIRECTORY: &str = ".machdoch/local/state";
const LIBRARY_FILE: &str = "workspace-library.sqlite";
const INDEX_FILE: &str = "workspace-semantic.bin";

fn hit_id(hit: &Value) -> String {
    format!("{}:{}:{}", hit["path"].as_str().unwrap_or_default(), hit["startLine"], hit["endLine"])
}

fn read_chunks(library: &Path) -> Result<Vec<Value>, String> {
    let failed = |error: rusqlite::Error| format!("Could not read the workspace library: {error}");
    let connection = Connection::open_with_flags(library, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(failed)?;
    let mut statement = connection
        .prepare("SELECT path, startLine, endLine, fingerprint, content FROM chunks")
        .map_err(failed)?;
    let rows = statement
        .query_map([], |row| {
            Ok(json!({
                "path": row.get::<_, String>(0)?,
                "startLine": row.get::<_, f64>(1)? as i64,
                "endLine": row.get::<_, f64>(2)? as i64,
                "fingerprint": row.get::<_, String>(3)?,
                "excerpt": row.get::<_, String>(4)?,
            }))
        })
        .map_err(failed)?;
    rows.collect::<Result<_, _>>().map_err(failed)
}

pub(super) fn add_semantic_hits(workspace_root: &str, input: &Value, mut result: Value) -> Result<Value, String> {
    let (Some("search"), Some(query)) = (input["action"].as_str(), input["query"].as_str()) else {
        return Ok(result);
    };
    if !omnievie::installed() {
        return Ok(result);
    }
    let limit = input["limit"].as_u64().unwrap_or(20) as usize;
    let state = Path::new(workspace_root).join(STATE_DIRECTORY);
    let mut chunks: HashMap<String, Value> = read_chunks(&state.join(LIBRARY_FILE))?
        .into_iter()
        .map(|chunk| (hit_id(&chunk), chunk))
        .collect();
    let documents = chunks
        .iter()
        .map(|(id, chunk)| Document {
            id: id.clone(),
            fingerprint: chunk["fingerprint"].as_str().unwrap_or_default().to_string(),
            content: Content::Text(chunk["excerpt"].as_str().unwrap_or_default().to_string()),
        })
        .collect();
    let semantic = semantic_search::search(&state.join(INDEX_FILE), documents, query, limit)?;
    if semantic.pending > 0 {
        result["semanticIndexPending"] = json!(semantic.pending);
    }
    let semantic = semantic.ids;
    let lexical_hits = result["hits"].as_array().cloned().unwrap_or_default();
    let lexical: Vec<String> = lexical_hits.iter().map(hit_id).collect();
    for (id, hit) in lexical.iter().zip(lexical_hits) {
        chunks.insert(id.clone(), hit);
    }
    result["hits"] = semantic_search::fuse(&[&lexical, &semantic], limit)
        .into_iter()
        .filter_map(|id| chunks.remove(&id))
        .collect();
    Ok(result)
}
