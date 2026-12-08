use std::{
    env,
    ffi::OsStr,
    fs,
    path::{Path, PathBuf},
    process::Command,
};

mod embedded_runtime_inputs;

use embedded_runtime_inputs::EmbeddedRuntimeInputs;

const SEARCH_INDEX_PROBE: &str = "new (require('node:sqlite').DatabaseSync)(':memory:').exec(`CREATE VIRTUAL TABLE chunks USING fts5(content, tokenize='unicode61'); INSERT INTO chunks(chunks, rank) VALUES('secure-delete', 1);`)";

fn find_node_binary() -> Option<PathBuf> {
    if let Some(path) = env::var_os("MACHDOCH_NODE_BINARY").map(PathBuf::from) {
        return Some(path);
    }

    let binary_name = if cfg!(windows) { "node.exe" } else { "node" };
    let path = env::var_os("PATH")?;

    env::split_paths(&path)
        .map(|entry| entry.join(binary_name))
        .find(|candidate| candidate.is_file())
}

fn main() {
    configure_windows_common_controls_manifest();
    configure_vulkan_delay_load();
    println!("cargo:rustc-check-cfg=cfg(machdoch_embedded_runtime)");

    if !is_distributable_build() {
        tauri_build::build();
        return;
    }

    let manifest_dir = required_env_path("CARGO_MANIFEST_DIR");
    let cli_bundle_path = manifest_dir
        .join("..")
        .join("dist")
        .join("machdoch-cli.cjs");
    let out_dir = required_env_path("OUT_DIR");
    let output_path = out_dir.join("machdoch-cli.cjs");
    let node_output_path = out_dir.join("machdoch-node.bin");
    let browser_runtime_path = manifest_dir
        .join("..")
        .join("dist")
        .join("machdoch-browser-runtime.tar.gz");
    let browser_output_path = out_dir.join("machdoch-browser-runtime.tar.gz");

    println!("cargo:rerun-if-changed={}", cli_bundle_path.display());
    println!("cargo:rerun-if-changed={}", browser_runtime_path.display());
    println!("cargo:rerun-if-env-changed=MACHDOCH_NODE_BINARY");
    println!("cargo:rerun-if-env-changed=PATH");

    let runtime_inputs =
        EmbeddedRuntimeInputs::classify(&cli_bundle_path, find_node_binary().as_deref());
    for dependency in runtime_inputs.rebuild_dependencies() {
        println!("cargo:rerun-if-changed={}", dependency.display());
    }

    match runtime_inputs {
        EmbeddedRuntimeInputs::Complete {
            cli_bundle,
            node_binary,
        } => {
            if let Err(error) = validate_runtime(&node_binary, &cli_bundle) {
                panic!("{error}");
            }
            validate_licence_bundle(&manifest_dir, &node_binary);

            copy_file_or_panic(&cli_bundle, &output_path, "bundled CLI");
            copy_file_or_panic(&node_binary, &node_output_path, "Node runtime");
            copy_file_or_panic(
                &browser_runtime_path,
                &browser_output_path,
                "browser runtime",
            );
            println!("cargo:rustc-cfg=machdoch_embedded_runtime");
        }
        EmbeddedRuntimeInputs::Incomplete(issue) => {
            panic!("{}", issue.build_error(&cli_bundle_path));
        }
    }

    tauri_build::build()
}

fn is_distributable_build() -> bool {
    env::var("PROFILE").is_ok_and(|profile| profile != "debug")
}

fn configure_windows_common_controls_manifest() {
    if !cfg!(windows) {
        return;
    }

    println!(
        "cargo:rustc-link-arg=/MANIFESTDEPENDENCY:type='win32' \
         name='Microsoft.Windows.Common-Controls' version='6.0.0.0' \
         processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'"
    );
}

fn configure_vulkan_delay_load() {
    if env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("msvc") {
        return;
    }
    println!("cargo:rustc-link-arg=/DELAYLOAD:vulkan-1.dll");
    println!("cargo:rustc-link-arg=delayimp.lib");
}

fn required_env_path(name: &str) -> PathBuf {
    PathBuf::from(
        env::var(name).unwrap_or_else(|error| panic!("expected Cargo to set {name}: {error}")),
    )
}

fn copy_file_or_panic(source: &Path, destination: &Path, label: &str) {
    fs::copy(source, destination).unwrap_or_else(|error| {
        panic!(
            "failed to copy {label} from {} to {}: {error}",
            source.display(),
            destination.display()
        )
    });
}

fn validate_runtime(node_binary: &Path, cli_bundle: &Path) -> Result<(), String> {
    run_node_check(node_binary, &[OsStr::new("--version")]).map_err(|error| {
        format!(
            "The embedded Node runtime is required for this distributable build but the selected executable at {} is invalid: {error}",
            node_binary.display()
        )
    })?;
    run_node_check(
        node_binary,
        &[OsStr::new("--eval"), OsStr::new(SEARCH_INDEX_PROBE)],
    )
    .map_err(|error| {
        format!(
            "The Node runtime at {} cannot create the workspace search index because its SQLite lacks FTS5: {error}",
            node_binary.display()
        )
    })?;
    run_node_check(node_binary, &[OsStr::new("--check"), cli_bundle.as_os_str()]).map_err(|error| {
        format!(
            "The embedded CLI bundle is required for this distributable build but is invalid at {}: {error}",
            cli_bundle.display()
        )
    })
}

fn validate_licence_bundle(manifest_dir: &Path, node_binary: &Path) {
    let legal_directory = manifest_dir.join("../dist/legal-desktop");
    let verifier = manifest_dir.join("../../../scripts/licensing/verify.mjs");
    println!("cargo:rerun-if-changed={}", legal_directory.display());
    println!("cargo:rerun-if-changed={}", verifier.display());
    let status = Command::new(node_binary)
        .arg(&verifier)
        .arg(&legal_directory)
        .arg(node_binary)
        .status()
        .unwrap_or_else(|error| panic!("Could not verify release licences: {error}"));
    if !status.success() {
        panic!("Release licence verification failed. Run the desktop licence generator for the selected Node.js runtime before building.");
    }
}

fn run_node_check(node_binary: &Path, arguments: &[&OsStr]) -> Result<(), String> {
    let status = Command::new(node_binary)
        .args(arguments)
        .status()
        .map_err(|error| format!("could not start it: {error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("it exited with {status}"))
    }
}
