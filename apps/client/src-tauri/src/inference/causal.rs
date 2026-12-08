use std::collections::HashMap;

use ort::{editor::Model, value::DynValue};

use super::{
    network::{float_tensor, Network},
    runtime::Runtime,
    weights::Cache,
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Segment {
    First,
    Rest,
}

pub(crate) fn cache_name(slot: usize) -> String {
    format!("cache.{slot}")
}

pub(crate) fn next_cache_name(slot: usize) -> String {
    format!("cache.{slot}.next")
}

pub(crate) struct Graph {
    pub(crate) model: Model,
    pub(crate) weights: Vec<String>,
    pub(crate) caches: Vec<(usize, Vec<usize>)>,
    pub(crate) updates: Vec<(usize, Vec<usize>)>,
}

pub(crate) type CacheState = HashMap<usize, DynValue>;

pub(crate) struct Stage {
    network: Network,
    caches: Vec<(usize, String, Vec<usize>)>,
    slots: Vec<usize>,
    updates: Vec<(String, Vec<usize>)>,
}

impl Stage {
    pub(crate) fn load(runtime: &Runtime, graph: Graph, cache: &mut Cache) -> Result<Self, String> {
        let network = Network::load(runtime, graph.model, &graph.weights, cache)?;
        Ok(Self::bind(network, graph.caches, graph.updates))
    }

    pub(crate) fn load_unfused(
        runtime: &Runtime,
        graph: Graph,
        cache: &mut Cache,
    ) -> Result<Self, String> {
        let network = Network::load_unfused(runtime, graph.model, &graph.weights, cache)?;
        Ok(Self::bind(network, graph.caches, graph.updates))
    }

    fn bind(
        network: Network,
        caches: Vec<(usize, Vec<usize>)>,
        updates: Vec<(usize, Vec<usize>)>,
    ) -> Self {
        Self {
            network,
            caches: caches
                .into_iter()
                .map(|(slot, dims)| (slot, cache_name(slot), dims))
                .collect(),
            slots: updates.iter().map(|(slot, _)| *slot).collect(),
            updates: updates
                .into_iter()
                .map(|(slot, dims)| (next_cache_name(slot), dims))
                .collect(),
        }
    }

    pub(crate) fn run(
        &mut self,
        inputs: &[(&str, &[usize], &[f32])],
        output: &str,
        state: &mut CacheState,
    ) -> Result<Vec<f32>, String> {
        for (slot, _, dims) in &self.caches {
            if !state.contains_key(slot) {
                state.insert(
                    *slot,
                    float_tensor(dims, &vec![0.0; dims.iter().product()])?,
                );
            }
        }
        let sources = inputs
            .iter()
            .map(|(name, dims, values)| Ok((*name, float_tensor(dims, values)?)))
            .collect::<Result<Vec<_>, String>>()?;
        let mut bound: Vec<(&str, &DynValue)> =
            sources.iter().map(|(name, value)| (*name, value)).collect();
        for (slot, name, _) in &self.caches {
            bound.push((name.as_str(), &state[slot]));
        }
        let (primary, kept) = self.network.run_resident(&bound, output, &self.updates)?;
        for (slot, value) in self.slots.iter().zip(kept) {
            state.insert(*slot, value);
        }
        Ok(primary)
    }
}
