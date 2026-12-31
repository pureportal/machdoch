use std::{collections::HashMap, path::Component as PathComponent, path::Path, sync::OnceLock};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Group {
    Audio,
    Chat,
    Image,
    Video,
    #[serde(rename = "3d")]
    ThreeD,
    Parts,
    Runtimes,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct License {
    pub(crate) name: String,
    pub(crate) file: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) requires_acceptance: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum EntryMethod {
    Store,
    Deflate,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ArchiveEntry {
    pub(crate) offset: u64,
    pub(crate) compressed_size: u64,
    pub(crate) method: EntryMethod,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileSpec {
    pub(crate) path: String,
    pub(crate) repo: String,
    pub(crate) revision: String,
    pub(crate) source: String,
    pub(crate) url: String,
    pub(crate) size: u64,
    pub(crate) sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) entry: Option<ArchiveEntry>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) executable: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) platforms: Vec<String>,
}

impl FileSpec {
    pub(crate) fn supports(&self, platform: &str) -> bool {
        self.platforms.is_empty() || self.platforms.iter().any(|value| value == platform)
    }

    pub(crate) fn transfer_size(&self) -> u64 {
        self.entry
            .as_ref()
            .map_or(self.size, |entry| entry.compressed_size)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DerivedSpec {
    pub(crate) path: String,
    pub(crate) kind: String,
    pub(crate) inputs: Vec<String>,
    #[serde(default)]
    pub(crate) options: serde_json::Map<String, serde_json::Value>,
    pub(crate) size: u64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) platforms: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Hardware {
    #[serde(default)]
    pub(crate) resident_vram_bytes: u64,
    #[serde(default)]
    pub(crate) streamed_vram_bytes: u64,
    #[serde(default)]
    pub(crate) ram_bytes: u64,
    #[serde(default)]
    pub(crate) backends: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ComponentSpec {
    pub(crate) id: String,
    pub(crate) group: Group,
    pub(crate) name: String,
    pub(crate) purpose: String,
    pub(crate) license: License,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) platforms: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) requires: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) hardware: Option<Hardware>,
    #[serde(default)]
    pub(crate) recommended: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) media_model: Option<String>,
    pub(crate) files: Vec<FileSpec>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) derived: Vec<DerivedSpec>,
}

impl ComponentSpec {
    pub(crate) fn supports(&self, platform: &str) -> bool {
        self.platforms.is_empty() || self.platforms.iter().any(|value| value == platform)
    }

    pub(crate) fn download_bytes(&self) -> u64 {
        self.files.iter().map(FileSpec::transfer_size).sum()
    }

    pub(crate) fn disk_bytes(&self) -> u64 {
        self.files.iter().map(|file| file.size).sum::<u64>()
            + self.derived.iter().map(|derived| derived.size).sum::<u64>()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Manifest {
    pub(crate) version: u32,
    pub(crate) components: Vec<ComponentSpec>,
}

pub(crate) fn current_platform() -> String {
    format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH)
}

pub(crate) fn canonical() -> &'static Manifest {
    static MANIFEST: OnceLock<Manifest> = OnceLock::new();
    MANIFEST.get_or_init(|| {
        let manifest: Manifest = serde_json::from_str(include_str!("manifest.json"))
            .expect("the canonical install manifest is valid JSON");
        validate(&manifest).expect("the canonical install manifest is consistent");
        manifest
    })
}

impl Manifest {
    pub(crate) fn component(&self, id: &str) -> Option<&ComponentSpec> {
        self.components.iter().find(|component| component.id == id)
    }

    pub(crate) fn for_platform(&self, platform: &str) -> Manifest {
        Manifest {
            version: self.version,
            components: self
                .components
                .iter()
                .filter(|component| component.supports(platform))
                .map(|component| ComponentSpec {
                    files: component
                        .files
                        .iter()
                        .filter(|file| file.supports(platform))
                        .cloned()
                        .collect(),
                    derived: component
                        .derived
                        .iter()
                        .filter(|derived| {
                            derived.platforms.is_empty()
                                || derived.platforms.iter().any(|value| value == platform)
                        })
                        .cloned()
                        .collect(),
                    ..component.clone()
                })
                .collect(),
        }
    }

    pub(crate) fn media_model(&self, model_id: &str) -> Option<&ComponentSpec> {
        self.components
            .iter()
            .find(|component| component.media_model.as_deref() == Some(model_id))
    }

    pub(crate) fn files(&self) -> HashMap<&str, &FileSpec> {
        self.components
            .iter()
            .flat_map(|component| component.files.iter())
            .map(|file| (file.path.as_str(), file))
            .collect()
    }

    pub(crate) fn with_requirements(&self, ids: &[String]) -> Vec<String> {
        let mut ordered = Vec::new();
        fn visit(manifest: &Manifest, id: &str, ordered: &mut Vec<String>) {
            if ordered.iter().any(|value| value == id) {
                return;
            }
            if let Some(component) = manifest.component(id) {
                for requirement in &component.requires {
                    visit(manifest, requirement, ordered);
                }
                ordered.push(id.to_string());
            }
        }
        for id in ids {
            visit(self, id, &mut ordered);
        }
        ordered
    }
}

pub(crate) fn safe_relative(value: &str) -> bool {
    let path = Path::new(value);
    !value.is_empty()
        && !value.contains('\\')
        && path
            .components()
            .all(|component| matches!(component, PathComponent::Normal(_)))
}

fn is_sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

pub(crate) fn validate(manifest: &Manifest) -> Result<(), String> {
    let mut ids = HashMap::new();
    let mut files: HashMap<(&str, &str), &FileSpec> = HashMap::new();
    for component in &manifest.components {
        if ids.insert(component.id.as_str(), component).is_some() {
            return Err(format!("duplicate component {}", component.id));
        }
    }
    for component in &manifest.components {
        for requirement in &component.requires {
            if !ids.contains_key(requirement.as_str()) {
                return Err(format!("{} requires unknown {requirement}", component.id));
            }
        }
        if !component
            .files
            .iter()
            .any(|file| file.path == component.license.file)
        {
            return Err(format!("{} has no license file entry", component.id));
        }
        for file in &component.files {
            if !safe_relative(&file.path) || !is_sha256(&file.sha256) {
                return Err(format!(
                    "{} has an invalid file pin {}",
                    component.id, file.path
                ));
            }
            if !file.url.starts_with("https://") || file.repo.is_empty() || file.revision.is_empty()
            {
                return Err(format!(
                    "{} has an unpinned source for {}",
                    component.id, file.path
                ));
            }
            if let Some(repository) = file.repo.strip_prefix("huggingface:") {
                let expected = format!(
                    "https://huggingface.co/{repository}/resolve/{}/{}",
                    file.revision, file.source
                );
                if file.url != expected {
                    return Err(format!("{} does not match its Hugging Face pin", file.path));
                }
            }
            let keys: Vec<&str> = if !file.platforms.is_empty() {
                file.platforms.iter().map(String::as_str).collect()
            } else if !component.platforms.is_empty() {
                component.platforms.iter().map(String::as_str).collect()
            } else {
                vec![""]
            };
            for platform in keys {
                if let Some(previous) = files.insert((platform, file.path.as_str()), file) {
                    if previous.sha256 != file.sha256 || previous.size != file.size {
                        return Err(format!("conflicting pins for {}", file.path));
                    }
                }
            }
        }
        for derived in &component.derived {
            if !safe_relative(&derived.path)
                || derived.inputs.iter().any(|input| {
                    !component.files.iter().any(|file| &file.path == input)
                        && !component.derived.iter().any(|other| &other.path == input)
                })
            {
                return Err(format!(
                    "{} has an invalid derived entry {}",
                    component.id, derived.path
                ));
            }
        }
    }
    Ok(())
}
