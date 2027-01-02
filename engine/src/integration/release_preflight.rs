use super::{Path, Result, git_at};

// Inspect staged blobs, never working-tree paths that may be symlinks.
pub(super) fn check(tree: &Path, hash: &str, files: &[String]) -> Result<()> {
    for file in files {
        if !matches!(
            Path::new(file).extension().and_then(|s| s.to_str()),
            Some("js" | "mjs" | "cjs" | "ts")
        ) {
            continue;
        }
        let object = format!("{hash}:{file}");
        let size = git_at(tree).args(["cat-file", "-s", &object]).output()?;
        // Deleted files have no blob. Skip large bundles.
        if !size.status.success()
            || String::from_utf8(size.stdout)?.trim().parse::<usize>()? > 1_048_576
        {
            continue;
        }
        let output = git_at(tree).args(["cat-file", "blob", &object]).output()?;
        if !output.status.success() {
            return Err(format!("Cannot read staged script {file}").into());
        }
        let blob = String::from_utf8_lossy(&output.stdout);
        if anonymous_preflight(&blob) {
            return Err(format!("{file}: GitHub tag preflight uses anonymous fetch. Authenticate GitHub API reads with the workflow token and test denied access separately from missing tags.").into());
        }
    }
    Ok(())
}

// Narrow diagnostic for generated download helpers. Public artifact and
// registry requests must remain anonymous even when sharing the helper.
fn anonymous_preflight(source: &str) -> bool {
    if !source.contains("https://api.github.com/repos/") || !source.contains("preflight") {
        return false;
    }
    // Match the helper called with the tag endpoint and an expected 404.
    let calls =
        regex::Regex::new(r"([\w$]+)\s*\([^;\n()]*?/git/ref/tags/[^;\n()]*?,\s*404\s*\)").unwrap();
    let helpers =
        regex::Regex::new(r"async\s+function\s+([\w$]+)\s*\(\s*([\w$]+)[^)]*\)\s*\{([\s\S]*?)\n\}")
            .unwrap();
    let fetch = regex::Regex::new(r"\bfetch\s*\(\s*([\w$]+)\s*(?:,\s*\{([^{}]*)\})?\s*\)").unwrap();
    let names: std::collections::HashSet<_> = calls
        .captures_iter(source)
        .map(|c| c.get(1).unwrap().as_str())
        .collect();
    helpers.captures_iter(source).any(|helper| {
        names.contains(&helper[1])
            && fetch.captures_iter(&helper[3]).any(|request| {
                let options = request.get(2).map_or("", |m| m.as_str());
                request[1] == helper[2] && !options.contains("headers") && !options.contains("...")
            })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    const SCRIPT: &str = r#"
const api = 'https://api.github.com/repos/acme/app'
async function download(url, expected = 200) {
    const response = await fetch(url, {signal: AbortSignal.timeout(90000), cache: 'no-store'})
    assert.equal(response.status, expected)
}
if (mode === 'preflight') await download(api + '/git/ref/tags/' + tag, 404)
"#;

    #[test]
    fn catches_anonymous_tag_check_but_allows_authenticated_and_public_reads() {
        assert!(anonymous_preflight(SCRIPT));
        assert!(anonymous_preflight(
            &SCRIPT
                .replace("download", "readRemote")
                .replace("url", "endpoint")
        ));
        assert!(!anonymous_preflight(
            &SCRIPT.replace("/git/ref/tags/", "/assets/")
        ));
        assert!(!anonymous_preflight(
            &SCRIPT.replace("signal:", "headers: githubHeaders(url), signal:")
        ));
        assert!(!anonymous_preflight(
            &SCRIPT.replace("api.github.com", "example.org")
        ));
    }

    #[test]
    fn checks_the_staged_script_even_if_working_copy_changes() {
        let dir = tempfile::tempdir().unwrap();
        let tree = dir.path();
        let file = "release.mjs";
        super::super::git(git_at(tree).args(["init", "-q"])).unwrap();
        std::fs::write(tree.join(file), SCRIPT).unwrap();
        super::super::git(git_at(tree).args(["add", file])).unwrap();
        let hash = super::super::git(git_at(tree).arg("write-tree")).unwrap();
        std::fs::write(tree.join(file), "").unwrap();
        let error = check(tree, &hash, &[file.to_owned()]).unwrap_err();
        assert!(error.to_string().contains("anonymous fetch"));
    }
}
