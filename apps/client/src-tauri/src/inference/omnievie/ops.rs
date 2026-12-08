use ort::editor::ONNX_DOMAIN;

use crate::inference::graph::{float, int, ints, Dim, Dtype, GraphBuilder, Value};

pub(super) struct Ops {
    pub(super) graph: GraphBuilder,
    pub(super) weights: Vec<String>,
}

impl Ops {
    pub(super) fn new() -> Self {
        Self {
            graph: GraphBuilder::new(),
            weights: Vec::new(),
        }
    }

    pub(super) fn weight(&mut self, name: &str, dtype: Dtype, dims: &[i64]) -> Value {
        self.weights.push(name.to_string());
        let dims: Vec<Dim> = dims.iter().map(|value| Dim::Fixed(*value)).collect();
        self.graph.input(name, dtype, &dims)
    }

    pub(super) fn op(&mut self, op: &str, inputs: &[&Value]) -> Value {
        self.graph.op(op, inputs, vec![])
    }

    pub(super) fn add(&mut self, a: &Value, b: &Value) -> Value {
        self.op("Add", &[a, b])
    }

    pub(super) fn sub(&mut self, a: &Value, b: &Value) -> Value {
        self.op("Sub", &[a, b])
    }

    pub(super) fn mul(&mut self, a: &Value, b: &Value) -> Value {
        self.op("Mul", &[a, b])
    }

    pub(super) fn matmul(&mut self, a: &Value, b: &Value) -> Value {
        self.op("MatMul", &[a, b])
    }

    pub(super) fn exp(&mut self, input: &Value) -> Value {
        self.op("Exp", &[input])
    }

    pub(super) fn cast(&mut self, input: &Value, dtype: Dtype) -> Value {
        let to = match dtype {
            Dtype::Float16 => 10,
            _ => 1,
        };
        self.graph.op("Cast", &[input], vec![int("to", to)])
    }

    pub(super) fn reshape(&mut self, input: &Value, shape: &[i64]) -> Value {
        let shape = self.graph.int64s(shape);
        self.op("Reshape", &[input, &shape])
    }

    pub(super) fn transpose(&mut self, input: &Value, permutation: &[i64]) -> Value {
        self.graph.op("Transpose", &[input], vec![ints("perm", permutation)])
    }

    pub(super) fn slice(&mut self, input: &Value, axis: i64, start: i64, end: i64) -> Value {
        let starts = self.graph.int64s(&[start]);
        let ends = self.graph.int64s(&[end]);
        let axes = self.graph.int64s(&[axis]);
        self.op("Slice", &[input, &starts, &ends, &axes])
    }

    pub(super) fn concat(&mut self, inputs: &[&Value], axis: i64) -> Value {
        self.graph.op("Concat", inputs, vec![int("axis", axis)])
    }

    pub(super) fn expand(&mut self, input: &Value, shape: &[i64]) -> Value {
        let shape = self.graph.int64s(shape);
        self.op("Expand", &[input, &shape])
    }

    pub(super) fn split(&mut self, input: &Value, sizes: &[i64], axis: i64) -> Vec<Value> {
        let sizes_value = self.graph.int64s(sizes);
        self.graph.node(
            ONNX_DOMAIN,
            "Split",
            &[Some(input), Some(&sizes_value)],
            sizes.len(),
            vec![int("axis", axis)],
        )
    }

    pub(super) fn silu(&mut self, input: &Value) -> Value {
        let gate = self.op("Sigmoid", &[input]);
        self.mul(input, &gate)
    }

    pub(super) fn sum_last(&mut self, input: &Value) -> Value {
        let axes = self.graph.int64s(&[-1]);
        self.graph.op("ReduceSum", &[input, &axes], vec![int("keepdims", 1)])
    }

    pub(super) fn l2_normalize(&mut self, input: &Value, epsilon: f32) -> Value {
        let squared = self.mul(input, input);
        let total = self.sum_last(&squared);
        let epsilon = self.graph.scalar(epsilon, Dtype::Float32);
        let total = self.add(&total, &epsilon);
        let root = self.op("Sqrt", &[&total]);
        self.op("Div", &[input, &root])
    }

    pub(super) fn rms_norm(&mut self, input: &Value, weight: &str, width: usize, epsilon: f32) -> Value {
        let weight = self.weight(weight, Dtype::Float32, &[width as i64]);
        self.graph.op(
            "SimplifiedLayerNormalization",
            &[input, &weight],
            vec![int("axis", -1), float("epsilon", epsilon)],
        )
    }

    pub(super) fn layer_norm(&mut self, input: &Value, prefix: &str, width: usize) -> Value {
        let weight = self.weight(&format!("{prefix}.weight"), Dtype::Float16, &[width as i64]);
        let bias = self.weight(&format!("{prefix}.bias"), Dtype::Float16, &[width as i64]);
        self.graph.op(
            "LayerNormalization",
            &[input, &weight, &bias],
            vec![int("axis", -1), float("epsilon", 1e-6)],
        )
    }

    pub(super) fn linear(&mut self, input: &Value, name: &str, inner: usize, outer: usize) -> Value {
        let weight = self.weight(name, Dtype::Float16, &[inner as i64, outer as i64]);
        self.matmul(input, &weight)
    }

    pub(super) fn biased(&mut self, input: &Value, prefix: &str, inner: usize, outer: usize) -> Value {
        let product = self.linear(input, &format!("{prefix}.weight"), inner, outer);
        let bias = self.weight(&format!("{prefix}.bias"), Dtype::Float16, &[outer as i64]);
        self.add(&product, &bias)
    }

    pub(super) fn rotate(&mut self, input: &Value, cos: &Value, sin: &Value, width: i64) -> Value {
        let first = self.slice(input, -1, 0, width / 2);
        let second = self.slice(input, -1, width / 2, width);
        let negated = self.op("Neg", &[&second]);
        let rotated = self.concat(&[&negated, &first], -1);
        let cosine = self.mul(input, cos);
        let sine = self.mul(&rotated, sin);
        self.add(&cosine, &sine)
    }

    pub(super) fn softmax(&mut self, input: &Value) -> Value {
        self.graph.op("Softmax", &[input], vec![int("axis", -1)])
    }
}
