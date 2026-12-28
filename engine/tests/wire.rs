use serde_json::{Value, json};
use std::{
    io::Write,
    process::{Command, Stdio},
};

fn cli(input: &[u8], code: i32) -> (Value, Vec<u8>) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_forgegentic"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(input).unwrap();
    let result = child.wait_with_output().unwrap();
    assert_eq!(result.status.code(), Some(code));
    assert_eq!(
        result.stdout.iter().filter(|byte| **byte == b'\n').count(),
        1
    );
    assert_eq!(result.stdout.last(), Some(&b'\n'));
    (
        serde_json::from_slice(&result.stdout).unwrap(),
        result.stdout,
    )
}

#[test]
fn all_shared_cases_match_library_and_actual_cli() {
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("../../contracts/v1/cases.json")).unwrap();
    for case in cases {
        let request = &case["request"];
        let expected = &case["response"];
        let bytes = serde_json::to_vec(request).unwrap();
        let code = case["exitCode"].as_i64().unwrap() as i32;
        let (response, stdout) = cli(&bytes, code);
        assert_eq!(&response, expected, "{}", case["name"]);
        assert_eq!(&forgegentic::evaluate(request), expected);
        assert_eq!(cli(&bytes, code).1, stdout);
    }
}

#[test]
fn invalid_wire_and_validation_order() {
    let cases: &[(&[u8], &str)] = &[
        (b"{", "INVALID_JSON"),
        (b"{} {}", "INVALID_JSON"),
        (b"\"\xff\"", "INVALID_JSON"),
        (br#"{"a":{"id":1,"\u0069d":2}}"#, "INVALID_REQUEST"),
        (br#"{"a":[{"id":1,"id":2}]}"#, "INVALID_REQUEST"),
        (br#"{"id":1,"id":2} trailing"#, "INVALID_JSON"),
        (br#"{"version":1,"workflow":{"steps":[]},"decisions":{},"extra":1}"#, "INVALID_REQUEST"),
        (br#"{"version":1,"workflow":{"steps":[{"id":"a","kind":"task","dependsOn":["b"]}]},"decisions":{"a":9}}"#, "INVALID_WORKFLOW"),
        (br#"{"version":1,"workflow":{"steps":[{"id":"a","kind":"task","dependsOn":["a","a"]}]},"decisions":{}}"#, "INVALID_WORKFLOW"),
        (br#"{"version":1,"workflow":{"steps":[{"id":"a","kind":"task","dependsOn":[]}]},"decisions":{"a":"approve"}}"#, "INVALID_DECISION"),
        (br#"{"version":1.00000000000000001,"workflow":{"steps":[{"id":"a","kind":"task","dependsOn":[]}]},"decisions":{}}"#, "INVALID_REQUEST"),
    ];
    for (input, error) in cases {
        assert_eq!(cli(input, 2).0, json!({"version":1,"error":{"code":error}}));
    }
}

#[test]
fn equivalent_numeric_version_and_special_step_ids() {
    let input = br#"{"version":0.10e+1,"workflow":{"steps":[{"id":"__proto__","kind":"approval","dependsOn":[]}]},"decisions":{"__proto__":"approve"}}"#;
    assert_eq!(cli(input, 0).0["status"], "completed");
}

#[test]
fn acceptance_command_reads_only_the_selected_studio_store() {
    let home = tempfile::tempdir().unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_forgegentic"))
        .args(["acceptance", "list"])
        .env("FORGEGENTIC_HOME", home.path())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(String::from_utf8(output.stdout).unwrap().trim(), "[]");
}

#[test]
fn acceptance_tools_forward_three_operands_to_studio() {
    let home = tempfile::tempdir().unwrap();
    for (action, reason) in [
        ("collect-r1", "Use collect-r1"),
        ("prepare-sdk", "subject.json"),
    ] {
        let result = Command::new(env!("CARGO_BIN_EXE_forgegentic"))
            .args(["acceptance", action, "input", "host", "output"])
            .env("FORGEGENTIC_HOME", home.path())
            .output()
            .unwrap();
        let error = String::from_utf8_lossy(&result.stderr);
        assert!(
            !result.status.success() && error.contains(reason),
            "{error}"
        );
    }
}
