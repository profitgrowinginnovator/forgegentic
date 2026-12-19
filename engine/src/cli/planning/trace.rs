use anyhow::{Result, ensure};
use forgegentic::valid_id;
use serde::Deserialize;

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Identity {
    story: String,
    criterion: String,
    test: String,
    spec_sha256: String,
    spec_revision: std::num::NonZeroU64,
    candidate: String,
    harness_sha256: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Evidence {
    #[serde(flatten)]
    identity: Identity,
    result: String,
}

impl Identity {
    fn validate(&self) -> Result<()> {
        ensure!(
            valid_id(&self.story) && valid_id(&self.criterion) && valid_id(&self.test),
            "invalid trace identifier"
        );
        for hash in [&self.spec_sha256, &self.harness_sha256, &self.candidate] {
            ensure!(
                hash.len() == 64 && hash.bytes().all(|b| matches!(b,b'0'..=b'9'|b'a'..=b'f')),
                "expected full SHA-256"
            );
        }
        Ok(())
    }
}

pub(super) fn check(expected: &[u8], evidence: &[u8]) -> Result<&'static str> {
    ensure!(
        expected.trim_ascii_start().starts_with(b"{"),
        "expected identity object"
    );
    let expected: Identity = serde_json::from_slice(expected)?;
    expected.validate()?;
    let Some(record) = serde_json::from_slice::<Option<Evidence>>(evidence)? else {
        return Ok("unverified");
    };
    record.identity.validate()?;
    let status = match record.result.as_str() {
        "passed" => "passed",
        "failed" => "failed",
        _ => anyhow::bail!("invalid result"),
    };
    if expected != record.identity {
        return Ok("stale");
    }
    Ok(status)
}

#[test]
fn exact_identity() {
    use serde_json::json;
    let hash = "a".repeat(64);
    let mut record = json!({"story":"US-003","criterion":"AC-003-01","test":"TC-003","spec_sha256":hash,"spec_revision":1,"candidate":hash,"harness_sha256":hash});
    let expected = record.to_string();
    let evaluate = |v: &serde_json::Value| check(expected.as_bytes(), v.to_string().as_bytes());
    assert_eq!(evaluate(&json!(null)).unwrap(), "unverified");
    assert!(evaluate(&record).is_err());
    record["result"] = json!("passed");
    assert_eq!(evaluate(&record).unwrap(), "passed");
    record["result"] = json!("failed");
    assert_eq!(evaluate(&record).unwrap(), "failed");
    record["spec_revision"] = json!(2);
    assert_eq!(evaluate(&record).unwrap(), "stale");
    record["spec_revision"] = json!(0);
    assert!(evaluate(&record).is_err());
}
