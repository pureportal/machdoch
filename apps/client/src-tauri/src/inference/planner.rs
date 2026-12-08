use serde::{Deserialize, Serialize};

use super::device::{Backend, Device};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Precision {
    F16,
    Int8,
    Int4,
}

impl Precision {
    pub(crate) fn bits(self) -> u32 {
        match self {
            Self::F16 => 16,
            Self::Int8 => 8,
            Self::Int4 => 4,
        }
    }

    fn bytes(self, parameters: u64) -> u64 {
        match self {
            Self::F16 => parameters * 2,
            Self::Int8 => parameters + parameters / 16,
            Self::Int4 => parameters / 2 + parameters / 16,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Residency {
    Resident,
    Streamed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Plan {
    pub(crate) precision: Precision,
    pub(crate) residency: Residency,
}

pub(crate) struct Requirements {
    pub(crate) parameters: u64,
    pub(crate) largest_block_parameters: u64,
    pub(crate) working_bytes: u64,
    pub(crate) precisions: &'static [Precision],
}

const HEADROOM_PERCENT: u64 = 85;

pub(crate) fn plan(
    requirements: &Requirements,
    device: &Device,
    backend: Backend,
) -> Result<Plan, String> {
    let memory = match backend {
        Backend::Cpu => device.ram_bytes,
        _ => device.vram_bytes(backend),
    } * HEADROOM_PERCENT
        / 100;
    let host = device.ram_bytes * HEADROOM_PERCENT / 100;
    for precision in requirements.precisions {
        if precision.bytes(requirements.parameters) + requirements.working_bytes <= memory {
            return Ok(Plan {
                precision: *precision,
                residency: Residency::Resident,
            });
        }
    }
    for precision in requirements.precisions {
        let block =
            precision.bytes(requirements.largest_block_parameters) * 2 + requirements.working_bytes;
        if block <= memory && precision.bytes(requirements.parameters) <= host {
            return Ok(Plan {
                precision: *precision,
                residency: Residency::Streamed,
            });
        }
    }
    Err("This model does not fit the memory of this device.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::inference::device::{Gpu, Vendor};

    fn device(vram: u64, ram: u64) -> Device {
        Device {
            gpu: Some(Gpu {
                name: "test".into(),
                vendor: Vendor::Amd,
                vram_bytes: vram,
                index: 0,
            }),
            ram_bytes: ram,
        }
    }

    const GIB: u64 = 1 << 30;

    #[test]
    fn chooses_the_most_precise_resident_plan_then_streams() {
        let all = &[Precision::F16, Precision::Int8, Precision::Int4];
        let small = Requirements {
            parameters: 1_800_000_000,
            largest_block_parameters: 60_000_000,
            working_bytes: GIB,
            precisions: all,
        };
        let reference = device(16 * GIB, 32 * GIB);
        assert_eq!(
            plan(&small, &reference, Backend::Directml).unwrap(),
            Plan {
                precision: Precision::F16,
                residency: Residency::Resident
            }
        );
        let large = Requirements {
            parameters: 7_500_000_000,
            largest_block_parameters: 230_000_000,
            working_bytes: GIB,
            precisions: all,
        };
        assert_eq!(
            plan(&large, &reference, Backend::Directml).unwrap(),
            Plan {
                precision: Precision::Int8,
                residency: Residency::Resident
            }
        );
        let twenty = Requirements {
            parameters: 20_000_000_000,
            largest_block_parameters: 400_000_000,
            working_bytes: 2 * GIB,
            precisions: all,
        };
        assert_eq!(
            plan(&twenty, &reference, Backend::Directml).unwrap(),
            Plan {
                precision: Precision::Int4,
                residency: Residency::Resident
            }
        );
        let huge = Requirements {
            parameters: 24_000_000_000,
            ..twenty
        };
        assert_eq!(
            plan(&huge, &reference, Backend::Directml).unwrap(),
            Plan {
                precision: Precision::Int8,
                residency: Residency::Streamed
            }
        );
        let half_only = Requirements {
            precisions: &[Precision::F16],
            ..huge
        };
        assert!(plan(&half_only, &reference, Backend::Directml).is_err());
        assert!(plan(&huge, &device(2 * GIB, 8 * GIB), Backend::Directml).is_err());
    }
}
