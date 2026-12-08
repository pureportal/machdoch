use std::{fs, path::Path};

use rusqlite::{params, OptionalExtension as _};
use sha2::{Digest as _, Sha256};

use super::{
    database, managed_models, managed_models::safe_relative_path, model_import,
    MediaModelRemovalPlan, MediaModelRemovalResult, MediaResult, MediaRuntimePaths,
    RemoveMediaModelRequest,
};

const PACKAGE_REMOVAL_WARNING: &str = "Saved flows remain intact but will return to model-not-installed preflight until this model is installed again.";

struct UserPackage {
    display_name: String,
    revision: String,
    manifest_digest: String,
    byte_size: u64,
    relative_path: String,
    package_slug: String,
}

fn confirmation_token(model_id: &str, revision: &str, digest: &str, byte_size: u64) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"machdoch-media-model-removal-v1\0");
    for value in [model_id, revision, digest, &byte_size.to_string()] {
        hasher.update(value.as_bytes());
        hasher.update(b"\0");
    }
    format!("{:x}", hasher.finalize())
}

fn user_package_slug(model_id: &str, revision: &str, relative_path: &str) -> MediaResult<String> {
    let digest = model_id
        .strip_prefix(model_import::USER_MODEL_ID_PREFIX)
        .filter(|digest| {
            digest.len() == 64 && digest.bytes().all(|byte| byte.is_ascii_hexdigit())
        })
        .ok_or("the imported model has an invalid identity")?;
    let slug = format!("user-{}", &digest[..32]);
    if revision != digest || relative_path != format!("packages/{slug}/revisions/{revision}") {
        return Err("the installed model path does not match its managed model id".to_string());
    }
    Ok(slug)
}

fn user_package(paths: &MediaRuntimePaths, model_id: &str) -> MediaResult<UserPackage> {
    let row = database::open(paths)?
        .query_row(
            "SELECT m.display_name, m.target, m.bundled, i.revision, i.manifest_digest,
                    i.bytes_on_disk, i.relative_path
             FROM media_models m
             JOIN media_model_installations i ON i.model_id = m.id
             WHERE m.id = ?1",
            params![model_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, bool>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?.max(0) as u64,
                    row.get::<_, Option<String>>(6)?,
                ))
            },
        )
        .optional()
        .map_err(|error| format!("failed to inspect installed model: {error}"))?
        .ok_or_else(|| "the model is not currently installed".to_string())?;
    let (display_name, target, bundled, revision, manifest_digest, byte_size, relative_path) = row;
    if target != "local" || bundled {
        return Err("this model is not removable from the local model store".to_string());
    }
    let relative_path = relative_path.unwrap_or_else(|| {
        format!(
            "packages/user-{}/revisions/{revision}",
            &revision[..revision.len().min(32)]
        )
    });
    let package_slug = user_package_slug(model_id, &revision, &relative_path)?;
    Ok(UserPackage {
        display_name,
        revision,
        manifest_digest,
        byte_size,
        relative_path,
        package_slug,
    })
}

pub(crate) fn plan_removal(
    paths: &MediaRuntimePaths,
    model_id: &str,
) -> MediaResult<MediaModelRemovalPlan> {
    if let Some(spec) = managed_models::component(model_id) {
        if !crate::install::installed(&spec.id) {
            return Err("the model is not currently installed".to_string());
        }
        let revision = managed_models::revision(spec);
        return Ok(MediaModelRemovalPlan {
            schema_version: 1,
            model_id: model_id.to_string(),
            display_name: spec.name.clone(),
            installed_bytes: spec.disk_bytes(),
            target_label: managed_models::folder(spec),
            confirmation_token: confirmation_token(model_id, &revision, &spec.id, spec.disk_bytes()),
            revision,
            can_remove: true,
            blocking_job_id: None,
            warnings: vec![PACKAGE_REMOVAL_WARNING.to_string()],
        });
    }
    if !model_id.starts_with(model_import::USER_MODEL_ID_PREFIX) {
        return Err("this model is not managed by the local model store".to_string());
    }
    let package = user_package(paths, model_id)?;
    Ok(MediaModelRemovalPlan {
        schema_version: 1,
        model_id: model_id.to_string(),
        display_name: package.display_name,
        installed_bytes: package.byte_size,
        target_label: format!("models/{}", package.relative_path),
        confirmation_token: confirmation_token(
            model_id,
            &package.revision,
            &package.manifest_digest,
            package.byte_size,
        ),
        revision: package.revision,
        can_remove: true,
        blocking_job_id: None,
        warnings: vec![
            PACKAGE_REMOVAL_WARNING.to_string(),
            "Removal is journaled and the active directory is moved atomically before background cleanup.".to_string(),
        ],
    })
}

fn finalize_removal_database(
    paths: &MediaRuntimePaths,
    removal_id: &str,
    model_id: &str,
    completed_at: &str,
) -> MediaResult<()> {
    let mut connection = database::open(paths)?;
    let transaction = connection
        .transaction()
        .map_err(|error| format!("failed to begin model removal commit: {error}"))?;
    transaction
        .execute(
            "UPDATE media_model_installations SET status = 'removing', updated_at = ?2 WHERE model_id = ?1",
            params![model_id, completed_at],
        )
        .map_err(|error| format!("failed to remove model readiness: {error}"))?;
    transaction
        .execute(
            "UPDATE media_model_removals SET status = 'cleanup-pending', updated_at = ?2, completed_at = ?2 WHERE id = ?1",
            params![removal_id, completed_at],
        )
        .map_err(|error| format!("failed to commit model removal journal: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("failed to commit model removal: {error}"))
}

fn delete_model_data(paths: &MediaRuntimePaths, removal_id: &str) -> MediaResult<()> {
    let mut connection = database::open(paths)?;
    let model_id: String = connection
        .query_row(
            "SELECT model_id FROM media_model_removals WHERE id = ?1",
            [removal_id],
            |row| row.get(0),
        )
        .map_err(|error| format!("failed to read model cleanup: {error}"))?;
    let models_root = paths.models_root()?;
    let other_trash = {
        let mut statement = connection
            .prepare("SELECT trash_relative_path FROM media_model_removals WHERE model_id = ?1")
            .map_err(|error| format!("failed to inspect model cleanup files: {error}"))?;
        let rows = statement
            .query_map([&model_id], |row| row.get::<_, String>(0))
            .map_err(|error| format!("failed to read model cleanup files: {error}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("failed to decode model cleanup files: {error}"))?;
        rows
    };
    for relative_path in other_trash {
        if !relative_path.starts_with("trash/model-removal-") {
            return Err("the model cleanup path is invalid".to_string());
        }
        let trash = safe_relative_path(&models_root, &relative_path)?;
        if trash.exists() {
            fs::remove_dir_all(trash)
                .map_err(|error| format!("failed to delete model cleanup files: {error}"))?;
        }
    }
    let transaction = connection
        .transaction()
        .map_err(|error| format!("failed to begin model data deletion: {error}"))?;
    for table in [
        "media_model_license_acceptances",
        "media_model_lifecycle_snapshots",
        "media_model_installations",
        "media_model_removals",
    ] {
        transaction
            .execute(
                &format!("DELETE FROM {table} WHERE model_id = ?1"),
                [&model_id],
            )
            .map_err(|error| format!("failed to delete model data: {error}"))?;
    }
    transaction
        .execute("DELETE FROM media_models WHERE id = ?1", [&model_id])
        .map_err(|error| format!("failed to delete model catalog entry: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("failed to commit model data deletion: {error}"))
}

fn cleanup_removal_trash(
    paths: &MediaRuntimePaths,
    removal_id: &str,
    trash_root: &Path,
) -> MediaResult<bool> {
    if trash_root.exists() {
        if let Err(error) = fs::remove_dir_all(trash_root) {
            database::open(paths)?
                .execute(
                    "UPDATE media_model_removals SET status = 'cleanup-pending', error = ?2, updated_at = ?3 WHERE id = ?1",
                    params![removal_id, format!("deferred model cleanup: {error}"), database::now()],
                )
                .map_err(|db_error| format!("failed to defer model cleanup: {db_error}"))?;
            return Ok(true);
        }
    }
    delete_model_data(paths, removal_id)?;
    Ok(false)
}

fn removal_id() -> MediaResult<String> {
    let mut random = [0_u8; 12];
    getrandom::fill(&mut random)
        .map_err(|error| format!("failed to create model removal id: {error}"))?;
    Ok(format!(
        "model-removal-{}-{}",
        chrono::Utc::now().timestamp_millis(),
        random
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    ))
}

fn remove_component(
    paths: &MediaRuntimePaths,
    plan: MediaModelRemovalPlan,
) -> MediaResult<MediaModelRemovalResult> {
    let spec = managed_models::component(&plan.model_id).ok_or("Unknown model")?;
    if plan.model_id == super::subject_cutout::BIREFNET_MODEL_ID {
        super::subject_cutout::release_session()?;
    }
    crate::install::manager()?.delete(&spec.id)?;
    database::open(paths)?
        .execute(
            "DELETE FROM media_model_installations WHERE model_id = ?1",
            [&plan.model_id],
        )
        .map_err(|error| format!("failed to remove model readiness: {error}"))?;
    Ok(MediaModelRemovalResult {
        model_id: plan.model_id,
        revision: plan.revision,
        removed_at: database::now(),
        reclaimed_bytes: plan.installed_bytes,
        cleanup_pending: false,
    })
}

pub(crate) fn remove(
    paths: &MediaRuntimePaths,
    request: &RemoveMediaModelRequest,
) -> MediaResult<MediaModelRemovalResult> {
    let plan = plan_removal(paths, request.model_id.trim())?;
    if request.confirmation_token != plan.confirmation_token {
        return Err("the reviewed model removal plan is stale; review it again".to_string());
    }
    if !request.confirm_removal {
        return Err("explicit confirmation is required before removing a model".to_string());
    }
    super::model_memory::release_idle()?;
    if managed_models::component(&plan.model_id).is_some() {
        return remove_component(paths, plan);
    }

    let pending: bool = database::open(paths)?.query_row(
        "SELECT EXISTS(SELECT 1 FROM media_model_removals WHERE model_id = ?1 AND status IN ('prepared', 'cleanup-pending'))",
        [&plan.model_id], |row| row.get(0),
    ).map_err(|error| format!("failed to inspect pending model removal: {error}"))?;
    if pending {
        recover_removals(paths)?;
        let remaining: bool = database::open(paths)?
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM media_model_removals WHERE model_id = ?1)",
                [&plan.model_id],
                |row| row.get(0),
            )
            .map_err(|error| format!("failed to inspect model removal result: {error}"))?;
        if remaining {
            return Err("Model files could not be deleted. Close programs using the model and retry removal.".to_string());
        }
        return Ok(MediaModelRemovalResult {
            model_id: plan.model_id,
            revision: plan.revision,
            removed_at: database::now(),
            reclaimed_bytes: plan.installed_bytes,
            cleanup_pending: false,
        });
    }

    let package = user_package(paths, &plan.model_id)?;
    let removal_id = removal_id()?;
    let trash_relative_path = format!("trash/{removal_id}");
    let models_root = paths.models_root()?;
    let source = safe_relative_path(&models_root, &format!("packages/{}", package.package_slug))?;
    let trash_root = safe_relative_path(&models_root, &trash_relative_path)?;
    fs::create_dir_all(&trash_root)
        .map_err(|error| format!("failed to prepare model removal journal: {error}"))?;

    let created_at = database::now();
    let mut connection = database::open(paths)?;
    let transaction = connection
        .transaction()
        .map_err(|error| format!("failed to begin model removal: {error}"))?;
    transaction
        .execute(
            "INSERT INTO media_model_removals(id, model_id, revision, status, relative_path, trash_relative_path, byte_size, created_at, updated_at) VALUES (?1, ?2, ?3, 'prepared', ?4, ?5, ?6, ?7, ?7)",
            params![removal_id, plan.model_id, plan.revision, package.relative_path, trash_relative_path, plan.installed_bytes as i64, created_at],
        )
        .map_err(|error| format!("failed to journal model removal: {error}"))?;
    transaction
        .execute(
            "UPDATE media_model_installations SET status = 'removing', updated_at = ?2 WHERE model_id = ?1 AND status = 'installed'",
            params![plan.model_id, created_at],
        )
        .map_err(|error| format!("failed to reserve model removal: {error}"))?;
    transaction
        .commit()
        .map_err(|error| format!("failed to commit model removal reservation: {error}"))?;

    if source.exists() {
        fs::rename(&source, trash_root.join("repository"))
            .map_err(|error| format!("failed to atomically detach model package: {error}"))?;
    }
    let removed_at = database::now();
    finalize_removal_database(paths, &removal_id, &plan.model_id, &removed_at)?;
    if cleanup_removal_trash(paths, &removal_id, &trash_root)? {
        return Err(
            "Model files could not be deleted. Close programs using the model and retry removal."
                .to_string(),
        );
    }
    Ok(MediaModelRemovalResult {
        model_id: plan.model_id,
        revision: plan.revision,
        removed_at,
        reclaimed_bytes: plan.installed_bytes,
        cleanup_pending: false,
    })
}

pub(crate) fn recover_removals(paths: &MediaRuntimePaths) -> MediaResult<()> {
    let connection = database::open(paths)?;
    let removals = {
        let mut statement = connection
            .prepare("SELECT id, model_id, revision, status, relative_path, trash_relative_path FROM media_model_removals r WHERE status IN ('prepared','cleanup-pending') OR (status = 'removed' AND EXISTS (SELECT 1 FROM media_model_installations i WHERE i.model_id = r.model_id AND i.status = 'not-installed')) ORDER BY created_at")
            .map_err(|error| format!("failed to prepare model removal recovery: {error}"))?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                ))
            })
            .map_err(|error| format!("failed to read model removal recovery: {error}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("failed to decode model removal recovery: {error}"))?;
        rows
    };
    drop(connection);
    let models_root = paths.models_root()?;
    for (removal_id, model_id, revision, status, relative_path, trash_relative_path) in removals {
        let pending: bool = database::open(paths)?
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM media_model_removals WHERE id = ?1)",
                [&removal_id],
                |row| row.get(0),
            )
            .map_err(|error| format!("failed to inspect model cleanup state: {error}"))?;
        if !pending {
            continue;
        }
        let package_slug = user_package_slug(&model_id, &revision, &relative_path)?;
        let source = safe_relative_path(&models_root, &format!("packages/{package_slug}"))?;
        let trash_root = safe_relative_path(&models_root, &trash_relative_path)?;
        let trash_repository = trash_root.join("repository");
        if matches!(status.as_str(), "prepared" | "removed") {
            if source.exists() && trash_repository.exists() {
                return Err(
                    "model removal recovery found both active and detached revisions".to_string(),
                );
            }
            if source.exists() {
                fs::create_dir_all(&trash_root).map_err(|error| {
                    format!("failed to recover model removal directory: {error}")
                })?;
                fs::rename(&source, &trash_repository)
                    .map_err(|error| format!("failed to recover model removal move: {error}"))?;
            }
            finalize_removal_database(paths, &removal_id, &model_id, &database::now())?;
        }
        let _ = cleanup_removal_trash(paths, &removal_id, &trash_root)?;
    }
    Ok(())
}
