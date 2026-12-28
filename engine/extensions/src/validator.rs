// The host provides expected digests independently from the proposed results.
// A verdict checks the evidence manifest only. It never grants approval.
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    package: String,
    revision: String,
    acceptance: String,
    expected: BTreeMap<String, String>,
    results: Vec<Row>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Row {
    id: String,
    status: String,
    evidence: String,
}
fn digest(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|c| c.is_ascii_digit() || matches!(c, b'a'..=b'f'))
}
fn valid(mut input: Input) -> bool {
    if !digest(&input.acceptance)
        || !matches!(input.revision.len(), 40 | 64)
        || !input
            .revision
            .bytes()
            .all(|c| c.is_ascii_digit() || matches!(c, b'a'..=b'f'))
        || input.package.trim().is_empty()
        || input.expected.is_empty()
        || input.expected.len() != input.results.len()
        || input.expected.keys().any(|id| id.trim().is_empty())
    {
        return false;
    }
    for row in input.results {
        if row.status != "PASS" || !digest(&row.evidence) {
            return false;
        }
        let Ok(bytes) = serde_json::to_vec(&(
            &input.package,
            &input.revision,
            &input.acceptance,
            &row.id,
            &row.evidence,
        )) else {
            return false;
        };
        let observed = format!("{:x}", Sha256::digest(bytes));
        if input.expected.remove(&row.id) != Some(observed) {
            return false;
        }
    }
    input.expected.is_empty()
}
pub fn evaluate(bytes: &[u8]) -> Vec<u8> {
    if bytes.len() <= 65536 && serde_json::from_slice(bytes).is_ok_and(valid) {
        br#"{"status":"PASS"}"#.to_vec()
    } else {
        br#"{"status":"FAIL"}"#.to_vec()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn rejects_omissions_duplicates_failed_runs_and_changes_of_subject() {
        let mut input = json!({"package":"inventory","revision":"a".repeat(40),"acceptance":"b".repeat(64),"expected":{},"results":[]});
        for n in 1..=3 {
            let id = format!("stock-{n}");
            let evidence = format!("{n:064x}");
            let bytes =
                serde_json::to_vec(&("inventory", "a".repeat(40), "b".repeat(64), &id, &evidence))
                    .unwrap();
            input["expected"][&id] = json!(format!("{:x}", Sha256::digest(bytes)));
            input["results"]
                .as_array_mut()
                .unwrap()
                .push(json!({"id":id,"evidence":evidence,"status":"PASS"}));
        }
        let check = |v: &serde_json::Value| evaluate(&serde_json::to_vec(v).unwrap());
        assert_eq!(check(&input), br#"{"status":"PASS"}"#);
        for change in 0..6 {
            let mut v = input.clone();
            match change {
                0 => {
                    v["results"].as_array_mut().unwrap().pop();
                }
                1 => v["results"][0] = v["results"][1].clone(),
                2 => v["results"][0]["status"] = json!("BLOCKED"),
                3 => v["revision"] = json!("c".repeat(40)),
                4 => v["acceptance"] = json!("d".repeat(64)),
                _ => v["results"][0]["evidence"] = json!("e".repeat(64)),
            }
            assert_eq!(check(&v), br#"{"status":"FAIL"}"#);
        }
    }
}
