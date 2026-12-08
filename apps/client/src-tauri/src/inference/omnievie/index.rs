use std::{collections::HashMap, path::Path};

use super::{pooling::BUDGET, VECTOR_WIDTH};

const SCALE: f32 = 127.0;
const FIRST_STAGE: usize = 5000;
const SECOND_STAGE: usize = 1000;
const NOISE_THETA: f32 = 0.38;
const NOISE_BETA: f32 = 2.5;
const MAGIC: &[u8; 4] = b"OEI1";

struct Document {
    id: String,
    fingerprint: String,
    mean: Vec<f32>,
    codes: Vec<[i8; VECTOR_WIDTH]>,
    bits: Vec<u64>,
}

#[derive(Default)]
pub(crate) struct Index {
    documents: Vec<Document>,
    positions: HashMap<String, usize>,
}

fn quantize(vector: &[f32]) -> [i8; VECTOR_WIDTH] {
    let mut code = [0i8; VECTOR_WIDTH];
    for (target, value) in code.iter_mut().zip(vector) {
        *target = (value * SCALE).round_ties_even().clamp(-SCALE, SCALE) as i8;
    }
    code
}

fn pack(code: &[i8; VECTOR_WIDTH]) -> u64 {
    code.iter()
        .enumerate()
        .fold(0u64, |bits, (index, value)| bits | (u64::from(*value > 0) << index))
}

fn top(scores: Vec<(usize, f32)>, count: usize) -> Vec<(usize, f32)> {
    let mut scores = scores;
    if scores.len() > count {
        scores.select_nth_unstable_by(count - 1, |a, b| b.1.total_cmp(&a.1));
        scores.truncate(count);
    }
    scores.sort_by(|a, b| b.1.total_cmp(&a.1));
    scores
}

fn normalized(vector: &[f32]) -> Vec<f32> {
    let norm = vector.iter().map(|value| value * value).sum::<f32>().sqrt().max(1e-12);
    vector.iter().map(|value| value / norm).collect()
}

impl Document {
    fn new(id: String, fingerprint: String, vectors: &[Vec<f32>]) -> Result<Self, String> {
        let vectors: Vec<&Vec<f32>> = vectors
            .iter()
            .filter(|vector| vector.iter().any(|value| *value != 0.0))
            .collect();
        if vectors.is_empty() || vectors.len() > BUDGET {
            return Err(format!("{id} has {} vectors", vectors.len()));
        }
        let mut mean = vec![0f32; VECTOR_WIDTH];
        for vector in &vectors {
            for (target, value) in mean.iter_mut().zip(vector.iter()) {
                *target += value / vectors.len() as f32;
            }
        }
        let codes: Vec<[i8; VECTOR_WIDTH]> = vectors.iter().map(|vector| quantize(vector)).collect();
        let bits = codes.iter().map(pack).collect();
        Ok(Self {
            id,
            fingerprint,
            mean: normalized(&mean),
            codes,
            bits,
        })
    }
}

impl Index {
    pub(crate) fn fingerprint(&self, id: &str) -> Option<&str> {
        self.positions
            .get(id)
            .map(|position| self.documents[*position].fingerprint.as_str())
    }

    pub(crate) fn insert(&mut self, id: &str, fingerprint: &str, vectors: &[Vec<f32>]) -> Result<(), String> {
        let document = Document::new(id.to_string(), fingerprint.to_string(), vectors)?;
        match self.positions.get(id) {
            Some(position) => self.documents[*position] = document,
            None => {
                self.positions.insert(id.to_string(), self.documents.len());
                self.documents.push(document);
            }
        }
        Ok(())
    }

    pub(crate) fn retain(&mut self, keep: impl Fn(&str) -> bool) {
        self.documents.retain(|document| keep(&document.id));
        self.positions = self
            .documents
            .iter()
            .enumerate()
            .map(|(position, document)| (document.id.clone(), position))
            .collect();
    }

    fn hamming(&self, query: &[u64], document: &Document) -> f32 {
        query
            .iter()
            .map(|bits| {
                let best = document
                    .bits
                    .iter()
                    .map(|other| (bits ^ other).count_ones())
                    .min()
                    .unwrap_or(VECTOR_WIDTH as u32);
                1.0 - best as f32 / VECTOR_WIDTH as f32
            })
            .sum()
    }

    fn maxsim(query: &[Vec<f32>], weights: &[f32], document: &Document) -> f32 {
        query
            .iter()
            .zip(weights)
            .map(|(unit, weight)| {
                let best = document
                    .codes
                    .iter()
                    .map(|code| {
                        code.iter()
                            .zip(unit)
                            .map(|(value, component)| f32::from(*value) * component)
                            .sum::<f32>()
                            / SCALE
                    })
                    .fold(f32::NEG_INFINITY, f32::max);
                (best + NOISE_BETA * (best - NOISE_THETA).max(0.0)) * weight
            })
            .sum()
    }

    pub(crate) fn search(&self, query: &[Vec<f32>], weights: &[f32], limit: usize) -> Vec<(String, f32)> {
        if self.documents.is_empty() || query.is_empty() {
            return Vec::new();
        }
        let units: Vec<Vec<f32>> = query.iter().map(|vector| normalized(vector)).collect();
        let mut pool: Vec<usize> = (0..self.documents.len()).collect();
        if FIRST_STAGE < pool.len() {
            let mut mean = vec![0f32; VECTOR_WIDTH];
            for unit in &units {
                for (target, value) in mean.iter_mut().zip(unit) {
                    *target += value / units.len() as f32;
                }
            }
            let mean = normalized(&mean);
            let scores = pool
                .iter()
                .map(|index| {
                    let document = &self.documents[*index];
                    (*index, document.mean.iter().zip(&mean).map(|(a, b)| a * b).sum())
                })
                .collect();
            pool = top(scores, FIRST_STAGE).into_iter().map(|(index, _)| index).collect();
        }
        if SECOND_STAGE < pool.len() {
            let bits: Vec<u64> = units.iter().map(|unit| pack(&quantize(unit))).collect();
            let scores = pool
                .iter()
                .map(|index| (*index, self.hamming(&bits, &self.documents[*index])))
                .collect();
            pool = top(scores, SECOND_STAGE).into_iter().map(|(index, _)| index).collect();
        }
        let scores = pool
            .iter()
            .map(|index| (*index, Self::maxsim(&units, weights, &self.documents[*index])))
            .collect();
        top(scores, limit)
            .into_iter()
            .map(|(index, score)| (self.documents[index].id.clone(), score))
            .collect()
    }

    pub(crate) fn save(&self, path: &Path) -> Result<(), String> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(MAGIC);
        bytes.extend_from_slice(&(self.documents.len() as u32).to_le_bytes());
        for document in &self.documents {
            for text in [&document.id, &document.fingerprint] {
                bytes.extend_from_slice(&(text.len() as u32).to_le_bytes());
                bytes.extend_from_slice(text.as_bytes());
            }
            bytes.extend_from_slice(&(document.codes.len() as u32).to_le_bytes());
            for value in &document.mean {
                bytes.extend_from_slice(&value.to_le_bytes());
            }
            for code in &document.codes {
                bytes.extend(code.iter().map(|value| *value as u8));
            }
        }
        crate::atomic_file::write_file_atomic(path, &bytes, crate::atomic_file::AtomicWriteOptions::default())
            .map_err(|error| format!("Could not save the search index: {error}"))
    }

    pub(crate) fn load(path: &Path) -> Result<Self, String> {
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(error) => return Err(format!("Could not read the search index: {error}")),
        };
        let invalid = || "The search index is damaged. Delete it to rebuild.".to_string();
        let mut offset = 0;
        let mut take = |length: usize| -> Result<&[u8], String> {
            let slice = bytes.get(offset..offset + length).ok_or_else(invalid)?;
            offset += length;
            Ok(slice)
        };
        if take(4)? != MAGIC {
            return Err(invalid());
        }
        let read_u32 = |slice: &[u8]| u32::from_le_bytes(slice.try_into().unwrap_or_default()) as usize;
        let count = read_u32(take(4)?);
        let mut index = Self::default();
        for _ in 0..count {
            let id_length = read_u32(take(4)?);
            let id = String::from_utf8(take(id_length)?.to_vec()).map_err(|_| invalid())?;
            let fingerprint_length = read_u32(take(4)?);
            let fingerprint = String::from_utf8(take(fingerprint_length)?.to_vec()).map_err(|_| invalid())?;
            let vectors = read_u32(take(4)?);
            if vectors == 0 || vectors > BUDGET {
                return Err(invalid());
            }
            let mean: Vec<f32> = take(4 * VECTOR_WIDTH)?
                .chunks_exact(4)
                .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap_or_default()))
                .collect();
            let raw = take(vectors * VECTOR_WIDTH)?;
            let codes: Vec<[i8; VECTOR_WIDTH]> = raw
                .chunks_exact(VECTOR_WIDTH)
                .map(|chunk| {
                    let mut code = [0i8; VECTOR_WIDTH];
                    for (target, value) in code.iter_mut().zip(chunk) {
                        *target = *value as i8;
                    }
                    code
                })
                .collect();
            let bits = codes.iter().map(pack).collect();
            index.positions.insert(id.clone(), index.documents.len());
            index.documents.push(Document {
                id,
                fingerprint,
                mean,
                codes,
                bits,
            });
        }
        Ok(index)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vector(seed: usize) -> Vec<f32> {
        normalized(&(0..VECTOR_WIDTH).map(|index| ((seed * 31 + index * 7) % 13) as f32 - 6.0).collect::<Vec<_>>())
    }

    #[test]
    fn finds_the_matching_document_and_survives_a_round_trip() {
        let mut index = Index::default();
        index.insert("a", "1", &[vector(1), vector(2)]).unwrap();
        index.insert("b", "1", &[vector(5), vector(6)]).unwrap();
        let results = index.search(&[vector(2)], &[1.0], 2);
        assert_eq!(results[0].0, "a");
        let path = std::env::temp_dir().join(format!("omnievie-index-{}.bin", std::process::id()));
        index.save(&path).unwrap();
        let loaded = Index::load(&path).unwrap();
        assert_eq!(loaded.fingerprint("b"), Some("1"));
        assert_eq!(loaded.search(&[vector(2)], &[1.0], 2), results);
        index.retain(|id| id != "a");
        assert_eq!(index.fingerprint("a"), None);
        assert_eq!(index.fingerprint("b"), Some("1"));
        let _ = std::fs::remove_file(path);
    }
}
