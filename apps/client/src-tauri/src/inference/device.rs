use std::sync::OnceLock;

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Vendor {
    Nvidia,
    Amd,
    Intel,
    Other,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Gpu {
    pub(crate) name: String,
    pub(crate) vendor: Vendor,
    pub(crate) vram_bytes: u64,
    pub(crate) index: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Device {
    pub(crate) gpu: Option<Gpu>,
    pub(crate) ram_bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Backend {
    Directml,
    Cuda,
    Cpu,
}

impl Backend {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Directml => "directml",
            Self::Cuda => "cuda",
            Self::Cpu => "cpu",
        }
    }
}

impl Device {
    pub(crate) fn detect() -> &'static Device {
        static DEVICE: OnceLock<Device> = OnceLock::new();
        DEVICE.get_or_init(|| {
            let mut system = sysinfo::System::new();
            system.refresh_memory();
            Device {
                gpu: detect_gpu(),
                ram_bytes: system.total_memory(),
            }
        })
    }

    pub(crate) fn supports(&self, backend: Backend) -> bool {
        match backend {
            Backend::Cpu => true,
            Backend::Directml => cfg!(windows) && self.gpu.is_some(),
            Backend::Cuda => {
                cfg!(all(
                    target_arch = "x86_64",
                    any(windows, target_os = "linux")
                )) && self
                    .gpu
                    .as_ref()
                    .is_some_and(|gpu| gpu.vendor == Vendor::Nvidia)
            }
        }
    }

    pub(crate) fn automatic_backend(&self) -> Backend {
        if self.supports(Backend::Cuda) {
            Backend::Cuda
        } else if self.supports(Backend::Directml) {
            Backend::Directml
        } else {
            Backend::Cpu
        }
    }

    pub(crate) fn vram_bytes(&self, backend: Backend) -> u64 {
        match backend {
            Backend::Cpu => 0,
            _ => self.gpu.as_ref().map_or(0, |gpu| gpu.vram_bytes),
        }
    }
}

#[cfg(windows)]
fn detect_gpu() -> Option<Gpu> {
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
    };
    let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1() }.ok()?;
    let mut best: Option<Gpu> = None;
    for index in 0.. {
        let Ok(adapter) = (unsafe { factory.EnumAdapters1(index) }) else {
            break;
        };
        let Ok(description) = (unsafe { adapter.GetDesc1() }) else {
            continue;
        };
        if description.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
            continue;
        }
        let length = description
            .Description
            .iter()
            .position(|unit| *unit == 0)
            .unwrap_or(description.Description.len());
        let gpu = Gpu {
            name: String::from_utf16_lossy(&description.Description[..length]),
            vendor: match description.VendorId {
                0x10de => Vendor::Nvidia,
                0x1002 | 0x1022 => Vendor::Amd,
                0x8086 => Vendor::Intel,
                _ => Vendor::Other,
            },
            vram_bytes: description.DedicatedVideoMemory as u64,
            index,
        };
        if best
            .as_ref()
            .is_none_or(|current| gpu.vram_bytes > current.vram_bytes)
        {
            best = Some(gpu);
        }
    }
    best
}

#[cfg(target_os = "linux")]
fn detect_gpu() -> Option<Gpu> {
    let output = std::process::Command::new("nvidia-smi")
        .args([
            "--query-gpu=name,memory.total",
            "--format=csv,noheader,nounits",
        ])
        .output()
        .ok()
        .filter(|output| output.status.success());
    if let Some(output) = output {
        let text = String::from_utf8_lossy(&output.stdout);
        if let Some((name, memory)) = text.lines().next().and_then(|line| line.rsplit_once(',')) {
            if let Ok(megabytes) = memory.trim().parse::<u64>() {
                return Some(Gpu {
                    name: name.trim().to_string(),
                    vendor: Vendor::Nvidia,
                    vram_bytes: megabytes * 1024 * 1024,
                    index: 0,
                });
            }
        }
    }
    let cards = std::fs::read_dir("/sys/class/drm").ok()?;
    cards
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let device = entry.path().join("device");
            let vram = std::fs::read_to_string(device.join("mem_info_vram_total"))
                .ok()?
                .trim()
                .parse()
                .ok()?;
            let vendor = match std::fs::read_to_string(device.join("vendor")).ok()?.trim() {
                "0x1002" => Vendor::Amd,
                "0x8086" => Vendor::Intel,
                _ => Vendor::Other,
            };
            Some(Gpu {
                name: entry.file_name().to_string_lossy().to_string(),
                vendor,
                vram_bytes: vram,
                index: 0,
            })
        })
        .max_by_key(|gpu| gpu.vram_bytes)
}

#[cfg(not(any(windows, target_os = "linux")))]
fn detect_gpu() -> Option<Gpu> {
    None
}

#[cfg(test)]
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Usage {
    pub(crate) vram_bytes: u64,
    pub(crate) peak_ram_bytes: u64,
}

#[cfg(test)]
impl std::fmt::Display for Usage {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let gibibytes = |bytes: u64| bytes as f64 / (1u64 << 30) as f64;
        write!(
            formatter,
            "VRAM {:.1} GiB, peak RAM {:.1} GiB",
            gibibytes(self.vram_bytes),
            gibibytes(self.peak_ram_bytes)
        )
    }
}

#[cfg(all(test, windows))]
pub(crate) fn usage() -> Usage {
    use windows::{
        core::Interface,
        Win32::{
            Graphics::Dxgi::{
                CreateDXGIFactory1, IDXGIAdapter3, IDXGIFactory1, DXGI_MEMORY_SEGMENT_GROUP_LOCAL,
                DXGI_QUERY_VIDEO_MEMORY_INFO,
            },
            System::{
                ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
                Threading::GetCurrentProcess,
            },
        },
    };
    let mut counters = PROCESS_MEMORY_COUNTERS {
        cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        ..Default::default()
    };
    let peak_ram_bytes =
        unsafe { GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, counters.cb) }
            .map(|()| counters.PeakWorkingSetSize as u64)
            .unwrap_or(0);
    let vram_bytes = Device::detect()
        .gpu
        .as_ref()
        .and_then(|gpu| {
            let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1() }.ok()?;
            let adapter: IDXGIAdapter3 = unsafe { factory.EnumAdapters1(gpu.index) }
                .ok()?
                .cast()
                .ok()?;
            let mut info = DXGI_QUERY_VIDEO_MEMORY_INFO::default();
            unsafe { adapter.QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &mut info) }
                .ok()?;
            Some(info.CurrentUsage)
        })
        .unwrap_or(0);
    Usage {
        vram_bytes,
        peak_ram_bytes,
    }
}

#[cfg(all(test, not(windows)))]
pub(crate) fn usage() -> Usage {
    let peak_ram_bytes = std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|status| {
            status
                .lines()
                .find(|line| line.starts_with("VmHWM:"))
                .and_then(|line| line.split_whitespace().nth(1)?.parse::<u64>().ok())
        })
        .map_or(0, |kilobytes| kilobytes * 1024);
    Usage {
        vram_bytes: 0,
        peak_ram_bytes,
    }
}
