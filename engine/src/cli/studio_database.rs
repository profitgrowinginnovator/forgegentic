use anyhow::{Context, Result, ensure};
use percent_encoding::percent_decode_str;
use serde::Deserialize;
use serde_json::Value;
use std::{
    env,
    ffi::OsString,
    fmt::Write as _,
    io::{self, Read, Write},
    process::{Command, Stdio},
};
use url::Url;

const MAX_STATE: u64 = 16 * 1024 * 1024;

#[derive(Deserialize)]
struct Update {
    revision: String,
    state: Value,
}

pub(super) fn run(args: &[OsString]) -> Result<()> {
    let namespace = env::var("FORGEGENTIC_DATABASE_NAMESPACE")
        .context("Set FORGEGENTIC_DATABASE_NAMESPACE for the Studio database.")?;
    ensure!(
        !namespace.is_empty()
            && namespace.len() <= 120
            && namespace
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte)),
        "Invalid Studio database namespace."
    );
    let url = env::var("FORGEGENTIC_DATABASE_URL")
        .context("Set FORGEGENTIC_DATABASE_URL for the Studio database.")?;
    ensure!(
        url.starts_with("postgresql://") || url.starts_with("postgres://"),
        "Studio database configuration must be a PostgreSQL URL."
    );
    let mut url = Url::parse(&url).map_err(|_| anyhow::anyhow!("Invalid PostgreSQL URL."))?;
    let mut password = url
        .password()
        .map(|value| {
            percent_decode_str(value)
                .decode_utf8()
                .map(|value| value.into_owned())
        })
        .transpose()
        .context("Invalid PostgreSQL password encoding.")?;
    url.set_password(None)
        .map_err(|_| anyhow::anyhow!("Invalid PostgreSQL URL credentials."))?;
    let mut parameters = Vec::new();
    for (name, value) in url.query_pairs() {
        match name.as_ref() {
            "password" => password = Some(value.into_owned()),
            "sslpassword" => anyhow::bail!(
                "Use the PostgreSQL client configuration for encrypted key passwords."
            ),
            _ => parameters.push((name.into_owned(), value.into_owned())),
        }
    }
    url.set_query(None);
    if !parameters.is_empty() {
        url.query_pairs_mut().extend_pairs(parameters);
    }
    let [action] = args else {
        anyhow::bail!("Specify an internal Studio database action.");
    };
    let query = match action.to_str() {
        Some("init") => format!(
            "BEGIN;
             SELECT pg_advisory_xact_lock(679546711093184305);
             CREATE TABLE IF NOT EXISTS forgegentic_studio_state (
                 namespace text PRIMARY KEY,
                 revision bigint NOT NULL DEFAULT 0,
                 payload json NOT NULL
             );
             INSERT INTO forgegentic_studio_state (namespace, payload)
             VALUES ('{namespace}', '{{\"products\":[],\"ideas\":[]}}')
             ON CONFLICT (namespace) DO NOTHING;
             COMMIT;"
        ),
        Some("read") => format!(
            "SELECT json_build_object('revision', revision::text, 'state', payload)
             FROM forgegentic_studio_state WHERE namespace = '{namespace}';"
        ),
        Some("save") => {
            let mut input = Vec::new();
            io::stdin().take(MAX_STATE + 1).read_to_end(&mut input)?;
            ensure!(
                input.len() as u64 <= MAX_STATE,
                "Studio state is too large."
            );
            let update: Update = serde_json::from_slice(&input)?;
            let revision = update.revision.parse::<u64>()?;
            ensure!(
                update.state["products"].is_array() && update.state["ideas"].is_array(),
                "Invalid Studio state."
            );
            let bytes = serde_json::to_vec(&update.state)?;
            // Encode state as hexadecimal so none of its contents can become SQL syntax.
            let mut encoded = String::with_capacity(bytes.len() * 2);
            for byte in bytes {
                write!(encoded, "{byte:02x}")?;
            }
            format!(
                "UPDATE forgegentic_studio_state
                 SET revision = revision + 1, payload = convert_from(decode('{encoded}', 'hex'), 'UTF8')::json
                 WHERE namespace = '{namespace}' AND revision = {revision} RETURNING true;"
            )
        }
        _ => anyhow::bail!("Unknown internal Studio database action."),
    };

    let mut command = Command::new("psql");
    if let Some(password) = password {
        command.env("PGPASSWORD", password);
    }
    let mut process = command
        .args([
            "-X",
            "-q",
            "-A",
            "-t",
            "-w",
            "-v",
            "ON_ERROR_STOP=1",
            "-f",
            "-",
        ])
        .arg("--dbname")
        .arg(url.as_str())
        .env_remove("FORGEGENTIC_DATABASE_URL")
        .env("PGCONNECT_TIMEOUT", "30")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .context("Install the PostgreSQL client (psql) for Studio database support.")?;
    let write = writeln!(
        process.stdin.take().unwrap(),
        "SET statement_timeout = '15s';\n{query}"
    );
    let output = process.wait_with_output()?;
    ensure!(
        output.status.success(),
        "Studio could not connect to or update PostgreSQL. Check connectivity, credentials, and database privileges."
    );
    write?;
    if action != "init" {
        io::stdout().write_all(&output.stdout)?;
    }
    Ok(())
}
