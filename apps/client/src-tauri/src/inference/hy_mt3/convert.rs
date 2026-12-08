use std::path::Path;

use half::f16;
use tokio_util::sync::CancellationToken;

use super::config::Config;
use crate::inference::{
    planner::Precision,
    weights::{self, CacheWriter, Dtype, SafeTensors},
};

fn transpose(values: &[f32], rows: usize, columns: usize) -> Vec<f32> {
    let mut output = vec![0f32; values.len()];
    for row in 0..rows {
        for column in 0..columns {
            output[column * rows + row] = values[row * columns + column];
        }
    }
    output
}

fn stacked(source: &SafeTensors, names: &[String]) -> Result<(usize, usize, Vec<f32>), String> {
    let mut rows = 0;
    let mut columns = 0;
    let mut values = Vec::new();
    for name in names {
        let (shape, data) = source.f32(name)?;
        let [out, inner] = shape[..] else {
            return Err(format!("{name} is not a matrix"));
        };
        if columns != 0 && columns != inner as usize {
            return Err(format!("{name} has an unexpected width"));
        }
        columns = inner as usize;
        rows += out as usize;
        values.extend(data);
    }
    Ok((rows, columns, values))
}

pub(crate) fn add_linear(
    output: &mut CacheWriter,
    name: &str,
    rows: usize,
    columns: usize,
    values: &[f32],
    precision: Precision,
) -> Result<(), String> {
    match precision {
        Precision::F16 => output.add_f16(
            name,
            &[columns as i64, rows as i64],
            &transpose(values, rows, columns),
        ),
        Precision::Int8 | Precision::Int4 => {
            let bits = precision.bits();
            let quantized = weights::quantize(values, rows, columns, bits);
            let blob = weights::BLOCK * bits as usize / 8;
            output.add(
                &format!("{name}.q"),
                Dtype::U8,
                &[rows as i64, quantized.blocks as i64, blob as i64],
                &quantized.packed,
            )?;
            let scales: Vec<u8> = quantized
                .scales
                .iter()
                .flat_map(|scale| f16::from_f32(*scale).to_le_bytes())
                .collect();
            output.add(
                &format!("{name}.s"),
                Dtype::F16,
                &[(rows * quantized.blocks) as i64],
                &scales,
            )?;
            output.add(
                &format!("{name}.z"),
                Dtype::U8,
                &[quantized.zero_points.len() as i64],
                &quantized.zero_points,
            )
        }
    }
}

fn vector(
    output: &mut CacheWriter,
    source: &SafeTensors,
    name: &str,
    target: &str,
) -> Result<(), String> {
    let (shape, values) = source.f32(name)?;
    output.add_f16(target, &shape, &values)
}

pub(crate) fn convert(
    source_directory: &Path,
    output_path: &Path,
    precision: Precision,
    stop: &CancellationToken,
) -> Result<(), String> {
    let config = Config::read(source_directory)?;
    let source = SafeTensors::open_dir(source_directory)?;
    let mut output = CacheWriter::create(output_path)?;
    vector(&mut output, &source, "model.embed_tokens.weight", "embed")?;
    vector(&mut output, &source, "model.norm.weight", "norm")?;
    for layer in 0..config.num_hidden_layers {
        if stop.is_cancelled() {
            return Err("Preparation was stopped".to_string());
        }
        let prefix = format!("model.layers.{layer}");
        let target = format!("l{layer}");
        vector(
            &mut output,
            &source,
            &format!("{prefix}.input_layernorm.weight"),
            &format!("{target}.in_norm"),
        )?;
        vector(
            &mut output,
            &source,
            &format!("{prefix}.post_attention_layernorm.weight"),
            &format!("{target}.post_norm"),
        )?;
        vector(
            &mut output,
            &source,
            &format!("{prefix}.self_attn.query_layernorm.weight"),
            &format!("{target}.q_norm"),
        )?;
        vector(
            &mut output,
            &source,
            &format!("{prefix}.self_attn.key_layernorm.weight"),
            &format!("{target}.k_norm"),
        )?;
        let projections = |names: &[&str]| {
            names
                .iter()
                .map(|name| format!("{prefix}.{name}.weight"))
                .collect::<Vec<_>>()
        };
        for (name, sources) in [
            (
                "qkv",
                projections(&["self_attn.q_proj", "self_attn.k_proj", "self_attn.v_proj"]),
            ),
            ("o", projections(&["self_attn.o_proj"])),
            ("gate_up", projections(&["mlp.gate_proj", "mlp.up_proj"])),
            ("down", projections(&["mlp.down_proj"])),
        ] {
            let (rows, columns, values) = stacked(&source, &sources)?;
            add_linear(
                &mut output,
                &format!("{target}.{name}"),
                rows,
                columns,
                &values,
                precision,
            )?;
        }
    }
    output.finish(serde_json::json!({ "precision": precision }))
}
