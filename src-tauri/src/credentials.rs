use crate::error::{AppError, AppResult};
use keyring::Entry;

const SERVICE_NAME: &str = "com.mrixterm.desktop";

fn build_entry(profile_id: &str, secret_kind: &str) -> AppResult<Entry> {
    let account = format!("profile:{profile_id}:{secret_kind}");
    Entry::new(SERVICE_NAME, &account).map_err(|e| AppError::Credential(e.to_string()))
}

pub fn store_secret(profile_id: &str, secret_kind: &str, secret: &str) -> AppResult<()> {
    let entry = build_entry(profile_id, secret_kind)?;
    entry
        .set_password(secret)
        .map_err(|e| AppError::Credential(e.to_string()))
}

pub fn get_secret(profile_id: &str, secret_kind: &str) -> AppResult<Option<String>> {
    let entry = build_entry(profile_id, secret_kind)?;
    match entry.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Credential(e.to_string())),
    }
}

pub fn delete_secret(profile_id: &str, secret_kind: &str) -> AppResult<()> {
    let entry = build_entry(profile_id, secret_kind)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Credential(e.to_string())),
    }
}

pub fn delete_all_profile_secrets(profile_id: &str) -> AppResult<()> {
    let _ = delete_secret(profile_id, "password");
    let _ = delete_secret(profile_id, "passphrase");
    Ok(())
}
