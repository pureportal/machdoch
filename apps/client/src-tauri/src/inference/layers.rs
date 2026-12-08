use super::graph::{float, int, ints, Dim, Dtype, GraphBuilder, Value};

pub(crate) struct Layers {
    pub(crate) graph: GraphBuilder,
    pub(crate) weights: Vec<String>,
    pub(crate) dtype: Dtype,
}

impl Layers {
    pub(crate) fn new(dtype: Dtype) -> Self {
        Self {
            graph: GraphBuilder::new(),
            weights: Vec::new(),
            dtype,
        }
    }

    pub(crate) fn parameter(&mut self, name: &str, dims: &[i64]) -> Value {
        self.typed_parameter(name, dims, self.dtype)
    }

    pub(crate) fn typed_parameter(&mut self, name: &str, dims: &[i64], dtype: Dtype) -> Value {
        if !self.weights.iter().any(|existing| existing == name) {
            self.weights.push(name.to_string());
            let dims: Vec<Dim> = dims.iter().map(|value| Dim::Fixed(*value)).collect();
            return self.graph.input(name, dtype, &dims);
        }
        self.graph.reference(name)
    }

    pub(crate) fn conv(
        &mut self,
        input: &Value,
        prefix: &str,
        channels: (usize, usize),
        kernel: usize,
        stride: usize,
        pads: [usize; 4],
        groups: usize,
    ) -> Value {
        let (inputs, outputs) = channels;
        let weight = self.parameter(
            &format!("{prefix}.weight"),
            &[
                outputs as i64,
                (inputs / groups) as i64,
                kernel as i64,
                kernel as i64,
            ],
        );
        let bias = self.parameter(&format!("{prefix}.bias"), &[outputs as i64]);
        let pads: Vec<i64> = pads.iter().map(|value| *value as i64).collect();
        self.graph.op(
            "Conv",
            &[input, &weight, &bias],
            vec![
                ints("kernel_shape", &[kernel as i64, kernel as i64]),
                ints("strides", &[stride as i64, stride as i64]),
                ints("pads", &pads),
                int("group", groups as i64),
            ],
        )
    }

    pub(crate) fn conv_same(
        &mut self,
        input: &Value,
        prefix: &str,
        inputs: usize,
        outputs: usize,
        kernel: usize,
    ) -> Value {
        let pad = kernel / 2;
        self.conv(input, prefix, (inputs, outputs), kernel, 1, [pad; 4], 1)
    }

    pub(crate) fn linear(
        &mut self,
        input: &Value,
        prefix: &str,
        inputs: usize,
        outputs: usize,
    ) -> Value {
        let weight = self.parameter(
            &format!("{prefix}.weight"),
            &[inputs as i64, outputs as i64],
        );
        let bias = self.parameter(&format!("{prefix}.bias"), &[outputs as i64]);
        let product = self.graph.op("MatMul", &[input, &weight], vec![]);
        self.graph.op("Add", &[&product, &bias], vec![])
    }

    pub(crate) fn group_norm(
        &mut self,
        input: &Value,
        prefix: &str,
        channels: usize,
        groups: usize,
        epsilon: f32,
    ) -> Value {
        let shape = self.graph.op("Shape", &[input], vec![]);
        let grouped_shape = self.graph.int64s(&[0, groups as i64, -1]);
        let grouped = self.graph.op("Reshape", &[input, &grouped_shape], vec![]);
        let ones = self
            .graph
            .floats(&vec![1.0; groups], &[groups as i64], self.dtype);
        let zeros = self
            .graph
            .floats(&vec![0.0; groups], &[groups as i64], self.dtype);
        let normalized = self.graph.op(
            "InstanceNormalization",
            &[&grouped, &ones, &zeros],
            vec![float("epsilon", epsilon)],
        );
        let restored = self.graph.op("Reshape", &[&normalized, &shape], vec![]);
        let scale = self.parameter(&format!("{prefix}.weight"), &[channels as i64]);
        let bias = self.parameter(&format!("{prefix}.bias"), &[channels as i64]);
        let per_channel = self.graph.int64s(&[channels as i64, 1, 1]);
        let scale = self.graph.op("Reshape", &[&scale, &per_channel], vec![]);
        let bias = self.graph.op("Reshape", &[&bias, &per_channel], vec![]);
        let scaled = self.graph.op("Mul", &[&restored, &scale], vec![]);
        self.graph.op("Add", &[&scaled, &bias], vec![])
    }

    pub(crate) fn layer_norm(&mut self, input: &Value, width: usize, epsilon: f32) -> Value {
        let ones = self
            .graph
            .floats(&vec![1.0; width], &[width as i64], self.dtype);
        self.graph.op(
            "LayerNormalization",
            &[input, &ones],
            vec![int("axis", -1), float("epsilon", epsilon)],
        )
    }

    pub(crate) fn rms_norm(
        &mut self,
        input: &Value,
        weight: Option<&str>,
        width: usize,
        epsilon: f32,
    ) -> Value {
        let scale = match weight {
            Some(name) => self.parameter(name, &[width as i64]),
            None => self
                .graph
                .floats(&vec![1.0; width], &[width as i64], self.dtype),
        };
        self.graph.op(
            "SimplifiedLayerNormalization",
            &[input, &scale],
            vec![int("axis", -1), float("epsilon", epsilon)],
        )
    }

    pub(crate) fn silu(&mut self, input: &Value) -> Value {
        let gate = self.graph.op("Sigmoid", &[input], vec![]);
        self.graph.op("Mul", &[input, &gate], vec![])
    }

    pub(crate) fn gelu_tanh(&mut self, input: &Value) -> Value {
        let cube = self.graph.op("Mul", &[input, input], vec![]);
        let cube = self.graph.op("Mul", &[&cube, input], vec![]);
        let coefficient = self.graph.scalar(0.044715, self.dtype);
        let cube = self.graph.op("Mul", &[&cube, &coefficient], vec![]);
        let inner = self.graph.op("Add", &[input, &cube], vec![]);
        let root = self
            .graph
            .scalar((2.0 / std::f32::consts::PI).sqrt(), self.dtype);
        let inner = self.graph.op("Mul", &[&inner, &root], vec![]);
        let tanh = self.graph.op("Tanh", &[&inner], vec![]);
        let one = self.graph.scalar(1.0, self.dtype);
        let shifted = self.graph.op("Add", &[&tanh, &one], vec![]);
        let half = self.graph.scalar(0.5, self.dtype);
        let scaled = self.graph.op("Mul", &[input, &half], vec![]);
        self.graph.op("Mul", &[&scaled, &shifted], vec![])
    }

    pub(crate) fn reshape(&mut self, input: &Value, shape: &[i64]) -> Value {
        let shape = self.graph.int64s(shape);
        self.graph.op("Reshape", &[input, &shape], vec![])
    }

    pub(crate) fn transpose(&mut self, input: &Value, permutation: &[i64]) -> Value {
        self.graph
            .op("Transpose", &[input], vec![ints("perm", permutation)])
    }

    pub(crate) fn slice(&mut self, input: &Value, axis: i64, start: i64, end: i64) -> Value {
        let starts = self.graph.int64s(&[start]);
        let ends = self.graph.int64s(&[end]);
        let axes = self.graph.int64s(&[axis]);
        self.graph
            .op("Slice", &[input, &starts, &ends, &axes], vec![])
    }

    pub(crate) fn roll(
        &mut self,
        input: &Value,
        shift: i64,
        axes: [i64; 2],
        sizes: [i64; 2],
    ) -> Value {
        let mut value = input.clone();
        for (axis, size) in axes.into_iter().zip(sizes) {
            let offset = shift.rem_euclid(size);
            if offset == 0 {
                continue;
            }
            let tail = self.slice(&value, axis, size - offset, size);
            let head = self.slice(&value, axis, 0, size - offset);
            value = self
                .graph
                .op("Concat", &[&tail, &head], vec![int("axis", axis)]);
        }
        value
    }

    pub(crate) fn attention(
        &mut self,
        query: &Value,
        key: &Value,
        value: &Value,
        bias: Option<&Value>,
        head_dim: usize,
    ) -> Value {
        let key_t = self.transpose(key, &[0, 1, 3, 2]);
        let scores = self.graph.op("MatMul", &[query, &key_t], vec![]);
        let scale = self
            .graph
            .scalar(1.0 / (head_dim as f32).sqrt(), self.dtype);
        let mut scores = self.graph.op("Mul", &[&scores, &scale], vec![]);
        if let Some(bias) = bias {
            scores = self.graph.op("Add", &[&scores, bias], vec![]);
        }
        let weights = self.graph.op("Softmax", &[&scores], vec![int("axis", -1)]);
        self.graph.op("MatMul", &[&weights, value], vec![])
    }
}
