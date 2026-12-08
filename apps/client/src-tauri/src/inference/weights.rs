use std::{
    collections::{BTreeMap, HashMap},
    fs::File,
    io::{BufWriter, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};

use half::{bf16, f16};
use ort::{
    memory::Allocator,
    value::{DynValue, Tensor},
};
use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Dtype {
    F32,
    F16,
    Bf16,
    U8,
    I8,
    I64,
}

impl Dtype {
    fn size(self) -> usize {
        match self {
            Self::F32 => 4,
            Self::F16 | Self::Bf16 => 2,
            Self::U8 | Self::I8 => 1,
            Self::I64 => 8,
        }
    }

    fn from_safetensors(value: &str) -> Result<Self, String> {
        Ok(match value {
            "F32" => Self::F32,
            "F16" => Self::F16,
            "BF16" => Self::Bf16,
            "U8" => Self::U8,
            "I8" => Self::I8,
            "I64" => Self::I64,
            other => return Err(format!("Unsupported weight type {other}")),
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Entry {
    pub(crate) dtype: Dtype,
    pub(crate) shape: Vec<i64>,
    offset: u64,
    bytes: u64,
}

pub(crate) struct SafeTensors {
    tensors: HashMap<String, (PathBuf, Entry)>,
    pub(crate) metadata: HashMap<String, String>,
}

impl SafeTensors {
    pub(crate) fn open(paths: &[PathBuf]) -> Result<Self, String> {
        let mut tensors = HashMap::new();
        let mut metadata = HashMap::new();
        for path in paths {
            let mut file = File::open(path)
                .map_err(|error| format!("Could not open {}: {error}", path.display()))?;
            let mut length = [0u8; 8];
            file.read_exact(&mut length)
                .map_err(|error| error.to_string())?;
            let length = u64::from_le_bytes(length);
            if length > 256 * 1024 * 1024 {
                return Err(format!("{} has an invalid header", path.display()));
            }
            let mut header = vec![0; length as usize];
            file.read_exact(&mut header)
                .map_err(|error| error.to_string())?;
            let header: BTreeMap<String, serde_json::Value> = serde_json::from_slice(&header)
                .map_err(|error| format!("{}: {error}", path.display()))?;
            for (name, info) in header {
                if name == "__metadata__" {
                    if let Some(entries) = info.as_object() {
                        metadata.extend(entries.iter().filter_map(|(key, value)| {
                            Some((key.clone(), value.as_str()?.to_string()))
                        }));
                    }
                    continue;
                }
                let dtype = Dtype::from_safetensors(info["dtype"].as_str().unwrap_or_default())?;
                let shape: Vec<i64> = info["shape"]
                    .as_array()
                    .ok_or("missing shape")?
                    .iter()
                    .filter_map(serde_json::Value::as_i64)
                    .collect();
                let offsets = info["data_offsets"].as_array().ok_or("missing offsets")?;
                let start = offsets[0].as_u64().ok_or("invalid offset")?;
                let end = offsets[1].as_u64().ok_or("invalid offset")?;
                tensors.insert(
                    name,
                    (
                        path.clone(),
                        Entry {
                            dtype,
                            shape,
                            offset: 8 + length + start,
                            bytes: end - start,
                        },
                    ),
                );
            }
        }
        Ok(Self { tensors, metadata })
    }

    pub(crate) fn open_dir(directory: &Path) -> Result<Self, String> {
        let mut paths: Vec<PathBuf> = std::fs::read_dir(directory)
            .map_err(|error| format!("Could not read {}: {error}", directory.display()))?
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension == "safetensors")
            })
            .collect();
        paths.sort();
        Self::open(&paths)
    }

    pub(crate) fn names(&self) -> impl Iterator<Item = &String> {
        self.tensors.keys()
    }

    pub(crate) fn entry(&self, name: &str) -> Result<&Entry, String> {
        self.tensors
            .get(name)
            .map(|(_, entry)| entry)
            .ok_or_else(|| format!("Missing weight {name}"))
    }

    fn raw(&self, name: &str) -> Result<(Entry, Vec<u8>), String> {
        let (path, entry) = self
            .tensors
            .get(name)
            .ok_or_else(|| format!("Missing weight {name}"))?;
        let mut file = File::open(path).map_err(|error| error.to_string())?;
        file.seek(SeekFrom::Start(entry.offset))
            .map_err(|error| error.to_string())?;
        let mut bytes = vec![0; entry.bytes as usize];
        file.read_exact(&mut bytes)
            .map_err(|error| format!("Could not read {name}: {error}"))?;
        Ok((entry.clone(), bytes))
    }

    pub(crate) fn f32(&self, name: &str) -> Result<(Vec<i64>, Vec<f32>), String> {
        let (entry, bytes) = self.raw(name)?;
        let values = match entry.dtype {
            Dtype::F32 => bytes
                .chunks_exact(4)
                .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
                .collect(),
            Dtype::F16 => bytes
                .chunks_exact(2)
                .map(|chunk| f16::from_le_bytes([chunk[0], chunk[1]]).to_f32())
                .collect(),
            Dtype::Bf16 => bytes
                .chunks_exact(2)
                .map(|chunk| bf16::from_le_bytes([chunk[0], chunk[1]]).to_f32())
                .collect(),
            other => return Err(format!("{name} has unsupported type {other:?}")),
        };
        Ok((entry.shape, values))
    }
}

#[derive(Serialize, Deserialize)]
struct CacheHeader {
    tensors: BTreeMap<String, Entry>,
    meta: serde_json::Value,
}

const MAGIC: &[u8; 4] = b"MDW1";
const ALIGN: u64 = 256;

pub(crate) struct CacheWriter {
    output: BufWriter<File>,
    tensors: BTreeMap<String, Entry>,
    data: PathBuf,
    path: PathBuf,
    position: u64,
}

impl CacheWriter {
    pub(crate) fn create(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let data = path.with_extension("data.partial");
        let output = BufWriter::with_capacity(
            8 << 20,
            File::create(&data).map_err(|error| error.to_string())?,
        );
        Ok(Self {
            output,
            tensors: BTreeMap::new(),
            data,
            path: path.to_path_buf(),
            position: 0,
        })
    }

    pub(crate) fn add(
        &mut self,
        name: &str,
        dtype: Dtype,
        shape: &[i64],
        bytes: &[u8],
    ) -> Result<(), String> {
        let padding = (ALIGN - self.position % ALIGN) % ALIGN;
        self.output
            .write_all(&vec![0; padding as usize])
            .map_err(|error| error.to_string())?;
        self.position += padding;
        let expected = shape.iter().product::<i64>().max(1) as usize * dtype.size();
        if expected != bytes.len() {
            return Err(format!("{name}: {} bytes for shape {shape:?}", bytes.len()));
        }
        self.output
            .write_all(bytes)
            .map_err(|error| error.to_string())?;
        self.tensors.insert(
            name.to_string(),
            Entry {
                dtype,
                shape: shape.to_vec(),
                offset: self.position,
                bytes: bytes.len() as u64,
            },
        );
        self.position += bytes.len() as u64;
        Ok(())
    }

    pub(crate) fn add_f16(
        &mut self,
        name: &str,
        shape: &[i64],
        values: &[f32],
    ) -> Result<(), String> {
        let bytes: Vec<u8> = values
            .iter()
            .flat_map(|value| f16::from_f32(*value).to_le_bytes())
            .collect();
        self.add(name, Dtype::F16, shape, &bytes)
    }

    pub(crate) fn add_f32(
        &mut self,
        name: &str,
        shape: &[i64],
        values: &[f32],
    ) -> Result<(), String> {
        let bytes: Vec<u8> = values
            .iter()
            .flat_map(|value| value.to_le_bytes())
            .collect();
        self.add(name, Dtype::F32, shape, &bytes)
    }

    pub(crate) fn finish(mut self, meta: serde_json::Value) -> Result<(), String> {
        self.output.flush().map_err(|error| error.to_string())?;
        drop(self.output);
        let header = serde_json::to_vec(&CacheHeader {
            tensors: self.tensors,
            meta,
        })
        .map_err(|error| error.to_string())?;
        let staging = self.path.with_extension("partial");
        {
            let mut file =
                BufWriter::new(File::create(&staging).map_err(|error| error.to_string())?);
            let header_length = header.len() as u64;
            let data_start = (4 + 8 + header_length).div_ceil(ALIGN) * ALIGN;
            file.write_all(MAGIC).map_err(|error| error.to_string())?;
            file.write_all(&(data_start - 12).to_le_bytes())
                .map_err(|error| error.to_string())?;
            file.write_all(&header).map_err(|error| error.to_string())?;
            file.write_all(&vec![b' '; (data_start - 12 - header_length) as usize])
                .map_err(|error| error.to_string())?;
            let mut data = File::open(&self.data).map_err(|error| error.to_string())?;
            std::io::copy(&mut data, &mut file).map_err(|error| error.to_string())?;
            file.into_inner()
                .map_err(|error| error.to_string())?
                .sync_all()
                .map_err(|error| error.to_string())?;
        }
        std::fs::remove_file(&self.data).map_err(|error| error.to_string())?;
        std::fs::rename(&staging, &self.path).map_err(|error| error.to_string())
    }
}

pub(crate) struct Cache {
    file: File,
    data_start: u64,
    tensors: BTreeMap<String, Entry>,
    pub(crate) meta: serde_json::Value,
    stop: Option<CancellationToken>,
}

impl Cache {
    pub(crate) fn open(path: &Path) -> Result<Self, String> {
        let mut file = File::open(path)
            .map_err(|error| format!("Could not open {}: {error}", path.display()))?;
        let mut magic = [0u8; 12];
        file.read_exact(&mut magic)
            .map_err(|error| error.to_string())?;
        if &magic[..4] != MAGIC {
            return Err(format!("{} is not a weight cache", path.display()));
        }
        let length = u64::from_le_bytes(magic[4..].try_into().unwrap());
        let mut header = vec![0; length as usize];
        file.read_exact(&mut header)
            .map_err(|error| error.to_string())?;
        let header: CacheHeader =
            serde_json::from_slice(header.trim_ascii_end()).map_err(|error| error.to_string())?;
        Ok(Self {
            file,
            data_start: 12 + length,
            tensors: header.tensors,
            meta: header.meta,
            stop: None,
        })
    }

    pub(crate) fn stopped_by(mut self, stop: &CancellationToken) -> Self {
        self.stop = Some(stop.clone());
        self
    }

    pub(crate) fn entry(&self, name: &str) -> Result<&Entry, String> {
        self.tensors
            .get(name)
            .ok_or_else(|| format!("The weight cache has no {name}"))
    }

    fn read_into(&mut self, name: &str, target: &mut [u8]) -> Result<(), String> {
        if self
            .stop
            .as_ref()
            .is_some_and(CancellationToken::is_cancelled)
        {
            return Err("Loading was cancelled.".to_string());
        }
        let entry = self.entry(name)?.clone();
        if entry.bytes as usize != target.len() {
            return Err(format!("{name} has an unexpected size"));
        }
        self.file
            .seek(SeekFrom::Start(self.data_start + entry.offset))
            .map_err(|error| error.to_string())?;
        self.file
            .read_exact(target)
            .map_err(|error| format!("Could not read {name}: {error}"))
    }

    pub(crate) fn bytes(&mut self, name: &str) -> Result<Vec<u8>, String> {
        let mut bytes = vec![0; self.entry(name)?.bytes as usize];
        self.read_into(name, &mut bytes)?;
        Ok(bytes)
    }

    pub(crate) fn host(&mut self, name: &str) -> Result<DynValue, String> {
        let entry = self.entry(name)?.clone();
        let allocator = Allocator::default();
        macro_rules! load {
            ($type:ty) => {{
                let mut tensor = Tensor::<$type>::new(&allocator, entry.shape.clone())
                    .map_err(|error| error.to_string())?;
                let data = tensor.extract_tensor_mut().1;
                let bytes = unsafe {
                    std::slice::from_raw_parts_mut(
                        data.as_mut_ptr().cast::<u8>(),
                        std::mem::size_of_val(data),
                    )
                };
                self.read_into(name, bytes)?;
                tensor.into_dyn()
            }};
        }
        Ok(match entry.dtype {
            Dtype::F32 => load!(f32),
            Dtype::F16 => load!(f16),
            Dtype::U8 => load!(u8),
            Dtype::I8 => load!(i8),
            Dtype::I64 => load!(i64),
            Dtype::Bf16 => return Err(format!("{name} must be converted before use")),
        })
    }
}

pub(crate) struct Quantized {
    pub(crate) packed: Vec<u8>,
    pub(crate) scales: Vec<f32>,
    pub(crate) zero_points: Vec<u8>,
    pub(crate) blocks: usize,
}

pub(crate) const BLOCK: usize = 32;

pub(crate) fn quantize(weight: &[f32], rows: usize, columns: usize, bits: u32) -> Quantized {
    let blocks = columns.div_ceil(BLOCK);
    let levels = ((1u32 << bits) - 1) as f32;
    let row_bytes = blocks * BLOCK * bits as usize / 8;
    let mut packed = vec![0u8; rows * row_bytes];
    let mut scales = vec![0f32; rows * blocks];
    let mut zero_values = vec![0u8; rows * blocks];
    for row in 0..rows {
        for block in 0..blocks {
            let start = block * BLOCK;
            let end = (start + BLOCK).min(columns);
            let values = &weight[row * columns + start..row * columns + end];
            let minimum = values.iter().copied().fold(0f32, f32::min);
            let maximum = values.iter().copied().fold(0f32, f32::max);
            let scale = if maximum > minimum {
                (maximum - minimum) / levels
            } else {
                1.0
            };
            let zero = (-minimum / scale).round().clamp(0.0, levels);
            scales[row * blocks + block] = scale;
            zero_values[row * blocks + block] = zero as u8;
            for (index, value) in values.iter().enumerate() {
                let quantized = (value / scale + zero).round().clamp(0.0, levels) as u8;
                let position = start + index;
                if bits == 8 {
                    packed[row * row_bytes + position] = quantized;
                } else {
                    packed[row * row_bytes + position / 2] |= quantized << ((position % 2) * 4);
                }
            }
            if bits == 4 {
                for position in end..start + BLOCK {
                    packed[row * row_bytes + position / 2] |= (zero as u8) << ((position % 2) * 4);
                }
            }
        }
    }
    let zero_points = if bits == 8 {
        zero_values
    } else {
        let per_row = blocks.div_ceil(2);
        let mut packed_zero = vec![0u8; rows * per_row];
        for row in 0..rows {
            for block in 0..blocks {
                packed_zero[row * per_row + block / 2] |=
                    zero_values[row * blocks + block] << ((block % 2) * 4);
            }
        }
        packed_zero
    };
    Quantized {
        packed,
        scales,
        zero_points,
        blocks,
    }
}

#[cfg(test)]
pub(crate) fn dequantize(
    quantized: &Quantized,
    rows: usize,
    columns: usize,
    bits: u32,
) -> Vec<f32> {
    let row_bytes = quantized.blocks * BLOCK * bits as usize / 8;
    let per_row = if bits == 8 {
        quantized.blocks
    } else {
        quantized.blocks.div_ceil(2)
    };
    let mut output = vec![0f32; rows * columns];
    for row in 0..rows {
        for column in 0..columns {
            let block = column / BLOCK;
            let value = if bits == 8 {
                quantized.packed[row * row_bytes + column]
            } else {
                (quantized.packed[row * row_bytes + column / 2] >> ((column % 2) * 4)) & 15
            };
            let zero = if bits == 8 {
                quantized.zero_points[row * per_row + block]
            } else {
                (quantized.zero_points[row * per_row + block / 2] >> ((block % 2) * 4)) & 15
            };
            output[row * columns + column] =
                (value as f32 - zero as f32) * quantized.scales[row * quantized.blocks + block];
        }
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn four_and_eight_bit_round_trips_stay_within_one_step() {
        let rows = 3;
        let columns = 70;
        let weight: Vec<f32> = (0..rows * columns)
            .map(|index| ((index * 37 % 101) as f32 - 50.0) / 40.0)
            .collect();
        for bits in [4, 8] {
            let quantized = quantize(&weight, rows, columns, bits);
            let restored = dequantize(&quantized, rows, columns, bits);
            for (index, (original, value)) in weight.iter().zip(&restored).enumerate() {
                let scale = quantized.scales
                    [(index / columns) * quantized.blocks + (index % columns) / BLOCK];
                assert!(
                    (original - value).abs() <= scale * 0.51,
                    "{bits} bit {index}: {original} vs {value}"
                );
            }
        }
    }

    #[test]
    fn cache_round_trips_tensors() {
        let path = std::env::temp_dir().join(format!("machdoch-cache-{}.mdw", std::process::id()));
        let mut writer = CacheWriter::create(&path).unwrap();
        writer.add_f16("a", &[2, 2], &[1.0, 2.0, 3.0, 4.0]).unwrap();
        writer.add("b", Dtype::U8, &[3], &[7, 8, 9]).unwrap();
        writer.finish(serde_json::json!({"format": 1})).unwrap();
        let mut cache = Cache::open(&path).unwrap();
        assert_eq!(cache.meta["format"], 1);
        let a = cache.bytes("a").unwrap();
        let values: Vec<f32> = a
            .chunks_exact(2)
            .map(|chunk| f16::from_le_bytes([chunk[0], chunk[1]]).to_f32())
            .collect();
        assert_eq!(values, vec![1.0, 2.0, 3.0, 4.0]);
        assert_eq!(cache.entry("a").unwrap().shape, vec![2, 2]);
        assert_eq!(cache.bytes("b").unwrap(), vec![7, 8, 9]);
        let _ = std::fs::remove_file(path);
    }
}

pub(crate) fn convert_weights(
    source: &SafeTensors,
    output: &Path,
    precision: Dtype,
    meta: serde_json::Value,
    stop: &CancellationToken,
) -> Result<(), String> {
    convert_selected(source, output, |_| Some(precision), meta, stop)
}

pub(crate) type Converted = Vec<(String, Vec<i64>, Vec<f32>)>;

pub(crate) fn transpose_linear(name: &str, shape: Vec<i64>, values: Vec<f32>) -> Converted {
    let ([rows, columns], true) = (&shape[..], name.ends_with(".weight")) else {
        return vec![(name.to_string(), shape, values)];
    };
    let (rows, columns) = (*rows as usize, *columns as usize);
    let mut transposed = vec![0f32; values.len()];
    for row in 0..rows {
        for column in 0..columns {
            transposed[column * rows + row] = values[row * columns + column];
        }
    }
    vec![(name.to_string(), vec![columns as i64, rows as i64], transposed)]
}

pub(crate) fn convert_selected(
    source: &SafeTensors,
    output: &Path,
    select: impl Fn(&str) -> Option<Dtype>,
    meta: serde_json::Value,
    stop: &CancellationToken,
) -> Result<(), String> {
    convert_mapped(source, output, select, transpose_linear, meta, stop)
}

pub(crate) fn convert_mapped(
    source: &SafeTensors,
    output: &Path,
    select: impl Fn(&str) -> Option<Dtype>,
    map: impl Fn(&str, Vec<i64>, Vec<f32>) -> Converted,
    meta: serde_json::Value,
    stop: &CancellationToken,
) -> Result<(), String> {
    let mut names: Vec<(&String, Dtype)> = source
        .names()
        .filter(|name| {
            source
                .entry(name)
                .is_ok_and(|entry| entry.dtype != Dtype::I64)
        })
        .filter_map(|name| Some((name, select(name)?)))
        .collect();
    names.sort_by(|left, right| left.0.cmp(right.0));
    let mut writer = CacheWriter::create(output)?;
    for (name, precision) in names {
        if stop.is_cancelled() {
            return Err("Weight preparation was cancelled".to_string());
        }
        let (shape, values) = source.f32(name)?;
        for (name, shape, values) in map(name, shape, values) {
            match precision {
                Dtype::F32 => writer.add_f32(&name, &shape, &values)?,
                _ => writer.add_f16(&name, &shape, &values)?,
            }
        }
    }
    writer.finish(meta)
}
