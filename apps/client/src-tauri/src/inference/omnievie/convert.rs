use std::path::Path;

use tokio_util::sync::CancellationToken;

use super::{config::Config, VECTOR_WIDTH};
use crate::inference::weights::{CacheWriter, SafeTensors};

fn transpose(values: &[f32], rows: usize, columns: usize) -> Vec<f32> {
    let mut output = vec![0f32; values.len()];
    for row in 0..rows {
        for column in 0..columns {
            output[column * rows + row] = values[row * columns + column];
        }
    }
    output
}

struct Converter<'a> {
    source: &'a SafeTensors,
    output: CacheWriter,
}

impl Converter<'_> {
    fn rows(&self, name: &str) -> Result<(usize, usize, Vec<f32>), String> {
        let (shape, values) = self.source.f32(name)?;
        let columns = *shape.last().ok_or_else(|| format!("{name} has no shape"))? as usize;
        Ok((values.len() / columns, columns, values))
    }

    fn linear(&mut self, target: &str, sources: &[String]) -> Result<(), String> {
        let mut rows = 0;
        let mut columns = 0;
        let mut values = Vec::new();
        for name in sources {
            let (part_rows, part_columns, part) = self.rows(name)?;
            if columns != 0 && columns != part_columns {
                return Err(format!("{name} has an unexpected width"));
            }
            columns = part_columns;
            rows += part_rows;
            values.extend(part);
        }
        self.output.add_f16(
            target,
            &[columns as i64, rows as i64],
            &transpose(&values, rows, columns),
        )
    }

    fn vector(&mut self, target: &str, name: &str, offset: f32) -> Result<(), String> {
        let (shape, values) = self.source.f32(name)?;
        let values: Vec<f32> = values.into_iter().map(|value| value + offset).collect();
        self.output.add_f32(target, &shape, &values)
    }

    fn half(&mut self, target: &str, name: &str) -> Result<(), String> {
        let (shape, values) = self.source.f32(name)?;
        self.output.add_f16(target, &shape, &values)
    }
}

fn split_query_gate(values: &[f32], heads: usize, head_dim: usize, columns: usize) -> (Vec<f32>, Vec<f32>) {
    let mut query = Vec::with_capacity(values.len() / 2);
    let mut gate = Vec::with_capacity(values.len() / 2);
    for head in 0..heads {
        let start = head * 2 * head_dim * columns;
        let middle = start + head_dim * columns;
        query.extend_from_slice(&values[start..middle]);
        gate.extend_from_slice(&values[middle..middle + head_dim * columns]);
    }
    (query, gate)
}

fn convert_text(converter: &mut Converter, config: &Config, stop: &CancellationToken) -> Result<(), String> {
    let text = &config.text_config;
    converter.half("embed", "language_model.embed_tokens.weight")?;
    converter.vector("norm", "language_model.norm.weight", 1.0)?;
    for (layer, kind) in text.layer_types.iter().enumerate() {
        if stop.is_cancelled() {
            return Err("Preparation was stopped".to_string());
        }
        let source = format!("language_model.layers.{layer}");
        let target = format!("l{layer}");
        converter.vector(&format!("{target}.in_norm"), &format!("{source}.input_layernorm.weight"), 1.0)?;
        converter.vector(
            &format!("{target}.post_norm"),
            &format!("{source}.post_attention_layernorm.weight"),
            1.0,
        )?;
        converter.linear(
            &format!("{target}.gate_up"),
            &[format!("{source}.mlp.gate_proj.weight"), format!("{source}.mlp.up_proj.weight")],
        )?;
        converter.linear(&format!("{target}.down"), &[format!("{source}.mlp.down_proj.weight")])?;
        if kind == "full_attention" {
            convert_attention(converter, config, &source, &target)?;
        } else {
            convert_delta(converter, &source, &target)?;
        }
    }
    let (_, columns, projection) = converter.rows("custom_text_proj.weight")?;
    let projection = &projection[..VECTOR_WIDTH * columns];
    converter.output.add_f32(
        "proj",
        &[columns as i64, VECTOR_WIDTH as i64],
        &transpose(projection, VECTOR_WIDTH, columns),
    )?;
    let (_, bias) = converter.source.f32("custom_text_proj.bias")?;
    converter.output.add_f32("proj_bias", &[VECTOR_WIDTH as i64], &bias[..VECTOR_WIDTH])
}

fn convert_attention(converter: &mut Converter, config: &Config, source: &str, target: &str) -> Result<(), String> {
    let text = &config.text_config;
    let attention = format!("{source}.self_attn");
    let (_, columns, query_gate) = converter.rows(&format!("{attention}.q_proj.weight"))?;
    let (query, gate) = split_query_gate(&query_gate, text.num_attention_heads, text.head_dim, columns);
    let (_, _, key) = converter.rows(&format!("{attention}.k_proj.weight"))?;
    let (_, _, value) = converter.rows(&format!("{attention}.v_proj.weight"))?;
    let fused: Vec<f32> = [query, gate, key, value].concat();
    let rows = fused.len() / columns;
    converter.output.add_f16(
        &format!("{target}.qgkv"),
        &[columns as i64, rows as i64],
        &transpose(&fused, rows, columns),
    )?;
    converter.vector(&format!("{target}.q_norm"), &format!("{attention}.q_norm.weight"), 1.0)?;
    converter.vector(&format!("{target}.k_norm"), &format!("{attention}.k_norm.weight"), 1.0)?;
    converter.linear(&format!("{target}.o"), &[format!("{attention}.o_proj.weight")])
}

fn convert_delta(converter: &mut Converter, source: &str, target: &str) -> Result<(), String> {
    let delta = format!("{source}.linear_attn");
    converter.linear(&format!("{target}.qkv"), &[format!("{delta}.in_proj_qkv.weight")])?;
    converter.linear(&format!("{target}.z"), &[format!("{delta}.in_proj_z.weight")])?;
    converter.linear(
        &format!("{target}.ba"),
        &[format!("{delta}.in_proj_b.weight"), format!("{delta}.in_proj_a.weight")],
    )?;
    converter.linear(&format!("{target}.out"), &[format!("{delta}.out_proj.weight")])?;
    converter.vector(&format!("{target}.conv"), &format!("{delta}.conv1d.weight"), 0.0)?;
    converter.vector(&format!("{target}.dt_bias"), &format!("{delta}.dt_bias"), 0.0)?;
    converter.vector(&format!("{target}.gnorm"), &format!("{delta}.norm.weight"), 0.0)?;
    let (shape, a_log) = converter.source.f32(&format!("{delta}.A_log"))?;
    let decay: Vec<f32> = a_log.iter().map(|value| -value.exp()).collect();
    converter.output.add_f32(&format!("{target}.decay"), &shape, &decay)
}

fn convert_vision(converter: &mut Converter, config: &Config, stop: &CancellationToken) -> Result<(), String> {
    let vision = &config.vision_config;
    let (_, patch) = converter.source.f32("visual.patch_embed.proj.weight")?;
    let width = config.patch_width();
    converter.output.add_f16(
        "patch",
        &[width as i64, vision.hidden_size as i64],
        &transpose(&patch, vision.hidden_size, width),
    )?;
    converter.half("patch_bias", "visual.patch_embed.proj.bias")?;
    converter.half("pos", "visual.pos_embed.weight")?;
    for block in 0..vision.depth {
        if stop.is_cancelled() {
            return Err("Preparation was stopped".to_string());
        }
        let source = format!("visual.blocks.{block}");
        let target = format!("v{block}");
        for part in ["norm1", "norm2"] {
            converter.half(&format!("{target}.{part}.weight"), &format!("{source}.{part}.weight"))?;
            converter.half(&format!("{target}.{part}.bias"), &format!("{source}.{part}.bias"))?;
        }
        for (part, name) in [
            ("qkv", "attn.qkv"),
            ("proj", "attn.proj"),
            ("fc1", "mlp.linear_fc1"),
            ("fc2", "mlp.linear_fc2"),
        ] {
            converter.linear(&format!("{target}.{part}.weight"), &[format!("{source}.{name}.weight")])?;
            converter.half(&format!("{target}.{part}.bias"), &format!("{source}.{name}.bias"))?;
        }
    }
    converter.half("merger.norm.weight", "visual.merger.norm.weight")?;
    converter.half("merger.norm.bias", "visual.merger.norm.bias")?;
    for part in ["fc1", "fc2"] {
        converter.linear(
            &format!("merger.{part}.weight"),
            &[format!("visual.merger.linear_{part}.weight")],
        )?;
        converter.half(&format!("merger.{part}.bias"), &format!("visual.merger.linear_{part}.bias"))?;
    }
    Ok(())
}

pub(crate) fn convert(source_directory: &Path, output_path: &Path, stop: &CancellationToken) -> Result<(), String> {
    let config = Config::read(source_directory)?;
    let source = SafeTensors::open(&[source_directory.join("model.safetensors")])?;
    let mut converter = Converter {
        source: &source,
        output: CacheWriter::create(output_path)?,
    };
    convert_text(&mut converter, &config, stop)?;
    convert_vision(&mut converter, &config, stop)?;
    converter.output.finish(serde_json::json!({ "precision": "f16", "config": config }))
}
