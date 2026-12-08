use std::{collections::HashMap, rc::Rc};

use half::f16;
use ort::{
    editor::{Graph, Model, Node, Opset, ONNX_DOMAIN},
    memory::Allocator,
    operator::Attribute,
    value::{DynValue, Outlet, Shape, SymbolicDimensions, Tensor, TensorElementType, ValueType},
};
use sha2::{Digest, Sha256};

pub(crate) const MS_DOMAIN: &str = "com.microsoft";
pub(crate) type Dtype = TensorElementType;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) struct Value(Rc<str>);

impl Value {
    pub(crate) fn name(&self) -> &str {
        &self.0
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) enum Dim {
    Fixed(i64),
    Named(&'static str),
}

fn outlet(name: &str, dtype: Dtype, dims: &[Dim]) -> Outlet {
    let shape = Shape::new(dims.iter().map(|dim| match dim {
        Dim::Fixed(value) => *value,
        Dim::Named(_) => -1,
    }));
    let symbols = SymbolicDimensions::new(dims.iter().map(|dim| match dim {
        Dim::Fixed(_) => String::new(),
        Dim::Named(name) => (*name).to_string(),
    }));
    Outlet::new(
        name,
        ValueType::Tensor {
            ty: dtype,
            shape,
            dimension_symbols: symbols,
        },
    )
}

pub(crate) fn int(name: &str, value: i64) -> Attribute {
    Attribute::new(name, value).expect("valid integer attribute")
}

pub(crate) fn float(name: &str, value: f32) -> Attribute {
    Attribute::new(name, value).expect("valid float attribute")
}

pub(crate) fn ints(name: &str, values: &[i64]) -> Attribute {
    Attribute::new(name, values.to_vec()).expect("valid integer list attribute")
}

pub(crate) fn string(name: &str, value: &str) -> Attribute {
    Attribute::new(name, value.to_string()).expect("valid string attribute")
}

pub(crate) struct GraphBuilder {
    nodes: Vec<Node>,
    inputs: Vec<Outlet>,
    outputs: Vec<Outlet>,
    initializers: Vec<(String, DynValue)>,
    constants: HashMap<String, Value>,
    next: usize,
    error: Option<String>,
}

impl GraphBuilder {
    pub(crate) fn new() -> Self {
        Self {
            nodes: Vec::new(),
            inputs: Vec::new(),
            outputs: Vec::new(),
            initializers: Vec::new(),
            constants: HashMap::new(),
            next: 0,
            error: None,
        }
    }

    fn fresh(&mut self, hint: &str) -> String {
        self.next += 1;
        format!("{hint}_{}", self.next)
    }

    fn fail(&mut self, error: impl ToString) {
        if self.error.is_none() {
            self.error = Some(error.to_string());
        }
    }

    pub(crate) fn input(&mut self, name: &str, dtype: Dtype, dims: &[Dim]) -> Value {
        self.inputs.push(outlet(name, dtype, dims));
        Value(name.into())
    }

    pub(crate) fn reference(&self, name: &str) -> Value {
        Value(name.into())
    }

    pub(crate) fn output(&mut self, value: &Value, name: &str, dtype: Dtype, dims: &[Dim]) {
        self.outputs.push(outlet(name, dtype, dims));
        let node = format!("output_{name}");
        match Node::new(
            "Identity",
            ONNX_DOMAIN,
            node,
            [value.name()],
            [name],
            [] as [Attribute; 0],
        ) {
            Ok(node) => self.nodes.push(node),
            Err(error) => self.fail(error),
        }
    }

    pub(crate) fn declare_output(&mut self, name: &str, dtype: Dtype, dims: &[Dim]) {
        self.outputs.push(outlet(name, dtype, dims));
    }

    pub(crate) fn node(
        &mut self,
        domain: &str,
        op: &str,
        inputs: &[Option<&Value>],
        outputs: usize,
        attributes: Vec<Attribute>,
    ) -> Vec<Value> {
        let names: Vec<String> = (0..outputs).map(|_| self.fresh(op)).collect();
        self.named(domain, op, inputs, names, attributes)
    }

    pub(crate) fn named(
        &mut self,
        domain: &str,
        op: &str,
        inputs: &[Option<&Value>],
        names: Vec<String>,
        attributes: Vec<Attribute>,
    ) -> Vec<Value> {
        let input_names: Vec<&str> = inputs
            .iter()
            .map(|input| input.map_or("", Value::name))
            .collect();
        let node_name = self.fresh("node");
        match Node::new(op, domain, node_name, input_names, &names, attributes) {
            Ok(node) => self.nodes.push(node),
            Err(error) => self.fail(format!("{op}: {error}")),
        }
        names.into_iter().map(|name| Value(name.into())).collect()
    }

    pub(crate) fn op(&mut self, op: &str, inputs: &[&Value], attributes: Vec<Attribute>) -> Value {
        let inputs: Vec<Option<&Value>> = inputs.iter().map(|value| Some(*value)).collect();
        self.node(ONNX_DOMAIN, op, &inputs, 1, attributes).remove(0)
    }

    pub(crate) fn op_with(
        &mut self,
        op: &str,
        inputs: &[Option<&Value>],
        attributes: Vec<Attribute>,
    ) -> Value {
        self.node(ONNX_DOMAIN, op, inputs, 1, attributes).remove(0)
    }

    pub(crate) fn ms(
        &mut self,
        op: &str,
        inputs: &[Option<&Value>],
        outputs: usize,
        attributes: Vec<Attribute>,
    ) -> Vec<Value> {
        self.node(MS_DOMAIN, op, inputs, outputs, attributes)
    }

    fn initializer<T: ort::value::PrimitiveTensorElementType + Copy + std::fmt::Debug>(
        &mut self,
        key: String,
        shape: &[i64],
        values: &[T],
    ) -> Value {
        if let Some(existing) = self.constants.get(&key) {
            return existing.clone();
        }
        let name = self.fresh("const");
        let tensor = Tensor::<T>::new(&Allocator::default(), shape.to_vec()).map(|mut tensor| {
            tensor.extract_tensor_mut().1.copy_from_slice(values);
            tensor
        });
        match tensor {
            Ok(tensor) => self.initializers.push((name.clone(), tensor.into_dyn())),
            Err(error) => self.fail(error),
        }
        let value = Value(name.into());
        self.constants.insert(key, value.clone());
        value
    }

    pub(crate) fn int64s(&mut self, values: &[i64]) -> Value {
        self.initializer(format!("i64:{values:?}"), &[values.len() as i64], values)
    }

    pub(crate) fn scalar(&mut self, value: f32, dtype: Dtype) -> Value {
        match dtype {
            Dtype::Float16 => self.initializer(
                format!("f16:{}", value.to_bits()),
                &[],
                &[f16::from_f32(value)],
            ),
            _ => self.initializer(format!("f32:{}", value.to_bits()), &[], &[value]),
        }
    }

    pub(crate) fn floats(&mut self, values: &[f32], shape: &[i64], dtype: Dtype) -> Value {
        let mut hasher = Sha256::new();
        for value in values {
            hasher.update(value.to_le_bytes());
        }
        let key = format!("{dtype:?}:{shape:?}:{:x}", hasher.finalize());
        match dtype {
            Dtype::Float16 => {
                let converted: Vec<f16> = values.iter().copied().map(f16::from_f32).collect();
                self.initializer(key, shape, &converted)
            }
            _ => self.initializer(key, shape, values),
        }
    }

    pub(crate) fn build(self) -> Result<Model, String> {
        if let Some(error) = self.error {
            return Err(error);
        }
        let result = (|| {
            let mut graph = Graph::new()?;
            graph.set_inputs(self.inputs)?;
            graph.set_outputs(self.outputs)?;
            for node in self.nodes {
                graph.add_node(node)?;
            }
            for (name, value) in self.initializers {
                graph.add_initializer(name, value, false)?;
            }
            let mut model = Model::new([Opset::new(ONNX_DOMAIN, 21)?, Opset::new(MS_DOMAIN, 1)?])?;
            model.add_graph(graph)?;
            Ok::<Model, ort::Error>(model)
        })();
        result.map_err(|error| format!("Could not build the model graph: {error}"))
    }
}
