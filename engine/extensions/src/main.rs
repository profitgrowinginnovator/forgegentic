use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;

wit_bindgen::generate!({path:"wit",world:"lifecycle",generate_all});
use exports::fastgentic::runtime::application::Guest;
use fastgentic::runtime::types::{Context, ErrorCode, Failure, StepResult};

struct Component;

mod validator;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    controls: Vec<String>,
}

fn failure(code: ErrorCode) -> StepResult {
    StepResult::Failed(Failure {
        code,
        retryable: false,
    })
}

fn valid(id: &str) -> bool {
    (1..=80).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn controls(bytes: &[u8]) -> Option<BTreeSet<String>> {
    if bytes.len() > 65536 {
        return None;
    }
    let plan: Plan = serde_json::from_slice(bytes).ok()?;
    let count = plan.controls.len();
    let ids: BTreeSet<_> = plan.controls.into_iter().collect();
    (ids.len() == count && count <= 256 && ids.iter().all(|id| valid(id))).then_some(ids)
}

impl Guest for Component {
    fn describe() -> Vec<u8> {
        let contract = if cfg!(feature = "validator") {
            "forgegentic.validator@1"
        } else if cfg!(feature = "reviewer") {
            "forgegentic.reviewer@1"
        } else if cfg!(feature = "checker") {
            "forgegentic.checker@1"
        } else {
            "forgegentic.collector@1"
        };
        json!({"contract":contract}).to_string().into_bytes()
    }
    fn export_definition() -> Vec<u8> {
        fastgentic::definition::data::get()
    }
    async fn step(context: Context, input: Vec<u8>, checkpoint: Option<Vec<u8>>) -> StepResult {
        if !cfg!(feature = "progress") && checkpoint.is_some() {
            return failure(ErrorCode::InvalidInput);
        }
        if cfg!(feature = "validator") {
            return StepResult::Completed(validator::evaluate(&input));
        }
        #[cfg(feature = "document")]
        let input = {
            use std::io::Read;
            if input.len() > 65536 {
                return failure(ErrorCode::InvalidInput);
            }
            let mut plan = Vec::new();
            if std::fs::File::open("/plan/plan.json")
                .and_then(|file| file.take(65537).read_to_end(&mut plan))
                .is_err()
            {
                return StepResult::Completed(br#"{"document_error":"denied"}"#.to_vec());
            }
            if plan != input {
                return StepResult::Completed(br#"{"document_error":"conflict"}"#.to_vec());
            }
            plan
        };
        let Some(ids) = controls(&input) else {
            return failure(ErrorCode::InvalidInput);
        };
        let digest = format!("{:x}", Sha256::digest(&input));
        if cfg!(feature = "progress") {
            let parsed = format!("parsed:{digest}");
            let checked = format!("checked:{digest}");
            match checkpoint.as_deref() {
                None => return StepResult::Runnable(parsed.into_bytes()),
                Some(bytes) if bytes == parsed.as_bytes() => (),
                Some(bytes) if bytes == checked.as_bytes() => (),
                _ => return failure(ErrorCode::InvalidInput),
            }
        }
        let definition = Self::export_definition();
        let Ok(app) = serde_json::from_slice::<serde_json::Value>(&definition) else {
            return failure(ErrorCode::Incompatible);
        };
        let Some(required) = app["capabilities"][&context.capability]["config"]["required"]
            .as_str()
            .filter(|s| valid(s))
        else {
            return failure(ErrorCode::Incompatible);
        };
        let mut output =
            json!({"plan_sha256":digest,"control":required,"present":ids.contains(required)});
        if cfg!(feature = "reviewer") {
            let result = fastgentic::runtime::host::dispatch(
                "invoke:checker".into(),
                "checker".into(),
                "forgegentic.checker@1".into(),
                input,
                // Retries of a stage replay its receipt. Finalization needs a fresh read.
                if cfg!(feature = "progress")
                    && checkpoint
                        .as_deref()
                        .is_some_and(|b| b.starts_with(b"checked:"))
                {
                    "recheck-plan".into()
                } else {
                    "check-plan".into()
                },
            )
            .await;
            let StepResult::Completed(bytes) = result else {
                return failure(ErrorCode::Unavailable);
            };
            // A completed read receipt avoids treating a deterministic refusal as an
            // unresolved external effect. Only the reviewer can issue a finding.
            if bytes == br#"{"document_error":"denied"}"# {
                return failure(ErrorCode::Denied);
            }
            if bytes == br#"{"document_error":"conflict"}"# {
                return failure(ErrorCode::Conflict);
            }
            #[cfg(feature = "probe-reviewer")]
            if let Ok(data) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                for key in ["write", "outside", "connect"] {
                    let Some(value) = data[key].as_bool() else {
                        return failure(ErrorCode::InvalidInput);
                    };
                    output[key] = json!(value);
                }
            }
            if serde_json::from_slice::<serde_json::Value>(&bytes)
                .ok()
                .as_ref()
                != Some(&output)
            {
                return failure(ErrorCode::Incompatible);
            }
            if cfg!(feature = "progress")
                && checkpoint
                    .as_deref()
                    .is_some_and(|b| b.starts_with(b"parsed:"))
            {
                let checkpoint = format!("checked:{digest}").into_bytes();
                if ids.contains("await-evidence") {
                    return StepResult::Waiting(fastgentic::runtime::types::WaitState {
                        checkpoint,
                        subscription: "evidence".into(),
                        deadline_unix_ms: None,
                    });
                }
                return StepResult::Runnable(checkpoint);
            }
            output["recommendation"] = json!(if ids.contains(required) {
                "retain"
            } else {
                "add"
            });
            if cfg!(feature = "guidance") && !ids.contains(required) {
                output["guidance"] = json!("Declare independent review before implementation.");
            }
        } else if cfg!(feature = "collector") {
            output["bytes"] = json!(input.len());
        }
        #[cfg(feature = "isolation-probe")]
        {
            let Some(port) = std::fs::read_to_string("/plan/test-port")
                .ok()
                .and_then(|s| s.parse::<u16>().ok())
            else {
                return failure(ErrorCode::InvalidInput);
            };
            output["write"] = json!(std::fs::write("/plan/test-write", b"probe").is_ok());
            output["outside"] = json!(std::fs::read("/outside/test-read").is_ok());
            output["connect"] =
                json!(std::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port)).is_ok());
        }
        StepResult::Completed(output.to_string().into_bytes())
    }
}
export!(Component);
fn main() {}

#[cfg(any(
    not(any(
        feature = "validator",
        feature = "checker",
        feature = "reviewer",
        feature = "collector"
    )),
    all(
        feature = "validator",
        any(feature = "checker", feature = "reviewer", feature = "collector")
    ),
    all(feature = "reviewer", feature = "checker"),
    all(feature = "reviewer", feature = "collector"),
    all(feature = "checker", feature = "collector")
))]
compile_error!("select exactly one lifecycle role");

#[test]
fn plan_input_is_bounded_and_unambiguous() {
    assert!(controls(br#"{"controls":["a","b"]}"#).is_some());
    for invalid in [
        r#"{"controls":["a","a"]}"#,
        r#"{"controls":[""]}"#,
        r#"{"controls":["a/b"]}"#,
        r#"{"controls":[],"actor":"reviewer"}"#,
        r#"{"controls":[],"controls":["x"]}"#,
    ] {
        assert!(controls(invalid.as_bytes()).is_none());
    }
    assert!(controls(&vec![b' '; 65537]).is_none());
}
