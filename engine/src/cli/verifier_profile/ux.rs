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
    let mut views = Vec::new();
    let mut findings = Vec::new();
    let mut passed = true;
    // Each viewport gets an empty writable layer, a fresh database and server,
    // and an independent browser. Only the pinned inputs are shared.
    for width in [1440, 390] {
        let (success, mut outcome) = run_view(config, image, archive, &spec, width)?;
        ensure!(
            outcome["revision"] == revision && revision.is_string(),
            "UX evidence is for a different revision"
        );
        let outcome_failed = outcome["passed"] != true;
        if let Some(items) = outcome["findings"].as_array_mut() {
            if outcome_failed {
                items.append(&mut findings);
                findings = std::mem::take(items);
            } else {
                findings.append(items);
            }
        }
        let view = outcome["views"]
            .as_array_mut()
            .and_then(|views| views.pop())
            .unwrap_or_else(|| serde_json::json!({"width": width, "failed": true}));
        passed &= success
            && outcome["passed"] == true
            && view["width"] == width
            && view["actual"].is_string()
            && view["reference"].is_string();
        views.push(view);
    }
    let design = serde_json::from_slice::<serde_json::Value>(&spec)?["design"].clone();
    let output = serde_json::to_vec(
        &serde_json::json!({ "revision":revision,"design":design,"views":views,"findings":findings,"passed":passed }),
    )?;
    let file = plan.with_file_name(format!("ux-{commit}.json"));
    let mut tmp = tempfile::NamedTempFile::new_in(file.parent().unwrap())?;
    tmp.write_all(&output)?;
    tmp.persist(&file)?;
    println!("Browser review and screenshots: {}", file.display());
    for item in findings.iter().take(16) {
        println!("UX: {item}");
    }
    ensure!(passed, "Browser journey or layout check failed");
    Ok(())
}

fn run_view(
    config: &Path,
    image: &str,
    archive: &Path,
    spec: &[u8],
    width: u32,
) -> Result<(bool, serde_json::Value)> {
    let runner = concat!(
        include_str!("review-fixture.cjs"),
        "\n",
        include_str!("ux.cjs")
    )
    .as_bytes();
    let mut input = tempfile::tempfile()?;
    input.write_all(runner)?;
    input.write_all(spec)?;
    io::copy(&mut fs::File::open(archive)?, &mut input)?;
    std::io::Seek::rewind(&mut input)?;
    let script = format!(
        r#"mkdir -p /work/project /work/home
head -c {} > /work/review.cjs
head -c {} > /work/plan.json
tar -xf - -C /work/project
cd /work/project
sh forgegentic.verify/ux.sh >&2 &
exec env NODE_PATH=/opt/ux/node_modules UX_CHROMIUM=/usr/bin/chromium node /work/review.cjs /work/plan.json {width}"#,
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
    Ok((status.success(), serde_json::from_slice(&output)?))
}
