mod api;
mod priority;

use std::{ops::ControlFlow, path::Path, ptr::NonNull};

use api::{path_text, Api, Batch, Context, Model, Sampler, Token, Vocabulary};
use priority::RaisedPriority;

pub(crate) const FOLDER: &str = if cfg!(windows) {
    "runtimes/llama-cpp"
} else if cfg!(target_arch = "aarch64") {
    "runtimes/llama-cpp/linux-aarch64"
} else {
    "runtimes/llama-cpp/linux-x86_64"
};
const BATCH_TOKENS: u32 = 2048;

pub(crate) struct Writer {
    api: &'static Api,
    context: NonNull<Context>,
    model: NonNull<Model>,
    vocabulary: *const Vocabulary,
}

struct Sampling {
    api: &'static Api,
    chain: *mut Sampler,
}

impl Sampling {
    fn new(api: &'static Api, temperature: f32, seed: u32) -> Self {
        unsafe {
            let chain = (api.sampler_chain)((api.sampler_defaults)());
            (api.sampler_add)(chain, (api.sampler_temperature)(temperature));
            (api.sampler_add)(chain, (api.sampler_random)(seed));
            Self { api, chain }
        }
    }

    fn next(&mut self, context: NonNull<Context>) -> Token {
        unsafe { (self.api.sample)(self.chain, context.as_ptr(), -1) }
    }
}

impl Drop for Sampling {
    fn drop(&mut self) {
        unsafe { (self.api.sampler_free)(self.chain) }
    }
}

impl Writer {
    pub(crate) fn load(
        libraries: &Path,
        model: &Path,
        context_tokens: u32,
    ) -> Result<Self, String> {
        let api = Api::get(libraries)?;
        let path = path_text(model)?;
        unsafe {
            let model = NonNull::new((api.model_load)(path.as_ptr(), (api.model_defaults)()))
                .ok_or("The model could not be loaded. Close other apps that use the graphics card, then try again.")?;
            let mut parameters = (api.context_defaults)();
            parameters.context_tokens = context_tokens;
            parameters.batch_tokens = BATCH_TOKENS;
            let Some(context) = NonNull::new((api.context_create)(model.as_ptr(), parameters))
            else {
                (api.model_free)(model.as_ptr());
                return Err("The graphics card has too little free memory. Close other apps that use it, then try again.".to_string());
            };
            Ok(Self {
                api,
                context,
                model,
                vocabulary: (api.model_vocabulary)(model.as_ptr()),
            })
        }
    }

    pub(crate) fn width(&self) -> usize {
        unsafe { (self.api.model_width)(self.model.as_ptr()) as usize }
    }

    pub(crate) fn first_token(&self) -> Token {
        unsafe { (self.api.first_token)(self.vocabulary) }
    }

    pub(crate) fn tokens(&self, text: &str) -> Result<Vec<Token>, String> {
        let mut tokens = vec![0; text.len() + 1];
        let count = unsafe {
            (self.api.tokenize)(
                self.vocabulary,
                text.as_ptr().cast(),
                text.len() as i32,
                tokens.as_mut_ptr(),
                tokens.len() as i32,
                false,
                false,
            )
        };
        tokens.truncate(
            usize::try_from(count).map_err(|_| "The prompt could not be read".to_string())?,
        );
        Ok(tokens)
    }

    pub(crate) fn text(&self, tokens: &[Token]) -> String {
        let read = |buffer: &mut [u8]| unsafe {
            (self.api.detokenize)(
                self.vocabulary,
                tokens.as_ptr(),
                tokens.len() as i32,
                buffer.as_mut_ptr().cast(),
                buffer.len() as i32,
                true,
                false,
            )
        };
        let mut buffer = vec![0; read(&mut []).unsigned_abs() as usize];
        let length = read(&mut buffer).max(0) as usize;
        String::from_utf8_lossy(&buffer[..length]).into_owned()
    }

    pub(crate) fn clear(&mut self) {
        unsafe { (self.api.memory_clear)((self.api.context_memory)(self.context.as_ptr()), true) }
    }

    pub(crate) fn read(&mut self, tokens: &[Token]) -> Result<(), String> {
        self.decode(tokens.len(), tokens.as_ptr(), std::ptr::null())
    }

    pub(crate) fn read_embeddings(&mut self, embeddings: &[f32]) -> Result<(), String> {
        let count = embeddings.len() / self.width();
        self.decode(count, std::ptr::null(), embeddings.as_ptr())
    }

    fn decode(
        &mut self,
        count: usize,
        tokens: *const Token,
        embeddings: *const f32,
    ) -> Result<(), String> {
        let batch = Batch {
            count: count as i32,
            tokens,
            embeddings,
            positions: std::ptr::null(),
            sequence_counts: std::ptr::null(),
            sequences: std::ptr::null(),
            outputs: std::ptr::null(),
        };
        match unsafe { (self.api.decode)(self.context.as_ptr(), batch) } {
            0 => Ok(()),
            status => Err(format!(
                "The model stopped unexpectedly ({status}). Try again."
            )),
        }
    }

    pub(crate) fn write(
        &mut self,
        (temperature, seed): (f32, u32),
        limit: usize,
        mut proceed: impl FnMut(&[Token]) -> ControlFlow<()>,
    ) -> Result<Vec<Token>, String> {
        let _priority = RaisedPriority::new()?;
        let mut sampling = Sampling::new(self.api, temperature, seed);
        let mut written = Vec::new();
        while written.len() < limit {
            let token = sampling.next(self.context);
            if unsafe { (self.api.is_end)(self.vocabulary, token) } {
                break;
            }
            written.push(token);
            if proceed(&written).is_break() {
                break;
            }
            self.read(&[token])?;
        }
        Ok(written)
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        unsafe {
            (self.api.context_free)(self.context.as_ptr());
            (self.api.model_free)(self.model.as_ptr());
        }
    }
}
