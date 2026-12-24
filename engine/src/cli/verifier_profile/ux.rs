// Run a Studio-owned browser journey in a fresh offline container. The
// candidate supplies the application entry point, never the review script.
use super::{ISOLATION, LIMIT, digest, docker};
use anyhow::{Result, ensure};
use std::{
    fs,
    io::{self, Read, Write},
    path::Path,
    process::Stdio,
};

pub(super) fn audit(
    config: &Path,
    image: &str,
    archive: &Path,
    commit: &str,
    plan: &Path,
    expected: &str,
) -> Result<()> {
    let spec = fs::read(plan)?;
    ensure!(
        spec.len() <= 8 * 1024 * 1024 && digest(&spec) == expected,
        "Approved design verification plan changed"
    );
    let revision = serde_json::from_slice::<serde_json::Value>(&spec)?["revision"].clone();
    let runner = include_bytes!("ux.cjs");
    let mut input = tempfile::tempfile()?;
    input.write_all(runner)?;
    input.write_all(&spec)?;
    io::copy(&mut fs::File::open(archive)?, &mut input)?;
    std::io::Seek::rewind(&mut input)?;
    let script = format!(
        r#"mkdir -p /work/project /work/home
head -c {} > /work/review.cjs
head -c {} > /work/plan.json
tar -xf - -C /work/project
cd /work/project
sh forgegentic.verify/ux.sh >&2 &
exec env NODE_PATH=/opt/ux/node_modules UX_CHROMIUM=/usr/bin/chromium node /work/review.cjs /work/plan.json"#,
        runner.len(),
        spec.len()
    );
    let mut child = docker(config)?
        .args(ISOLATION)
        .arg(image)
        .args(LIMIT)
        .arg(script)
        .stdin(Stdio::from(input))
        .stdout(Stdio::piped())
        .spawn()?;
    let mut output = Vec::new();
    let cap = 16 * 1024 * 1024;
    child
        .stdout
        .take()
        .unwrap()
        .take(cap)
        .read_to_end(&mut output)?;
    let status = child.wait()?;
    ensure!(
        output.len() < cap as usize,
        "UX report exceeded its size limit"
    );
    let report: serde_json::Value = serde_json::from_slice(&output)?;
    ensure!(
        report["revision"] == revision && revision.is_string(),
        "UX evidence is for a different revision"
    );
    let file = plan.with_file_name(format!("ux-{commit}.json"));
    let mut tmp = tempfile::NamedTempFile::new_in(file.parent().unwrap())?;
    tmp.write_all(&output)?;
    tmp.persist(&file)?;
    println!("Browser review and screenshots: {}", file.display());
    if let Some(items) = report["findings"].as_array() {
        for item in items.iter().take(16) {
            println!("UX: {item}");
        }
    }
    ensure!(
        status.success()
            && report["passed"] == true
            && report["views"]
                .as_array()
                .is_some_and(|views| views.len() == 2
                    && views
                        .iter()
                        .all(|view| view["actual"].is_string() && view["reference"].is_string())),
        "Browser journey or layout check failed"
    );
    Ok(())
}
