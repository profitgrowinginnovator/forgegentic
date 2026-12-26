//! The checkout owner controls a complete reviewer graph. No individual route
//! can acquire grants by changing a template. Fastgentic still admits each guest.
use super::*;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const NS: &str = "forgegentic-extension-v1";

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn directory(repo: &Path) -> Result<PathBuf> {
    Ok(crate::cli::installed::studio_root(repo)?.join("extensions"))
}
pub(super) fn enrolled(repo: &Path) -> Result<bool> {
    match directory(repo)?.symlink_metadata() {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}
fn read_file(dir: &Path, name: &str) -> Result<Vec<u8>> {
    let path = dir.join(name);
    if !path.symlink_metadata()?.is_file() {
        return Err("profile requires regular files".into());
    }
    solution::read(&path)
}
fn current(dir: &Path) -> Result<Option<Value>> {
    match dir.join("authorization.json").symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        other => {
            other?;
            Ok(Some(serde_json::from_slice(&read_file(
                dir,
                "authorization.json",
            )?)?))
        }
    }
}
pub(super) fn owner_key(repo: &Path) -> Result<String> {
    owner(&directory(repo)?, repo)
}
fn owner(dir: &Path, repo: &Path) -> Result<String> {
    use std::os::unix::fs::MetadataExt;
    let stat = dir.symlink_metadata()?;
    let key = dir.join("owner.pub").symlink_metadata()?;
    // SAFETY: geteuid has no arguments or preconditions.
    let user = unsafe { libc::geteuid() };
    if stat.uid() != user
        || key.uid() != user
        || key.mode() & 0o022 != 0
        || key.nlink() != 1
        || !stat.is_dir()
        || stat.mode() & 0o022 != 0
        || dir.canonicalize()?.starts_with(repo)
        || !matches!(dir.join("owner.pub.revoked").symlink_metadata(),Err(e) if e.kind()==io::ErrorKind::NotFound)
    {
        return Err("unsafe profile directory or revoked owner".into());
    }
    let text = String::from_utf8(read_file(dir, "owner.pub")?)?;
    let mut fields = text.split_whitespace();
    let kind = fields.next();
    let data = fields.next().ok_or("missing owner key")?;
    if kind != Some("ssh-ed25519")
        || text.lines().count() != 1
        || data.len() != 68
        || !data
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"+/".contains(&c))
    {
        return Err("expected a provisioned owner Ed25519 key".into());
    }
    Ok(format!("ssh-ed25519 {data}"))
}
fn snapshot(dir: &Path, host: &Path) -> Result<Value> {
    // Use the same bounded, read-only release verifier as Studio. Embed it
    // in the operator binary so the project cannot replace its implementation.
    let script = concat!(
        include_str!("studio-extensions.mjs"),
        "\nconsole.log(JSON.stringify(await inspectExtensions(process.argv[1])))"
    );
    let output = Command::new("node")
        .env_clear()
        .env(
            "PATH",
            std::env::var_os("PATH").ok_or("missing operator PATH")?,
        )
        .args(["--input-type=module", "-e", script])
        .arg(dir.parent().ok_or("missing project state")?)
        .current_dir(dir)
        .output()?;
    if !output.status.success() {
        return Err("extension signature, validity or deployment pin check failed".into());
    }
    let inspected: Value = serde_json::from_slice(&output.stdout)?;
    let bytes = read_file(dir, "deployment.json")?;
    let profile: Value = serde_json::from_slice(&bytes)?;
    if inspected["status"] != "inspected"
        || inspected["pin"] != hash(&bytes)
        || profile["routes"]["reviewer"].is_null()
    {
        return Err("reviewer profile changed or unavailable".into());
    }
    review::dependencies(&profile, dir)?;
    let mut releases = std::collections::BTreeMap::new();
    for route in profile["routes"]
        .as_object()
        .ok_or("missing routes")?
        .values()
    {
        let name = route["release"].as_str().ok_or("missing release")?;
        if Path::new(name).file_name() != Some(name.as_ref()) {
            return Err("invalid release path".into());
        }
        releases.insert(name, hash(&read_file(dir, name)?));
    }
    Ok(
        json!({"host":host,"host_sha256":repair::digest(host)?,"inspection":inspected,
        "deployment":dir.join("deployment.json"),"identities":profile["identities"],
        "routes":profile["routes"],"release_sha256":releases}),
    )
}
fn request(repo: &Path, host: Option<&Path>, previous: Value) -> Result<Value> {
    let dir = directory(repo)?;
    let key = owner(&dir, repo)?;
    let graph = host.map(|p| snapshot(&dir, p)).transpose()?;
    Ok(
        json!({"schema":NS,"workspace":repo,"owner_key_sha256":hash(key.as_bytes()),
        "previous":previous,"enabled":graph.is_some(),"graph":graph,"release_authorized":false}),
    )
}
fn bytes(body: &Value) -> Result<Vec<u8>> {
    let mut data = serde_json::to_vec_pretty(body)?;
    data.push(b'\n');
    Ok(data)
}
fn previous(dir: &Path) -> Result<Value> {
    Ok(match current(dir)? {
        Some(v) => json!(hash(&bytes(&v["body"])?)),
        None => Value::Null,
    })
}
fn verify(repo: &Path, body: &Value, signature: &str) -> Result<String> {
    let dir = directory(repo)?;
    let key = owner(&dir, repo)?;
    let data = bytes(body)?;
    let temp = tempfile::tempdir()?;
    let allowed = temp.path().join("allowed");
    let sig = temp.path().join("sig");
    let input = temp.path().join("input");
    fs::write(&allowed, format!("owner {key}\n"))?;
    fs::write(&sig, signature)?;
    fs::write(&input, &data)?;
    if !Command::new("/usr/bin/ssh-keygen")
        .env_clear()
        .args(["-Y", "verify", "-I", "owner", "-n", NS, "-f"])
        .arg(allowed)
        .arg("-s")
        .arg(sig)
        .stdin(File::open(input)?)
        .output()?
        .status
        .success()
    {
        return Err("extension owner signature required".into());
    }
    let host = body["graph"]["host"].as_str().map(Path::new);
    if request(repo, host, body["previous"].clone())? != *body {
        return Err("signed extension profile changed".into());
    }
    Ok(hash(&data))
}
pub(super) fn propose(repo: &Path, host: Option<&Path>) -> Result<bool> {
    let repo = repo.canonicalize()?;
    let host = host.map(Path::canonicalize).transpose()?;
    let body = request(&repo, host.as_deref(), previous(&directory(&repo)?)?)?;
    io::stdout().write_all(&bytes(&body)?)?;
    Ok(true)
}
pub(super) fn apply(repo: &Path, file: &Path, sig: &Path) -> Result<bool> {
    let repo = repo.canonicalize()?;
    let dir = directory(&repo)?;
    owner(&dir, &repo)?;
    let lock = File::open(&dir)?;
    lock.try_lock()?;
    let raw = solution::read(file)?;
    let body: Value = serde_json::from_slice(&raw)?;
    let signature = String::from_utf8(solution::read(sig)?)?;
    if raw != bytes(&body)? {
        return Err("expected exact extension request bytes".into());
    }
    let id = verify(&repo, &body, &signature)?;
    let prior = previous(&dir)?;
    if prior != id {
        if body["previous"] != prior {
            return Err("stale extension decision".into());
        }
        let signed = json!({"body":body,"signature":signature});
        if bytes(&signed)?.len() > 1_048_576 {
            return Err("extension decision too large".into());
        }
        integration::save(&dir.join(format!("decision-{id}.json")), &signed)?;
        integration::save(&dir.join("authorization.json"), &signed)?;
    }
    println!(
        "{}",
        json!({"profile_sha256":id,"enabled":body["enabled"],"release_authorized":false})
    );
    Ok(true)
}
pub(super) fn binding(repo: &Path, host: &Path, deployment: &Path) -> Result<Option<String>> {
    let dir = directory(repo)?;
    if matches!(dir.symlink_metadata(),Err(e) if e.kind()==io::ErrorKind::NotFound) {
        return Ok(None);
    }
    let (body, id) = checked(repo, &dir)?;
    if body["enabled"] != true
        || body["graph"]["host"] != json!(host)
        || body["graph"]["deployment"] != json!(deployment)
    {
        return Err("extension disabled or outside approved profile".into());
    }
    Ok(Some(id))
}
pub(super) fn status(repo: &Path) -> Result<bool> {
    let repo = repo.canonicalize()?;
    let dir = directory(&repo)?;
    if current(&dir)?.is_none() {
        println!("{}", json!({"status":"unapproved"}));
    } else {
        let (body, id) = checked(&repo, &dir)?;
        println!(
            "{}",
            json!({"status":if body["enabled"]==true {"enabled"} else {"disabled"},
            "profile_sha256":id,"deployment_sha256":body["graph"]["inspection"]["pin"],"release_authorized":false})
        );
    }
    Ok(true)
}
fn checked(repo: &Path, dir: &Path) -> Result<(Value, String)> {
    let signed = current(dir)?.ok_or("checkout extension profile requires owner approval")?;
    let body = &signed["body"];
    let id = verify(
        repo,
        body,
        signed["signature"]
            .as_str()
            .ok_or("missing owner signature")?,
    )?;
    Ok((body.clone(), id))
}

#[test]
fn packaged_extension_verifier_matches_studio() {
    let studio = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../apps/prototype/studio-extensions.mjs");
    assert_eq!(
        include_str!("studio-extensions.mjs"),
        std::fs::read_to_string(studio).unwrap(),
        "Sync the packaged verifier from apps/prototype/studio-extensions.mjs"
    );
}
