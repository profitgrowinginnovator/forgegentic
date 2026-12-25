//! Local owner policy must remain restrictive even without a working deployment.
use sha2::{Digest, Sha256};
use std::{fs, os::unix::fs::PermissionsExt, process::Command};

#[test]
fn disabling_a_broken_profile_requires_current_owner_and_cannot_be_replayed() {
    let temp = tempfile::tempdir().unwrap();
    let base = temp.path().canonicalize().unwrap();
    let repo = base.join("checkout");
    fs::create_dir(&repo).unwrap();
    let project = format!("{:x}", Sha256::digest(repo.as_os_str().as_encoded_bytes()));
    let dir = base
        .join("installed/local-studio")
        .join(project)
        .join("extensions");
    fs::create_dir_all(&dir).unwrap();
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
    let invoke = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_forgegentic"))
            .current_dir(&base)
            .env("FORGEGENTIC_HOME", &base)
            .args(args)
            .output()
            .unwrap()
    };
    let keygen = |args: &[&str]| {
        assert!(
            Command::new("/usr/bin/ssh-keygen")
                .current_dir(&base)
                .args(args)
                .output()
                .unwrap()
                .status
                .success()
        );
    };
    for name in ["owner", "requester"] {
        keygen(&["-q", "-t", "ed25519", "-N", "", "-f", name]);
    }
    fs::copy(base.join("owner.pub"), dir.join("owner.pub")).unwrap();
    let sign = |name: &str, who: &str| {
        let data = invoke(&["extension-request", "checkout", "disable"]);
        assert!(data.status.success());
        fs::write(base.join(name), data.stdout).unwrap();
        keygen(&[
            "-Y",
            "sign",
            "-f",
            who,
            "-n",
            "forgegentic-extension-v1",
            name,
        ]);
    };
    let apply = |name: &str| invoke(&["extension-apply", "checkout", name, &format!("{name}.sig")]);
    sign("wrong", "requester");
    assert!(!apply("wrong").status.success());
    assert!(!dir.join("authorization.json").exists());
    sign("a", "owner");
    let receipt = apply("a");
    assert!(receipt.status.success());
    assert_eq!(apply("a").stdout, receipt.stdout);
    sign("b", "owner");
    assert!(apply("b").status.success());
    let active = dir.join("authorization.json");
    let snapshot = fs::read(&active).unwrap();
    assert!(!apply("a").status.success());
    fs::write(dir.join("owner.pub.revoked"), "revoked").unwrap();
    assert!(!apply("b").status.success());
    assert_eq!(fs::read(active).unwrap(), snapshot);
}
