use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{Listener, Manager};
use tokio::sync::Semaphore;

const MAX_OPERATIONS: usize = 128;
const MAX_ACTIVE_WORK: usize = 8;
const MAX_ACTIVE_CONTROL: usize = 16;
const MAX_RESULT_BYTES: usize = 64 * 1024 * 1024;
const MAX_RETAINED_BYTES: usize = 128 * 1024 * 1024;
const CHUNK_BYTES: usize = 262_144;

#[derive(Clone, Copy, serde::Serialize)]
pub(crate) enum OperationDomain {
    Speech,
    Media,
    Ralph,
    Scheduler,
    Instructions,
    Workspace,
    DeviceSettings,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum Request {
    Invoke {
        id: String,
        command: String,
        args: Value,
    },
    Read {
        id: String,
        offset: usize,
    },
    Events {
        after: u64,
    },
    Release {
        id: String,
    },
}

struct Operation {
    control: bool,
    digest: Vec<u8>,
    result: Option<Result<String, Value>>,
    touched: Instant,
}

#[derive(Default)]
struct Inner {
    operations: HashMap<String, Operation>,
    events: VecDeque<(u64, String, Value)>,
    cursor: u64,
}

#[derive(Clone)]
pub(crate) struct FleetOperationState {
    inner: Arc<Mutex<Inner>>,
    control_slots: Arc<Semaphore>,
}

impl Default for FleetOperationState {
    fn default() -> Self {
        Self {
            inner: Arc::default(),
            control_slots: Arc::new(Semaphore::new(MAX_ACTIVE_CONTROL)),
        }
    }
}

impl Inner {
    fn reserve(&mut self, control: bool) -> bool {
        let active_work = self
            .operations
            .values()
            .filter(|operation| operation.result.is_none() && !operation.control)
            .count();
        if !control && active_work >= MAX_ACTIVE_WORK {
            return false;
        }
        self.operations.len() < MAX_OPERATIONS || self.remove_oldest_result()
    }

    fn remove_oldest_result(&mut self) -> bool {
        let oldest = self
            .operations
            .iter()
            .filter(|(_, operation)| operation.result.is_some())
            .min_by_key(|(_, operation)| operation.touched)
            .map(|(id, _)| id.clone());
        oldest.is_some_and(|id| self.operations.remove(&id).is_some())
    }

    fn retained_bytes(&self) -> usize {
        self.operations
            .values()
            .filter_map(|operation| operation.result.as_ref()?.as_ref().ok())
            .map(String::len)
            .sum()
    }

    fn complete(&mut self, id: &str, result: Result<String, Value>) {
        let bytes = result.as_ref().map_or(0, String::len);
        while self.retained_bytes() + bytes > MAX_RETAINED_BYTES && self.remove_oldest_result() {}
        if let Some(operation) = self.operations.get_mut(id) {
            operation.result = Some(result);
            operation.touched = Instant::now();
        }
    }
}

pub(crate) fn initialize(app: &tauri::AppHandle) {
    for name in [
        "media-import-progress",
        "media-civitai-download-progress",
        "desktop-task-progress",
        "machdoch://user-settings-changed",
        "machdoch://desktop-settings-changed",
        "machdoch://settings-imported",
    ] {
        let state = app.state::<FleetOperationState>().inner().clone();
        app.listen(name, move |event| {
            let Ok(payload) = serde_json::from_str::<Value>(event.payload()) else {
                return;
            };
            if event.payload().len() > 16_384 {
                return;
            }
            let Ok(mut inner) = state.inner.lock() else {
                return;
            };
            inner.cursor += 1;
            let cursor = inner.cursor;
            inner.events.push_back((cursor, name.to_string(), payload));
            while inner.events.len() > 64 {
                inner.events.pop_front();
            }
        });
    }
}

fn is_control(domain: OperationDomain, command: &str, args: &Value) -> bool {
    match domain {
        OperationDomain::Instructions
        | OperationDomain::Workspace
        | OperationDomain::DeviceSettings => true,
        OperationDomain::Ralph => command != "run_ralph_command",
        OperationDomain::Scheduler => !matches!(
            args.pointer("/request/arguments/0").and_then(Value::as_str),
            Some("trigger" | "retry" | "run-due")
        ),
        OperationDomain::Speech => false,
        OperationDomain::Media => ![
            "media_analyze_",
            "media_auto_tag_",
            "media_create_pose_",
            "media_download_",
            "media_execute_",
            "media_generate_",
            "media_import_",
            "media_inspect_",
            "media_install_",
            "media_refmod_",
            "media_transform_",
            "run_media_flow_agent",
        ]
        .iter()
        .any(|prefix| command.starts_with(prefix)),
    }
}

pub(crate) fn handle(app: &tauri::AppHandle, request: Value, domain: OperationDomain) -> Value {
    match handle_request(app, request, domain) {
        Ok(response) => response,
        Err(error) => json!({ "state": "failed", "error": error }),
    }
}

fn handle_request(
    app: &tauri::AppHandle,
    request: Value,
    domain: OperationDomain,
) -> Result<Value, Value> {
    let request: Request =
        serde_json::from_value(request).map_err(|error| json!(error.to_string()))?;
    let state = app.state::<FleetOperationState>();
    let mut inner = state
        .inner
        .lock()
        .map_err(|_| json!("Remote state is unavailable."))?;
    inner.operations.retain(|_, operation| {
        operation.result.is_none() || operation.touched.elapsed() < Duration::from_secs(600)
    });
    match request {
        Request::Release { id } => {
            if inner
                .operations
                .get(&id)
                .is_some_and(|op| op.result.is_none())
            {
                return Err(json!("Remote operation is still running."));
            }
            inner.operations.remove(&id);
            Ok(json!({ "state": "complete", "chunk": "", "offset": 0, "total": 0 }))
        }
        Request::Invoke { id, command, args } => {
            if id.len() != 36
                || !id.bytes().enumerate().all(|(index, byte)| {
                    if [8, 13, 18, 23].contains(&index) {
                        byte == b'-'
                    } else {
                        byte.is_ascii_hexdigit()
                    }
                })
            {
                return Err(json!("Invalid remote operation ID."));
            }
            let encoded = serde_json::to_vec(&json!([domain, command, args]))
                .map_err(|error| json!(error.to_string()))?;
            let max_request_bytes = if matches!(
                command.as_str(),
                "save_workspace_mcp_config_document" | "save_user_mcp_config_document"
            ) {
                3_000_000
            } else if command == "run_media_flow_agent"
                || command == "run_ralph_command"
                || command == "run_scheduler_command"
                || command == "run_instruction_command"
                || command == "save_workspace_file"
                || command == "save_workspace_run_configuration_document"
                || command == "precheck_workspace_run_configuration_json"
            {
                2_200_000
            } else {
                1_048_576
            };
            if encoded.len() > max_request_bytes {
                return Err(json!("Remote request is too large."));
            }
            let digest = Sha256::digest(&encoded).to_vec();
            if let Some(operation) = inner.operations.get_mut(&id) {
                if operation.digest != digest {
                    return Err(json!(
                        "Remote operation ID was reused with different arguments."
                    ));
                }
                operation.touched = Instant::now();
                return Ok(json!({ "state": "pending" }));
            }
            let control = is_control(domain, &command, &args);
            if !inner.reserve(control) {
                return Err(json!(
                    "Remote operation queue is full. Wait for an operation to finish."
                ));
            }
            inner.operations.insert(
                id.clone(),
                Operation {
                    control,
                    digest,
                    result: None,
                    touched: Instant::now(),
                },
            );
            let shared = state.inner.clone();
            let control_slots = state.control_slots.clone();
            let app = app.clone();
            let operation_id = id.clone();
            tauri::async_runtime::spawn(async move {
                let _slot = if control {
                    control_slots.acquire_owned().await.ok()
                } else {
                    None
                };
                let worker = tauri::async_runtime::spawn(async move {
                    match domain {
                        OperationDomain::Speech => {
                            crate::speech_remote::invoke(&app, &command, &args).await
                        }
                        OperationDomain::DeviceSettings => {
                            crate::fleet_control::device_settings::invoke(&app, &command, &args)
                                .await
                        }
                        OperationDomain::Workspace => {
                            crate::fleet_control::workspace_tools::invoke(app, command, args).await
                        }
                        OperationDomain::Instructions => {
                            crate::fleet_control::instructions::invoke(app, command, args).await
                        }
                        OperationDomain::Ralph => {
                            crate::fleet_control::ralph::invoke(app, command, args).await
                        }
                        OperationDomain::Scheduler => {
                            crate::fleet_control::scheduler::invoke(
                                app,
                                command,
                                args,
                                operation_id,
                            )
                            .await
                        }
                        OperationDomain::Media => tauri::async_runtime::spawn_blocking(move || {
                            tauri::async_runtime::block_on(Box::pin(
                                crate::media::fleet_dispatch::invoke(app, command, args),
                            ))
                        })
                        .await
                        .unwrap_or_else(|error| {
                            Err(json!(format!("Remote worker failed: {error}")))
                        }),
                    }
                });
                let result = match worker.await {
                    Ok(result) => result.and_then(|value| {
                        let bytes =
                            serde_json::to_vec(&value).map_err(|error| json!(error.to_string()))?;
                        if bytes.len() > MAX_RESULT_BYTES * 3 / 4 {
                            return Err(json!("Remote response is too large."));
                        }
                        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
                    }),
                    Err(error) => Err(json!(format!("Remote worker failed: {error}"))),
                };
                if let Ok(mut inner) = shared.lock() {
                    inner.complete(&id, result);
                }
            });
            Ok(json!({ "state": "pending" }))
        }
        Request::Read { id, offset } => {
            let operation = inner.operations.get_mut(&id).ok_or_else(|| {
                json!("Remote operation expired. Refresh and check Activity before retrying.")
            })?;
            operation.touched = Instant::now();
            match &operation.result {
                None => Ok(json!({ "state": "pending" })),
                Some(Err(error)) => Err(error.clone()),
                Some(Ok(result)) => {
                    if offset > result.len() {
                        return Err(json!("Invalid remote response offset."));
                    }
                    let end = result.len().min(offset + CHUNK_BYTES);
                    Ok(
                        json!({ "state": "complete", "chunk": &result[offset..end], "offset": offset, "total": result.len() }),
                    )
                }
            }
        }
        Request::Events { after } => Ok(json!({
            "state": "events", "cursor": inner.cursor,
            "events": inner.events.iter().filter(|(cursor, name, _)| *cursor > after && match domain {
                OperationDomain::Media => name.starts_with("media-"),
                OperationDomain::Speech => name == "machdoch://speech-job" || name == "machdoch://speech-error",
                OperationDomain::Ralph | OperationDomain::Scheduler => name == "desktop-task-progress",
                OperationDomain::DeviceSettings => matches!(name.as_str(), "machdoch://user-settings-changed" | "machdoch://desktop-settings-changed" | "machdoch://settings-imported"),
                OperationDomain::Workspace | OperationDomain::Instructions => false,
            }).map(|(_, name, payload)| json!({ "name": name, "payload": payload })).collect::<Vec<_>>()
        })),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn operation(control: bool, result: Option<Result<String, Value>>) -> Operation {
        Operation {
            control,
            digest: Vec::new(),
            result,
            touched: Instant::now(),
        }
    }

    fn active(count: usize, control: bool) -> Inner {
        Inner {
            operations: (0..count)
                .map(|index| (format!("active-{index}"), operation(control, None)))
                .collect(),
            ..Inner::default()
        }
    }

    #[test]
    fn waiting_refreshes_are_queued_and_leave_room_for_generation() {
        let mut refreshes = active(MAX_ACTIVE_CONTROL * 2, true);
        assert!(refreshes.reserve(true));
        assert!(refreshes.reserve(false));
    }

    #[test]
    fn running_generations_leave_room_for_status_and_cancellation() {
        let mut generations = active(MAX_ACTIVE_WORK, false);
        assert!(!generations.reserve(false));
        assert!(generations.reserve(true));
    }

    #[test]
    fn abandoned_results_make_room_oldest_first() {
        let mut inner = active(MAX_OPERATIONS - 2, true);
        for id in ["older", "newer"] {
            inner
                .operations
                .insert(id.into(), operation(true, Some(Ok(String::new()))));
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(inner.reserve(true));
        assert!(!inner.operations.contains_key("older"));
        assert!(inner.operations.contains_key("newer"));
        inner
            .operations
            .insert("latest".into(), operation(true, None));
        assert!(inner.reserve(true));
        inner
            .operations
            .insert("last".into(), operation(true, None));
        assert!(!inner.reserve(true));
    }

    #[test]
    fn a_new_result_replaces_abandoned_results_when_storage_is_full() {
        let mut inner = active(1, true);
        inner.operations.insert(
            "abandoned".into(),
            operation(true, Some(Ok("x".repeat(MAX_RETAINED_BYTES)))),
        );
        inner.complete("active-0", Ok("result".into()));
        assert!(!inner.operations.contains_key("abandoned"));
        assert_eq!(
            inner.operations["active-0"].result,
            Some(Ok("result".to_string()))
        );
    }

    #[test]
    fn only_long_media_commands_count_as_work() {
        for command in [
            "media_cancel_run",
            "media_discover_workspace_models",
            "media_get_model_catalog",
            "media_initialize_runtime",
            "media_list_run_page",
            "media_write_studio_state",
            "media_write_transfer",
        ] {
            assert!(is_control(OperationDomain::Media, command, &Value::Null));
        }
        for command in [
            "media_generate_images",
            "media_import_asset",
            "media_execute_workflow",
        ] {
            assert!(!is_control(OperationDomain::Media, command, &Value::Null));
        }
    }
}
