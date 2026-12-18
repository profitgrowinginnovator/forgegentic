use super::{ISOLATION, LIMIT, client_config, docker, git, valid_oid};
use crate::cli::{captured, checked, stdout};
use anyhow::{Context, Result, ensure};
use std::{
    env, fs,
    path::{Component, Path},
    process::{Command, Stdio},
};
use tempfile::TempDir;

const RECIPE: &str = "forgegentic.verify.Dockerfile";
const INPUTS: &str = "forgegentic.verify.inputs.json";
const CHECKS: &str = "forgegentic.verify.sh";
const MAX_INPUT_SIZE: u64 = 4 * 1024 * 1024;

fn tracked_file(repo: &Path, commit: &str, file: &str) -> Result<Vec<u8>> {
    let tree = stdout(git(repo).args(["ls-tree", commit, "--", file]))?;
    ensure!(
        tree.starts_with("100644 blob ") || tree.starts_with("100755 blob "),
        "Verification requires a regular tracked {file}."
    );
    let object = format!("{commit}:{file}");
    let size: u64 = stdout(git(repo).args(["cat-file", "-s", &object]))?.parse()?;
    ensure!(
        size <= MAX_INPUT_SIZE,
        "Verification input {file} is too large."
    );
    let output = captured(git(repo).args(["cat-file", "blob", &object]))?;
    ensure!(output.status.success(), "Could not read {file}.");
    Ok(output.stdout)
}

pub(super) fn verify(suite: bool) -> Result<()> {
    let repo = env::current_dir()?;
    let commit = stdout(git(&repo).args(["rev-parse", "HEAD"]))?;
    if suite {
        for check in ["code", "functional", "security", "performance"] {
            tracked_file(&repo, &commit, &format!("forgegentic.verify/{check}.sh"))?;
        }
    } else {
        tracked_file(&repo, &commit, CHECKS)?;
    }
    let recipe = String::from_utf8(tracked_file(&repo, &commit, RECIPE)?)?;
    ensure!(
        !recipe.lines().any(|line| {
            let directive = line.trim_start().strip_prefix('#').map(str::trim_start);
            directive.is_some_and(|text| text.to_ascii_lowercase().starts_with("syntax"))
        }),
        "The verification Dockerfile must use Docker's built-in frontend."
    );
    let inputs = serde_json::from_slice::<Vec<String>>(&tracked_file(&repo, &commit, INPUTS)?)
        .context("List dependency inputs as a JSON array of relative paths.")?;
    ensure!(
        inputs.len() <= 20,
        "Too many verification dependency inputs."
    );
    let context = TempDir::with_prefix("forgegentic-starter-deps-")?;
    fs::write(context.path().join("Dockerfile"), recipe)?;
    for file in inputs {
        let path = Path::new(&file);
        ensure!(
            !file.is_empty()
                && file.len() <= 240
                && file
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"._/-".contains(&byte))
                && path
                    .components()
                    .all(|part| matches!(part, Component::Normal(name) if name != ".git"))
                && !matches!(
                    file.as_str(),
                    "Dockerfile" | ".dockerignore" | RECIPE | INPUTS | CHECKS
                ),
            "Invalid verification dependency input path."
        );
        let destination = context.path().join(path);
        fs::create_dir_all(
            destination
                .parent()
                .context("Dependency input has no parent.")?,
        )?;
        fs::write(destination, tracked_file(&repo, &commit, &file)?)?;
    }

    let client = client_config()?;
    let output = TempDir::with_prefix("forgegentic-starter-check-")?;
    let image_file = output.path().join("image");
    let archive = output.path().join("candidate.tar");
    checked(
        git(&repo)
            .args(["archive", "--format=tar", "-o"])
            .arg(&archive)
            .arg(&commit),
    )?;
    println!("Preparing the project's test environment.");
    checked(
        docker(client.path())?
            .args(["build", "--iidfile"])
            .arg(&image_file)
            .arg(context.path()),
    )?;
    let image = fs::read_to_string(image_file)?;
    let image = image.trim();
    ensure!(
        image
            .strip_prefix("sha256:")
            .is_some_and(|id| id.len() == 64 && valid_oid(id)),
        "Docker did not return a valid immutable verification image ID."
    );
    let checks = if suite {
        r#"failed=0
for check in code functional security performance; do
    printf 'Forgegentic check: %s running\n' "$check"
    if sh ./forgegentic.verify/"$check".sh >&2; then
        printf 'Forgegentic check: %s passed\n' "$check"
    else
        printf 'Forgegentic check: %s failed\n' "$check"
        failed=1
    fi
done
exit "$failed""#
            .to_owned()
    } else {
        format!("exec sh ./{CHECKS}")
    };
    println!("Running project tests in an isolated container.");
    let mut command: Command = docker(client.path())?;
    checked(
        command
            .args(ISOLATION)
            .arg(image)
            .args(LIMIT)
            .arg(format!(
                "mkdir -p /work/project /work/home\ntar -xf - -C /work/project\ncd /work/project\n{checks}"
            ))
            .stdin(Stdio::from(fs::File::open(archive)?)),
    )
}
