pub(crate) mod causal;
pub(crate) mod chat_server;
pub(crate) mod device;
pub(crate) mod flux2_vae;
pub(crate) mod graph;
pub(crate) mod hy_mt3;
pub(crate) mod kandinsky_sr;
pub(crate) mod kandinsky_vsr;
pub(crate) mod layers;
pub(crate) mod llama;
pub(crate) mod network;
pub(crate) mod omnievie;
pub(crate) mod planner;
pub(crate) mod random;
pub(crate) mod runtime;
pub(crate) mod steppe;
#[cfg(test)]
pub(crate) mod test_support;
pub(crate) mod tiles;
pub(crate) mod unlimited_svg;
pub(crate) mod wan_vae;
pub(crate) mod weights;

use std::{
    sync::{Arc, PoisonError, RwLock, RwLockReadGuard, RwLockWriteGuard, TryLockError},
    time::Duration,
};

use crate::install::{
    self,
    manager::{DerivedHandler, DerivedJob},
};

/// How long a stopped model process may take to give back its memory.
pub(crate) const MODEL_PROCESS_STOP_TIMEOUT: Duration = Duration::from_secs(60);

fn prepare_weights(job: &DerivedJob) -> Result<(), String> {
    let model = job
        .spec
        .options
        .get("model")
        .and_then(|value| value.as_str())
        .ok_or("The model option is missing")?;
    let source = job
        .spec
        .options
        .get("source")
        .and_then(|value| value.as_str())
        .ok_or("The source option is missing")?;
    let source = job.location.join(source);
    let device = device::Device::detect();
    let backend = install::active_backend();
    match model {
        "hy-mt3" => {
            let config = hy_mt3::Config::read(&source)?;
            let plan = hy_mt3::plan(&config, device, backend)?;
            hy_mt3::convert::convert(&source, &job.output, plan.precision, &job.stop)
        }
        "steppe" => steppe::prepare_steppe(&source, &job.output, &job.stop),
        "steppe-wan" => steppe::prepare_steppe_wan(&source, &job.output, &job.stop),
        "flux2-vae" | "wan-vae" => steppe::prepare_vae(&source, &job.output, &job.stop),
        "kandinsky-sr" => kandinsky_sr::prepare_transformer(&source, &job.output, &job.stop),
        "kandinsky-sr-vae" => kandinsky_sr::prepare_vae(&source, &job.output, &job.stop),
        "kandinsky-vsr" => kandinsky_vsr::prepare_transformer(&source, &job.output, &job.stop),
        "kandinsky-vsr-vae" => kandinsky_vsr::prepare_vae(&source, &job.output, &job.stop),
        "kandinsky-vsr-upscaler-x2" => {
            kandinsky_vsr::prepare_upscaler(&source, &job.output, 2, &job.stop)
        }
        "kandinsky-vsr-upscaler-x4" => {
            kandinsky_vsr::prepare_upscaler(&source, &job.output, 4, &job.stop)
        }
        "omnievie" => omnievie::prepare(&source, &job.output, &job.stop),
        "unlimited-svg" => unlimited_svg::prepare(&source, &job.output, &job.stop),
        other => Err(format!("No weight preparation is available for {other}")),
    }
}

pub(crate) fn require_model(component: &str) -> Result<std::path::PathBuf, String> {
    install::require(runtime::component(install::active_backend()))?;
    install::require(component)
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Resident {
    Translator,
    Steppe,
    SteppeWan,
    Retrieval,
    None,
}

pub(crate) fn keep_only(kept: Resident) {
    if kept != Resident::Retrieval {
        chat_server::release();
    }
    if kept != Resident::Translator {
        hy_mt3::release();
    }
    if kept != Resident::Steppe {
        steppe::release();
    }
    if kept != Resident::SteppeWan {
        steppe::wan::release();
    }
    if kept != Resident::Retrieval {
        omnievie::release();
    }
}

pub(crate) fn release() {
    keep_only(Resident::None);
}

static GPU_JOB: RwLock<()> = RwLock::new(());

pub(crate) fn claim_gpu() -> RwLockWriteGuard<'static, ()> {
    let claim = GPU_JOB.write().unwrap_or_else(PoisonError::into_inner);
    chat_server::release();
    claim
}

pub(crate) fn wait_for_gpu() -> RwLockReadGuard<'static, ()> {
    GPU_JOB.read().unwrap_or_else(PoisonError::into_inner)
}

pub(crate) fn share_gpu() -> Option<RwLockReadGuard<'static, ()>> {
    match GPU_JOB.try_read() {
        Ok(guard) => Some(guard),
        Err(TryLockError::Poisoned(poisoned)) => Some(poisoned.into_inner()),
        Err(TryLockError::WouldBlock) => None,
    }
}

pub(crate) fn handlers() -> Vec<(&'static str, DerivedHandler)> {
    let weights: DerivedHandler = Arc::new(prepare_weights);
    vec![("native-weights", weights)]
}

#[tauri::command]
pub(crate) async fn translate_text(
    text: String,
    target_language: String,
    variant: Option<String>,
) -> Result<String, String> {
    if text.trim().is_empty() {
        return Ok(String::new());
    }
    if text.chars().count() > 8000 {
        return Err("Translate up to 8,000 characters at a time.".to_string());
    }
    let variant = hy_mt3::variant(variant.as_deref())?;
    let stop = tokio_util::sync::CancellationToken::new();
    tauri::async_runtime::spawn_blocking(move || {
        hy_mt3::translate(variant, &text, &target_language, &stop)
    })
    .await
    .map_err(|error| error.to_string())?
}
