use std::{
    ffi::{c_char, c_void, CStr, CString},
    path::Path,
    sync::{Mutex, OnceLock, PoisonError},
};

use libloading::Library;

const SUPPORT_LIBRARIES: &[&str] = if cfg!(windows) {
    &["libomp.dll", "ggml-base.dll"]
} else {
    &["libggml-base.so.1"]
};
const BACKEND_LIBRARY: &str = if cfg!(windows) {
    "ggml.dll"
} else {
    "libggml.so.1"
};
const MODEL_LIBRARY: &str = if cfg!(windows) {
    "llama.dll"
} else {
    "libllama.so.1"
};
const WARNING_LEVEL: i32 = 3;
const ERROR_LEVEL: i32 = 4;

pub(super) type Token = i32;

#[repr(C)]
pub(super) struct Model {
    _opaque: [u8; 0],
}

#[repr(C)]
pub(super) struct Context {
    _opaque: [u8; 0],
}

#[repr(C)]
pub(super) struct Vocabulary {
    _opaque: [u8; 0],
}

#[repr(C)]
pub(super) struct Memory {
    _opaque: [u8; 0],
}

#[repr(C)]
pub(super) struct Sampler {
    _opaque: [u8; 0],
}

#[repr(C)]
pub(super) struct ModelParameters {
    defaults: [u64; 10],
}

#[repr(C)]
pub(super) struct ContextParameters {
    pub(super) context_tokens: u32,
    pub(super) batch_tokens: u32,
    defaults: [u64; 22],
}

#[repr(C)]
pub(super) struct SamplerParameters {
    without_timings: bool,
}

#[repr(C)]
pub(super) struct Batch {
    pub(super) count: i32,
    pub(super) tokens: *const Token,
    pub(super) embeddings: *const f32,
    pub(super) positions: *const i32,
    pub(super) sequence_counts: *const i32,
    pub(super) sequences: *const *const i32,
    pub(super) outputs: *const i8,
}

type LogCallback = extern "C" fn(i32, *const c_char, *mut c_void);

pub(super) struct Api {
    pub(super) model_defaults: unsafe extern "C" fn() -> ModelParameters,
    pub(super) context_defaults: unsafe extern "C" fn() -> ContextParameters,
    pub(super) sampler_defaults: unsafe extern "C" fn() -> SamplerParameters,
    pub(super) model_load: unsafe extern "C" fn(*const c_char, ModelParameters) -> *mut Model,
    pub(super) model_free: unsafe extern "C" fn(*mut Model),
    pub(super) model_vocabulary: unsafe extern "C" fn(*const Model) -> *const Vocabulary,
    pub(super) model_width: unsafe extern "C" fn(*const Model) -> i32,
    pub(super) context_create: unsafe extern "C" fn(*mut Model, ContextParameters) -> *mut Context,
    pub(super) context_free: unsafe extern "C" fn(*mut Context),
    pub(super) context_memory: unsafe extern "C" fn(*const Context) -> *mut Memory,
    pub(super) memory_clear: unsafe extern "C" fn(*mut Memory, bool),
    pub(super) decode: unsafe extern "C" fn(*mut Context, Batch) -> i32,
    pub(super) first_token: unsafe extern "C" fn(*const Vocabulary) -> Token,
    pub(super) is_end: unsafe extern "C" fn(*const Vocabulary, Token) -> bool,
    pub(super) tokenize: unsafe extern "C" fn(
        *const Vocabulary,
        *const c_char,
        i32,
        *mut Token,
        i32,
        bool,
        bool,
    ) -> i32,
    pub(super) detokenize: unsafe extern "C" fn(
        *const Vocabulary,
        *const Token,
        i32,
        *mut c_char,
        i32,
        bool,
        bool,
    ) -> i32,
    pub(super) sampler_chain: unsafe extern "C" fn(SamplerParameters) -> *mut Sampler,
    pub(super) sampler_add: unsafe extern "C" fn(*mut Sampler, *mut Sampler),
    pub(super) sampler_temperature: unsafe extern "C" fn(f32) -> *mut Sampler,
    pub(super) sampler_random: unsafe extern "C" fn(u32) -> *mut Sampler,
    pub(super) sample: unsafe extern "C" fn(*mut Sampler, *mut Context, i32) -> Token,
    pub(super) sampler_free: unsafe extern "C" fn(*mut Sampler),
    _libraries: Vec<Library>,
}

fn open(folder: &Path, file: &str) -> Result<Library, String> {
    unsafe { Library::new(folder.join(file)) }
        .map_err(|error| format!("Could not load llama.cpp: {error}"))
}

fn function<T: Copy>(library: &Library, name: &str) -> Result<T, String> {
    unsafe { library.get::<T>(name.as_bytes()) }
        .map(|function| *function)
        .map_err(|error| format!("Could not load llama.cpp: {error}"))
}

extern "C" fn report_problem(level: i32, text: *const c_char, _: *mut c_void) {
    if matches!(level, WARNING_LEVEL | ERROR_LEVEL) && !text.is_null() {
        eprint!("{}", unsafe { CStr::from_ptr(text) }.to_string_lossy());
    }
}

pub(super) fn path_text(path: &Path) -> Result<CString, String> {
    path.to_str()
        .and_then(|text| CString::new(text).ok())
        .ok_or_else(|| format!("{} cannot be passed to llama.cpp", path.display()))
}

impl Api {
    fn load(folder: &Path) -> Result<Self, String> {
        let mut libraries = SUPPORT_LIBRARIES
            .iter()
            .map(|file| open(folder, file))
            .collect::<Result<Vec<_>, _>>()?;
        let backends = open(folder, BACKEND_LIBRARY)?;
        let llama = open(folder, MODEL_LIBRARY)?;
        let log_set: unsafe extern "C" fn(LogCallback, *mut c_void) =
            function(&llama, "llama_log_set")?;
        let load_backends: unsafe extern "C" fn(*const c_char) =
            function(&backends, "ggml_backend_load_all_from_path")?;
        let path = path_text(folder)?;
        unsafe {
            log_set(report_problem, std::ptr::null_mut());
            load_backends(path.as_ptr());
        }
        Ok(Self {
            model_defaults: function(&llama, "llama_model_default_params")?,
            context_defaults: function(&llama, "llama_context_default_params")?,
            sampler_defaults: function(&llama, "llama_sampler_chain_default_params")?,
            model_load: function(&llama, "llama_model_load_from_file")?,
            model_free: function(&llama, "llama_model_free")?,
            model_vocabulary: function(&llama, "llama_model_get_vocab")?,
            model_width: function(&llama, "llama_model_n_embd")?,
            context_create: function(&llama, "llama_init_from_model")?,
            context_free: function(&llama, "llama_free")?,
            context_memory: function(&llama, "llama_get_memory")?,
            memory_clear: function(&llama, "llama_memory_clear")?,
            decode: function(&llama, "llama_decode")?,
            first_token: function(&llama, "llama_vocab_bos")?,
            is_end: function(&llama, "llama_vocab_is_eog")?,
            tokenize: function(&llama, "llama_tokenize")?,
            detokenize: function(&llama, "llama_detokenize")?,
            sampler_chain: function(&llama, "llama_sampler_chain_init")?,
            sampler_add: function(&llama, "llama_sampler_chain_add")?,
            sampler_temperature: function(&llama, "llama_sampler_init_temp")?,
            sampler_random: function(&llama, "llama_sampler_init_dist")?,
            sample: function(&llama, "llama_sampler_sample")?,
            sampler_free: function(&llama, "llama_sampler_free")?,
            _libraries: {
                libraries.extend([backends, llama]);
                libraries
            },
        })
    }

    pub(super) fn get(folder: &Path) -> Result<&'static Self, String> {
        static API: OnceLock<Api> = OnceLock::new();
        static LOADING: Mutex<()> = Mutex::new(());
        let _loading = LOADING.lock().unwrap_or_else(PoisonError::into_inner);
        match API.get() {
            Some(api) => Ok(api),
            None => {
                let api = Self::load(folder)?;
                Ok(API.get_or_init(|| api))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parameters_keep_the_layout_of_the_pinned_release() {
        assert_eq!(std::mem::size_of::<ModelParameters>(), 80);
        assert_eq!(std::mem::size_of::<ContextParameters>(), 184);
        assert_eq!(std::mem::size_of::<Batch>(), 56);
    }
}
