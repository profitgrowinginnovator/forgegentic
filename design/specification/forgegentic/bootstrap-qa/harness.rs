#![forbid(unsafe_code)]

#[cfg(not(any(spec_core, mandate_core)))]
compile_error!("select --cfg spec_core and/or --cfg mandate_core");

#[cfg(spec_core)]
#[path = "specification/mod.rs"]
mod specification;

#[cfg(mandate_core)]
#[path = "mandate/mod.rs"]
mod mandate;

#[cfg(spec_core)]
mod spec_tests {
    use super::specification::*;
    use std::path::Path;

    const VISION: &str = "---\n{\"schema_version\":1,\"id\":\"VIS-A\",\"type\":\"vision\",\"title\":\"Vision\",\"revision\":1,\"status\":\"proposed\"}\n---\n# Vision\n";

    fn artifact(id: &str, kind: &str, fields: &str) -> String {
        format!(
            "---\n{{\"schema_version\":1,\"id\":\"{id}\",\"type\":\"{kind}\",\"title\":\"{id}\",\"revision\":1,\"status\":\"proposed\"{fields}}}\n---\n# {id}\n"
        )
    }

    fn story(id: &str, prerequisites: &str, criteria: &str) -> String {
        artifact(
            id,
            "user_story",
            &format!(
                r#","parent":"EP-A","priority":"P0","depends_on":{prerequisites},"components":[],"acceptance_ids":{criteria}"#
            ),
        )
    }

    #[test]
    fn tc001_rename_and_exact_bytes() {
        let original = parse_artifact(Path::new("old.md"), VISION.as_bytes()).unwrap();
        let moved = parse_artifact(Path::new("new.md"), VISION.as_bytes()).unwrap();
        assert_eq!(original.id, "VIS-A");
        assert_eq!(moved.id, original.id);
        assert_eq!(moved.revision, 1);
        assert_eq!(moved.status, "proposed");
        assert_eq!(moved.body, "# Vision\n");
        assert_eq!(moved.path, Path::new("new.md"));
        assert_eq!(
            moved.sha256,
            "3fe41dfefe00ab9d5e60a04d6391da9ad7fa2e1686838e901db10712ec592519"
        );
        let changed = format!("{VISION}\n");
        assert_ne!(
            parse_artifact(Path::new("new.md"), changed.as_bytes())
                .unwrap()
                .sha256,
            moved.sha256
        );
    }

    #[test]
    fn tc001_invalid_input_diagnostics() {
        for (input, expected) in [
            (
                "---\n[]\n---\n# Array\n".into(),
                ErrorKind::MalformedFrontMatter,
            ),
            (
                VISION.replace("\n---\n#", "\n#"),
                ErrorKind::MalformedFrontMatter,
            ),
            (
                VISION.replace("\"revision\":1", "\"revision\":1,\"revision\":1"),
                ErrorKind::DuplicateKey,
            ),
            (
                VISION.replace(",\"revision\":1", ""),
                ErrorKind::InvalidMetadata,
            ),
            (
                VISION.replace("\"title\"", "\"unknown\""),
                ErrorKind::InvalidMetadata,
            ),
            (
                VISION.replace("\"schema_version\":1", "\"schema_version\":2"),
                ErrorKind::InvalidMetadata,
            ),
        ] {
            let error = parse_artifact(Path::new("invalid.md"), input.as_bytes()).unwrap_err();
            assert_eq!(error.kind, expected);
            assert_eq!(error.path, Path::new("invalid.md"));
        }
        for path in ["../escape.md", "/escape.md"] {
            let error = parse_artifact(Path::new(path), VISION.as_bytes()).unwrap_err();
            assert_eq!(error.kind, ErrorKind::UnsafePath);
            assert_eq!(error.path, Path::new(path));
        }
    }

    #[test]
    fn tc001_rejected_rebuild_preserves_previous_graph() {
        let mut index = Graph::build(&[(Path::new("first.md"), VISION.as_bytes())]).unwrap();
        let before = index.ids();
        let error = index
            .replace(&[
                (Path::new("first.md"), VISION.as_bytes()),
                (Path::new("second.md"), VISION.as_bytes()),
            ])
            .unwrap_err();
        assert_eq!(error.kind, ErrorKind::DuplicateId);
        assert_eq!(error.path, Path::new("second.md"));
        assert_eq!(index.ids(), before);
        assert_eq!(index.ids(), ["VIS-A"]);
    }

    fn graph(a_deps: &str, b_deps: &str, b_changed: bool) -> Result<Graph, Diagnostic> {
        let epic = artifact("EP-A", "epic", r#","parent":"VIS-A","priority":"P0""#);
        let a = story("US-A", a_deps, r#"["AC-A"]"#);
        let mut b = story("US-B", b_deps, "[]");
        if b_changed {
            b.push_str("Changed prerequisite.\n");
        }
        let c = story("US-C", "[]", "[]");
        let test = artifact(
            "TC-A",
            "test_case",
            r#","verifies":["US-A"],"criteria":["AC-A"],"components":[]"#,
        );
        Graph::build(&[
            (Path::new("vision.md"), VISION.as_bytes()),
            (Path::new("epic.md"), epic.as_bytes()),
            (Path::new("a.md"), a.as_bytes()),
            (Path::new("b.md"), b.as_bytes()),
            (Path::new("c.md"), c.as_bytes()),
            (Path::new("test.md"), test.as_bytes()),
        ])
    }

    #[test]
    fn tc002_impact_follows_inverse_dependencies_and_test_edges() {
        let before = graph(r#"["US-B"]"#, "[]", false).unwrap();
        let after = graph(r#"["US-B"]"#, "[]", true).unwrap();
        assert_eq!(
            before.ids(),
            ["EP-A", "TC-A", "US-A", "US-B", "US-C", "VIS-A"]
        );
        assert!(before.impact(&before).is_empty());
        let impact = after.impact(&before);
        assert_eq!(
            impact
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            ["TC-A", "US-A", "US-B"]
        );
        for (item, path) in impact.iter().zip([
            vec!["US-B", "US-A", "TC-A"],
            vec!["US-B", "US-A"],
            vec!["US-B"],
        ]) {
            assert_eq!(item.reason_path, path);
            assert_eq!(item.level, ImpactLevel::Required);
        }
    }

    #[test]
    fn tc002_reject_invalid_graphs() {
        for (a, b, kind) in [
            (r#"["US-MISSING"]"#, "[]", ErrorKind::MissingTarget),
            (r#"["VIS-A"]"#, "[]", ErrorKind::InvalidEdge),
            (r#"["US-A"]"#, "[]", ErrorKind::DependencyCycle),
            (r#"["US-B"]"#, r#"["US-A"]"#, ErrorKind::DependencyCycle),
            (r#"["US-B","US-B"]"#, "[]", ErrorKind::InvalidMetadata),
        ] {
            let error = graph(a, b, false).unwrap_err();
            assert_eq!(error.kind, kind);
            assert!(
                error.path == Path::new("a.md")
                    || (kind == ErrorKind::DependencyCycle && error.path == Path::new("b.md"))
            );
        }
    }
}

#[cfg(mandate_core)]
mod mandate_tests {
    use super::mandate::*;

    const BASELINE: &str = "cf5f8159600961b9501e5119e30b0e0b3c48639a920a25ff83c1a5003a0b093b";

    fn request() -> Request {
        Request {
            repository: "owner/repo".into(),
            baseline: BASELINE.into(),
            stable_sha256: "b".repeat(64),
            spec_sha256: "c".repeat(64),
            spec_revision: 1,
            package: "WP-002".into(),
            destination: "refs/heads/redesign/next".into(),
            paths: vec!["engine/src/specification/mod.rs".into()],
            verifier_sha256: "d".repeat(64),
            budget: Budget {
                workers: 2,
                attempts: 2,
                attempt_seconds: 1800,
                worker_seconds: 7200,
            },
        }
    }

    fn receipt() -> Mandate {
        Mandate {
            scope: request(),
            expires_at: 2_000,
            revoked: false,
        }
    }

    #[test]
    fn tc013_valid_and_missing_authority() {
        assert_eq!(admit(Some(&receipt()), &request(), 1_999), Ok(()));
        assert_eq!(admit(None, &request(), 1_999), Err(Refusal::Missing));
    }

    #[test]
    fn tc013_full_baseline_identity() {
        let approved = receipt();
        let mut input = request();
        assert_eq!(admit(Some(&approved), &input, 1_999), Ok(()));

        input.baseline.truncate(40);
        assert_eq!(admit(Some(&approved), &input, 1_999), Err(Refusal::Baseline));

        input.baseline = format!("{}0", &BASELINE[..63]);
        assert_eq!(admit(Some(&approved), &input, 1_999), Err(Refusal::Baseline));
    }

    #[test]
    fn tc013_expiry_and_revocation() {
        for now in [2_000, 2_001] {
            assert_eq!(
                admit(Some(&receipt()), &request(), now),
                Err(Refusal::Expired)
            );
        }
        let mut revoked = receipt();
        revoked.revoked = true;
        assert_eq!(
            admit(Some(&revoked), &request(), 1_999),
            Err(Refusal::Revoked)
        );
    }

    #[test]
    fn tc013_refuses_mismatches() {
        type Mutation = (fn(&mut Request), Refusal);
        let mutations: [Mutation; 14] = [
            (|r| r.repository = "other/repo".into(), Refusal::Repository),
            (|r| r.baseline = "e".repeat(40), Refusal::Baseline),
            (|r| r.stable_sha256 = "e".repeat(64), Refusal::Baseline),
            (|r| r.spec_sha256 = "e".repeat(64), Refusal::Specification),
            (|r| r.spec_revision += 1, Refusal::Specification),
            (|r| r.package = "WP-003".into(), Refusal::Package),
            (
                |r| r.destination = "refs/heads/master".into(),
                Refusal::Destination,
            ),
            (|r| r.paths.push("engine/src/lib.rs".into()), Refusal::Scope),
            (
                |r| r.paths[0] = "engine/src/specification/../lib.rs".into(),
                Refusal::Scope,
            ),
            (|r| r.verifier_sha256 = "e".repeat(64), Refusal::Verifier),
            (|r| r.budget.workers += 1, Refusal::Budget),
            (|r| r.budget.attempts += 1, Refusal::Budget),
            (|r| r.budget.attempt_seconds += 1, Refusal::Budget),
            (|r| r.budget.worker_seconds += 1, Refusal::Budget),
        ];
        for (mutate, expected) in mutations {
            let mut input = request();
            mutate(&mut input);
            assert_eq!(
                admit(Some(&receipt()), &input, 1_999),
                Err(expected),
                "{input:?}"
            );
        }
    }
}
