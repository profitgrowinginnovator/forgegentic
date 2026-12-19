mod trace;
use crate::{integration::valid_scope, orchestrator::Integration};
use anyhow::{Context, Result, ensure};
use clap::Subcommand;
use forgegentic::{valid_id, visit_order};
use serde::{
    Deserialize, Deserializer,
    de::{MapAccess, Visitor},
};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
};

#[derive(Subcommand)]
pub(super) enum Plan {
    /// Compile a proposal against a controller-frozen policy without dispatching.
    /// Compile and execute only the exact authorized native plan.
    Start {
        request: PathBuf,
        policy: PathBuf,
        root: PathBuf,
        receipt: PathBuf,
        digest: std::ffi::OsString,
    },
    Compile {
        request: PathBuf,
        policy: PathBuf,
    },
}
#[derive(Subcommand)]
pub(super) enum Trace {
    /// Compare independent evidence with the expected identity.
    Check {
        expected: PathBuf,
        evidence: PathBuf,
    },
}
impl Plan {
    pub(super) fn run(&self) -> Result<()> {
        let (request, policy) = match self {
            Self::Compile { request, policy }
            | Self::Start {
                request, policy, ..
            } => (request, policy),
        };
        let policy = parse_policy(&fs::read(policy)?)?;
        let request = parse_request(&fs::read(request)?)?;
        let repo = policy.repository.clone();
        let plan = compile(request, policy).context("specification or policy admission failed")?;
        if let Self::Start {
            root,
            receipt,
            digest,
            ..
        } = self
        {
            let ok = crate::orchestrator::authorized(
                &repo,
                &serde_json::to_vec(&plan)?,
                root,
                receipt,
                digest,
            )
            .map_err(|e| anyhow::anyhow!("{e}"))?;
            ensure!(ok, "run incomplete; inspect run-status");
        } else {
            println!("{plan}");
        }
        Ok(())
    }
}

// Serde also accepts positional arrays for derived structs. Check object
// shapes, then decode the original bytes so duplicate fields stay visible.
fn parse_request(bytes: &[u8]) -> Result<Request> {
    let shape: Value = serde_json::from_slice(bytes)?;
    ensure!(
        shape["tasks"]
            .as_array()
            .is_some_and(|tasks| tasks.iter().all(Value::is_object)),
        "expected task objects"
    );
    Ok(serde_json::from_slice(bytes)?)
}

fn parse_policy(bytes: &[u8]) -> Result<Policy> {
    let shape: Value = serde_json::from_slice(bytes)?;
    ensure!(
        shape["integration"].is_object()
            && shape["tests"]
                .as_object()
                .is_some_and(|tests| tests.values().all(Value::is_object)),
        "expected integration and test objects"
    );
    Ok(serde_json::from_slice(bytes)?)
}
impl Trace {
    pub(super) fn run(&self) -> Result<()> {
        let Self::Check { expected, evidence } = self;
        let status = trace::check(&fs::read(expected)?, &fs::read(evidence)?)?;
        println!("{}", json!({"status":status}));
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    story: String,
    tasks: Vec<Task>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Task {
    id: String,
    role: String,
    scope: Vec<String>,
    depends_on: Vec<String>,
    prompt: String,
    test: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Policy {
    repository: PathBuf,
    story: String,
    scope: Vec<String>,
    roles: Vec<String>,
    parallelism: usize,
    attempts: u32,
    timeout_secs: u64,
    #[serde(deserialize_with = "unique_tests")]
    tests: BTreeMap<String, Test>,
    integration: Integration,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Test {
    command: Vec<String>,
    sha256: String,
}

// Default map deserialization silently replaces an earlier admission.
fn unique_tests<'de, D: Deserializer<'de>>(d: D) -> Result<BTreeMap<String, Test>, D::Error> {
    struct Tests;
    impl<'de> Visitor<'de> for Tests {
        type Value = BTreeMap<String, Test>;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("unique test identifiers")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut tests = BTreeMap::new();
            while let Some((key, value)) = map.next_entry()? {
                if tests.insert(key, value).is_some() {
                    return Err(serde::de::Error::custom("duplicate test"));
                }
            }
            Ok(tests)
        }
    }
    d.deserialize_map(Tests)
}

fn external(command: &[String], repo: &Path) -> Result<PathBuf> {
    let path = Path::new(command.first().context("missing verifier")?);
    ensure!(
        path.is_absolute() && command.iter().all(|arg| !arg.contains('\0')),
        "invalid verifier command"
    );
    let resolved = path.canonicalize()?;
    let metadata = resolved.metadata()?;
    ensure!(
        !path.starts_with(repo)
            && !resolved.starts_with(repo)
            && metadata.is_file()
            && metadata.permissions().mode() & 0o111 != 0,
        "expected external executable"
    );
    Ok(resolved)
}

fn unique(values: &[String]) -> bool {
    !values.is_empty() && values.iter().collect::<BTreeSet<_>>().len() == values.len()
}
fn check_scope(paths: &[String], repo: &Path) -> Result<()> {
    ensure!(unique(paths), "empty or duplicate scope");
    for path in paths {
        ensure!(
            valid_scope(path)
                && !path.contains("//")
                && !path.contains('\\')
                && !path.trim().is_empty(),
            "invalid scope {path}"
        );
        let mut current = repo.to_owned();
        for part in Path::new(path).components() {
            current.push(part);
            match current.symlink_metadata() {
                Ok(meta) => ensure!(!meta.is_symlink(), "symlink in scope {path}"),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
                Err(e) => return Err(e.into()),
            }
        }
    }
    Ok(())
}

fn compile(request: Request, p: Policy) -> Result<Value> {
    ensure!(
        valid_id(&request.story) && request.story == p.story,
        "invalid story"
    );
    ensure!(
        p.repository.is_dir()
            && p.repository.canonicalize()?.as_os_str() == p.repository.as_os_str(),
        "expected canonical repository"
    );
    ensure!(
        (1..=16).contains(&p.parallelism)
            && (1..=10).contains(&p.attempts)
            && (1..=3600).contains(&p.timeout_secs),
        "invalid budget"
    );
    ensure!(
        unique(&p.roles) && p.roles.iter().all(|r| valid_id(r)),
        "invalid roles"
    );
    check_scope(&p.scope, &p.repository)?;
    ensure!(
        !p.integration.branch.starts_with('-')
            && Command::new("git")
                .args([
                    "check-ref-format",
                    &format!("refs/heads/{}", p.integration.branch)
                ])
                .status()?
                .success(),
        "invalid branch"
    );
    external(&p.integration.verify, &p.repository)?;
    for (id, test) in &p.tests {
        ensure!(valid_id(id), "invalid test identifier");
        let path = external(&test.command, &p.repository)?;
        ensure!(
            super::digest(&fs::read(path)?) == test.sha256,
            "verifier digest mismatch for {id}"
        );
    }
    let tasks = &request.tasks;
    ensure!(!tasks.is_empty(), "empty plan");
    let ids: Vec<_> = tasks.iter().map(|t| t.id.as_str()).collect();
    let deps: Vec<Vec<_>> = tasks
        .iter()
        .map(|t| t.depends_on.iter().map(String::as_str).collect())
        .collect();
    let order = visit_order(&ids, &deps).context("invalid task graph")?;
    let mut ancestors = BTreeMap::<&str, BTreeSet<&str>>::new();
    let mut output = Vec::new();
    for i in order {
        let t = &tasks[i];
        ensure!(
            p.roles.contains(&t.role) && !t.prompt.trim().is_empty() && !t.prompt.contains('\0'),
            "invalid role or prompt"
        );
        let test = p.tests.get(&t.test).context("unadmitted test")?;
        check_scope(&t.scope, &p.repository)?;
        for path in &t.scope {
            ensure!(
                p.scope
                    .iter()
                    .any(|s| s == path || s.ends_with('/') && path.starts_with(s)),
                "outside policy scope: {path}"
            );
        }
        let mut parents = BTreeSet::new();
        for &dep in &deps[i] {
            parents.insert(dep);
            parents.extend(ancestors[dep].iter().copied());
        }
        for other in tasks
            .iter()
            .filter(|o| ancestors.contains_key(o.id.as_str()) && !parents.contains(o.id.as_str()))
        {
            ensure!(
                !t.scope.iter().any(|a| other
                    .scope
                    .iter()
                    .any(|b| Path::new(a).starts_with(b) || Path::new(b).starts_with(a))),
                "unordered scope collision between {} and {}",
                t.id,
                other.id
            );
        }
        ancestors.insert(&t.id, parents);
        output.push(json!({
            "id": t.id,
            "depends_on": t.depends_on,
            "scope": t.scope,
            "prompt": format!("Role: {}\n{}", t.role, t.prompt),
            "model": null,
            "acceptance": test.command,
            "attempts": p.attempts,
            "timeout_secs": p.timeout_secs
        }));
    }
    Ok(json!({"parallelism":p.parallelism,"tasks":output,"integration":p.integration}))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Curated proposals and externally generated requests share the same compiler.
    fn seed() -> Request {
        let task = |id: &str, role: &str| Task {
            id: id.into(),
            role: role.into(),
            scope: vec![format!("src/{id}")],
            depends_on: vec![],
            prompt: format!("Implement {id}"),
            test: "TC-005".into(),
        };
        Request {
            story: "US-005".into(),
            tasks: vec![task("api", "backend"), task("view", "frontend")],
        }
    }
    #[test]
    fn compile_seed() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let command = vec!["/bin/sh".to_string(), "-c".into(), "exit 1".into()];
        let policy = || Policy {
            repository: dir.path().canonicalize().unwrap(),
            story: "US-005".into(),
            scope: vec!["src/".into()],
            roles: vec!["backend".into(), "frontend".into()],
            parallelism: 2,
            attempts: 1,
            timeout_secs: 30,
            tests: BTreeMap::from([(
                "TC-005".into(),
                Test {
                    command: command.clone(),
                    sha256: super::super::digest(&fs::read("/bin/sh").unwrap()),
                },
            )]),
            integration: Integration {
                branch: "main".into(),
                verify: command.clone(),
            },
        };
        let plan = compile(seed(), policy())?;
        assert_eq!(plan["tasks"][0]["acceptance"], json!(command));
        assert_eq!(plan, compile(seed(), policy())?);
        let mut bad = policy();
        bad.tests.get_mut("TC-005").unwrap().command[0] = "/bin/echo".into();
        assert!(compile(seed(), bad).is_err());
        let chained = || {
            let mut r = seed();
            r.tasks[1].scope = vec!["src/api/view".into()];
            r.tasks.push(Task {
                id: "middle".into(),
                scope: vec!["src/shared".into()],
                depends_on: vec!["api".into()],
                ..seed().tasks.remove(0)
            });
            r
        };
        assert!(compile(chained(), policy()).is_err());
        let mut r = chained();
        r.tasks[1].depends_on.push("middle".into());
        compile(r, policy())?;
        Ok(())
    }
}
