//! Coordinator-only adapter. Compile against the separately provisioned Fastgentic host.
//! No event delivery operation or caller-supplied principal is accepted.
use fastgentic_host::{HostOperation as Op, ResidentHost};
use serde_json::Value;
use std::{env, fs, path::Path};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args_os().collect();
    if args.len() != 3 {
        return Err("expected deployment and mission input".into());
    }
    let input = fs::read(&args[2])?;
    if input.len() > 16384 {
        return Err("oversize mission".into());
    }
    let data: Value = serde_json::from_slice(&input)?;
    let key = data["request_id"].as_str().ok_or("missing mission key")?;
    let host = ResidentHost::load(Path::new(&args[1])).await?;
    let mut op = Op::Run {
        route: "submit".into(),
        contract: "forgegentic.submit@1".into(),
        input,
        idempotency_key: Some(key.into()),
    };
    for _ in 0..8 {
        let receipt: Value = serde_json::from_slice(&host.dispatch("caller", op).await?)?;
        if receipt["status"] != "runnable" {
            println!("{receipt}");
            return Ok(());
        }
        op = Op::Resume {
            execution: receipt["execution"]
                .as_str()
                .ok_or("missing execution")?
                .into(),
            expected_revision: Some(receipt["revision"].as_u64().ok_or("missing revision")?),
        };
    }
    Err("mission transition limit".into())
}
