use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("SSH error: {0}")]
    Ssh(String),

    #[error("Authentication failed: {0}")]
    Auth(String),

    #[error("Host key verification rejected: {0}")]
    HostKeyRejected(String),

    #[error("SFTP error: {0}")]
    Sftp(String),

    #[error("Tunnel error: {0}")]
    Tunnel(String),

    #[error("Database error: {0}")]
    Database(String),

    #[error("Credential storage error: {0}")]
    Credential(String),

    #[error("Validation error: {0}")]
    Validation(String),

    #[error("Not found: {0}")]
    NotFound(String),

    #[error("Concurrent modification detected: {0}")]
    ConcurrentModification(String),

    #[error("I/O error: {0}")]
    Io(String),
}

impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        AppError::Database(err.to_string())
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        AppError::Io(err.to_string())
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
