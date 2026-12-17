use super::{Cloud, Config, Record, Target, checked, remember, stdout};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs::{self, File},
    io::{self, IsTerminal, Read, Write},
    path::Path,
};
use url::Url;

const REGIONS: &[&str] = &[
    "asia-east1",
    "asia-east2",
    "asia-northeast1",
    "asia-southeast1",
    "australia-southeast1",
    "europe-west2",
    "us-west1",
];

#[derive(Deserialize, Serialize)]
pub(super) struct ManagedDatabase {
    pub(super) cluster: String,
    region: String,
    owner: String,
    uid: Option<String>,
}

pub(super) struct DatabaseConnection {
    pub(super) secret: String,
    pub(super) instance: String,
    pub(super) account: String,
}

fn random_hex(length: usize) -> Result<String> {
    let mut bytes = vec![0; length];
    File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

pub(super) fn check_config(config: &Config, previous: Option<&Record>) -> Result<()> {
    if let Some(region) = config.alloydb_region.as_deref() {
        ensure!(
            REGIONS.contains(&region),
            "alloydb_region must be supported by AlloyDB Express."
        );
    }
    if let Some(database) = previous.and_then(|record| record.database.as_ref()) {
        ensure!(
            config.database_secret.is_none()
                && config
                    .alloydb_region
                    .as_ref()
                    .is_none_or(|region| region == &database.region),
            "This deployment already owns an AlloyDB Express database. Keep its settings to reuse its history."
        );
    }
    Ok(())
}

impl ManagedDatabase {
    fn secret(&self) -> String {
        format!("{}-postgres", self.cluster)
    }

    fn cluster(&self, cloud: &Cloud, project: &str) -> Result<Option<Value>> {
        cloud
            .lookup(&[
                "beta",
                "alloydb",
                "clusters",
                "describe",
                &self.cluster,
                "--project",
                project,
                "--region",
                &self.region,
                "--format=json(uid,expressConfig)",
            ])?
            .map(|json| serde_json::from_str(&json).map_err(Into::into))
            .transpose()
    }

    fn secret_exists(&self, cloud: &Cloud, project: &str) -> Result<bool> {
        let owner = cloud.lookup(&[
            "secrets",
            "describe",
            &self.secret(),
            "--project",
            project,
            "--format=value(labels.forgegentic-owner)",
        ])?;
        ensure!(
            owner.as_ref().is_none_or(|owner| owner == &self.owner),
            "The PostgreSQL secret belongs to a different deployment."
        );
        Ok(owner.is_some())
    }

    fn verify_cluster(&self, current: &Value) -> Result<()> {
        ensure!(
            self.uid
                .as_deref()
                .is_some_and(|uid| current["uid"].as_str() == Some(uid)),
            "The AlloyDB Express cluster identity could not be verified."
        );
        Ok(())
    }

    fn identify_cluster(&mut self, info: &Value) -> Result<()> {
        ensure!(
            info["expressConfig"]["enabled"] == true,
            "The tracked cluster is no longer AlloyDB Express."
        );
        if self.uid.is_some() {
            return self.verify_cluster(info);
        }
        self.uid = Some(
            info["uid"]
                .as_str()
                .filter(|uid| !uid.is_empty())
                .context("Google Cloud did not return the new cluster identity.")?
                .to_owned(),
        );
        Ok(())
    }

    pub(super) fn confirm_delete(&self, project: &str) -> Result<()> {
        ensure!(
            io::stdin().is_terminal(),
            "Database deletion requires interactive confirmation."
        );
        print!(
            "Permanently delete AlloyDB Express cluster {} in {} / {} and all its history? Type the cluster name to confirm: ",
            self.cluster, project, self.region
        );
        io::stdout().flush()?;
        let mut answer = String::new();
        io::stdin().read_line(&mut answer)?;
        ensure!(
            answer.trim() == self.cluster,
            "Database deletion was not confirmed."
        );
        Ok(())
    }

    pub(super) fn delete(&self, cloud: &Cloud, target: &Target) -> Result<()> {
        let project = &target.project;
        let secret_exists = self.secret_exists(cloud, project)?;
        if let Some(info) = self.cluster(cloud, project)? {
            self.verify_cluster(&info)?;
            checked(&mut cloud.command(&[
                "alloydb",
                "clusters",
                "delete",
                &self.cluster,
                "--project",
                project,
                "--region",
                &self.region,
                "--force",
            ]))?;
        }
        if secret_exists {
            checked(&mut cloud.command(&[
                "secrets",
                "delete",
                &self.secret(),
                "--project",
                project,
            ]))?;
        }
        Ok(())
    }
}

pub(super) fn service_account(cloud: &Cloud, config: &Config) -> Result<String> {
    if let Some(account) = &config.runtime_service_account {
        return Ok(account.clone());
    }
    let number = stdout(&mut cloud.command(&[
        "projects",
        "describe",
        &config.target.project,
        "--format=value(projectNumber)",
    ]))?;
    ensure!(
        !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit()),
        "Could not determine the project's default Cloud Run service account."
    );
    Ok(format!("{number}-compute@developer.gserviceaccount.com"))
}

pub(super) fn prepare(
    cloud: &Cloud,
    config: &Config,
    record: &mut Record,
    state: &Path,
    owner: &str,
) -> Result<DatabaseConnection> {
    let project = &config.target.project;
    let account = service_account(cloud, config)?;
    if let Some(secret) = &config.database_secret {
        return Ok(DatabaseConnection {
            secret: secret.clone(),
            instance: String::new(),
            account,
        });
    }

    if record.database.is_none() {
        let region = config.alloydb_region.as_deref().unwrap_or_else(|| {
            if REGIONS.contains(&config.target.region.as_str()) {
                &config.target.region
            } else {
                "us-west1"
            }
        });
        record.database = Some(ManagedDatabase {
            cluster: format!("forgegentic-{}", random_hex(12)?),
            region: region.to_owned(),
            owner: owner.to_owned(),
            uid: None,
        });
        remember(state, record)?;
    }
    let database = record.database.as_mut().unwrap();
    checked(&mut cloud.command(&[
        "services",
        "enable",
        "alloydb.googleapis.com",
        "secretmanager.googleapis.com",
        "--project",
        project,
    ]))?;
    let existing = database.cluster(cloud, project)?;
    let secret_exists = database.secret_exists(cloud, project)?;
    if let Some(info) = &existing {
        // Creation can succeed before its response reaches this checkout. The
        // planned random cluster name and owned secret are persisted first.
        ensure!(
            secret_exists,
            "The existing AlloyDB cluster's connection secret is missing."
        );
        database.identify_cluster(info)?;
    } else {
        ensure!(
            database.uid.is_none(),
            "The recorded AlloyDB cluster is missing. Restore its history before redeploying."
        );
    }

    let secret = database.secret();
    if !secret_exists {
        let password = random_hex(32)?;
        let file = cloud.temp.path().join("studio-database-uri");
        fs::write(
            &file,
            format!("postgresql://postgres:{password}@127.0.0.1:5432/postgres?sslmode=disable"),
        )?;
        let creation = checked(&mut cloud.command(&[
            "secrets",
            "create",
            &secret,
            "--project",
            project,
            "--replication-policy=automatic",
            &format!("--labels=forgegentic-owner={}", database.owner),
            &format!("--data-file={}", file.display()),
        ]));
        fs::remove_file(file)?;
        creation?;
    }
    if existing.is_none() {
        let uri = stdout(&mut cloud.command(&[
            "secrets",
            "versions",
            "access",
            "1",
            "--secret",
            &secret,
            "--project",
            project,
        ]))?;
        let uri =
            Url::parse(&uri).map_err(|_| anyhow::anyhow!("Invalid AlloyDB connection secret."))?;
        let password = uri
            .password()
            .context("The AlloyDB connection secret has no password.")?;
        let flags = cloud.temp.path().join("alloydb-create-flags.json");
        fs::write(
            &flags,
            serde_json::to_vec(&serde_json::json!({ "--password": password }))?,
        )?;
        let creation = checked(&mut cloud.command(&[
            "beta",
            "alloydb",
            "clusters",
            "create",
            &database.cluster,
            "--project",
            project,
            "--region",
            &database.region,
            "--enable-express",
            "--database-version=POSTGRES_18",
            &format!("--flags-file={}", flags.display()),
        ]));
        fs::remove_file(flags)?;
        creation?;
        let info = database
            .cluster(cloud, project)?
            .context("Google Cloud did not return the new cluster.")?;
        database.identify_cluster(&info)?;
    }
    remember(state, record)?;

    let database = record.database.as_ref().unwrap();
    let instance = "primary";
    let placement = [
        "--project",
        project,
        "--region",
        &database.region,
        "--cluster",
        &database.cluster,
    ];
    let mut describe = vec![
        "beta",
        "alloydb",
        "instances",
        "describe",
        instance,
        "--format=value(uid)",
    ];
    describe.extend(placement);
    if cloud.lookup(&describe)?.is_none() {
        let mut create = vec![
            "beta",
            "alloydb",
            "instances",
            "create",
            instance,
            "--instance-type=PRIMARY",
            "--cpu-count=1",
            "--availability-type=ZONAL",
            "--enable-public-dns",
            "--require-connectors",
        ];
        create.extend(placement);
        checked(&mut cloud.command(&create))?;
    }

    let member = format!("serviceAccount:{account}");
    for role in [
        "roles/alloydb.client",
        "roles/serviceusage.serviceUsageConsumer",
    ] {
        checked(&mut cloud.command(&[
            "projects",
            "add-iam-policy-binding",
            project,
            "--member",
            &member,
            "--role",
            role,
            "--condition=None",
            "--format=none",
        ]))?;
    }
    checked(&mut cloud.command(&[
        "secrets",
        "add-iam-policy-binding",
        &secret,
        "--project",
        project,
        "--member",
        &member,
        "--role",
        "roles/secretmanager.secretAccessor",
        "--condition=None",
        "--format=none",
    ]))?;
    Ok(DatabaseConnection {
        secret: format!("{secret}:1"),
        instance: format!(
            "projects/{project}/locations/{}/clusters/{}/instances/{instance}",
            database.region, database.cluster
        ),
        account,
    })
}
