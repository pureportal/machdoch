use std::{
    fs::File,
    io::{Read as _, Seek as _, SeekFrom},
    path::Path,
};

use half::bf16;
use tokio_util::sync::CancellationToken;

use crate::{
    gguf::{self, Tensor},
    inference::weights::{transpose_linear, CacheWriter},
};

const UNUSED: &str = "v.patch_embd.weight";
const UNBIASED_CONVOLUTIONS: [(&str, usize); 4] = [
    ("v.sam.neck.0", 256),
    ("v.sam.neck.2", 256),
    ("v.sam.net_2", 512),
    ("v.sam.net_3", 1024),
];

fn values(file: &mut File, tensor: &Tensor) -> Result<Vec<f32>, String> {
    let mut bytes = vec![0; tensor.bytes as usize];
    file.seek(SeekFrom::Start(tensor.offset))
        .and_then(|_| file.read_exact(&mut bytes))
        .map_err(|error| format!("Could not read {}: {error}", tensor.name))?;
    match tensor.kind {
        gguf::F32 => Ok(bytes
            .chunks_exact(4)
            .map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]))
            .collect()),
        gguf::BF16 => Ok(bytes
            .chunks_exact(2)
            .map(|chunk| bf16::from_le_bytes([chunk[0], chunk[1]]).to_f32())
            .collect()),
        _ => Err(format!("{} has an unsupported type", tensor.name)),
    }
}

pub(super) fn relative_positions(offsets: &[f32], head_width: usize) -> (Vec<i64>, Vec<f32>) {
    let side = (offsets.len() / head_width).div_ceil(2);
    let mut table = Vec::with_capacity(side * head_width * side);
    for query in 0..side {
        for channel in 0..head_width {
            for key in 0..side {
                table.push(offsets[(query + side - 1 - key) * head_width + channel]);
            }
        }
    }
    (vec![side as i64, head_width as i64, side as i64], table)
}

pub(super) fn convert(
    source: &Path,
    output: &Path,
    stop: &CancellationToken,
) -> Result<(), String> {
    let weights = gguf::read(source)?;
    let mut file = File::open(source).map_err(|error| error.to_string())?;
    let mut writer = CacheWriter::create(output)?;
    for tensor in weights
        .tensors
        .iter()
        .filter(|tensor| tensor.name != UNUSED)
    {
        if stop.is_cancelled() {
            return Err("Weight preparation was cancelled".to_string());
        }
        let values = values(&mut file, tensor)?;
        let name = tensor.name.as_str();
        if name.contains(".attn.pos_") {
            let (shape, table) = relative_positions(&values, tensor.shape[1] as usize);
            writer.add_f16(name, &shape, &table)?;
        } else if name.starts_with("v.position_embd") {
            writer.add_f16(name, &tensor.shape, &values)?;
        } else {
            for (name, shape, values) in transpose_linear(name, tensor.shape.clone(), values) {
                writer.add_f16(&name, &shape, &values)?;
            }
        }
    }
    for (name, channels) in UNBIASED_CONVOLUTIONS {
        writer.add_f16(
            &format!("{name}.bias"),
            &[channels as i64],
            &vec![0.0; channels],
        )?;
    }
    writer.finish(serde_json::json!({ "precision": "f16" }))
}
