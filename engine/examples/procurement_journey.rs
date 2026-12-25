//! Development acceptance journey for the local Procurement Review solution.
//! The operator selects the host and controls the synthetic identity profiles.
//! The durable execution and transaction journal are both owned by Fastgentic.
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdout, Command, Stdio},
};

struct Trial {
    host: Child,
    output: BufReader<ChildStdout>,
    plans: Value,
}
impl Drop for Trial {
    fn drop(&mut self) {
        drop(self.host.stdin.take());
        let _ = self.host.wait();
    }
}
impl Trial {
    fn call(&mut self, op: &str, who: &str, data: &Value) -> Result<Value> {
        let request = json!([op, who, data]);
        writeln!(
            self.host.stdin.as_mut().context("closed host")?,
            "{request}"
        )?;
        let mut line = String::new();
        self.output.read_line(&mut line)?;
        let response: Value = serde_json::from_str(&line)?;
        println!(
            "{}",
            json!({"operation":op,"principal":who,"response":response})
        );
        response
            .get("output")
            .cloned()
            .with_context(|| format!("{op} failed: {response}"))
    }
    fn records(&mut self, who: &str, plan: &str, args: Value) -> Result<Value> {
        self.call(
            "records",
            who,
            &json!({"records":self.plans[plan],"arguments":args}),
        )
    }
    fn advance(&mut self, mut r: Value) -> Result<Value> {
        for _ in 0..10 {
            if r["status"] != "runnable" {
                break;
            }
            let next = self.call("resume", "caller", &r)?;
            ensure!(
                next["execution"] == r["execution"]
                    && next["revision"].as_u64() > r["revision"].as_u64(),
                "stalled execution"
            );
            r = next;
        }
        Ok(r)
    }
    fn journey(&mut self, input: &Value, phase: &str) -> Result<()> {
        let id = input["request_id"].as_str().context("request ID")?;
        let amount = input["amount"]
            .as_u64()
            .context("nonnegative integer amount")?;
        let advice: Value = serde_json::from_slice(&fs::read(format!("model-{amount}.json"))?)?;
        ensure!(
            advice["amount"] == amount
                && advice["advisory"] == true
                && advice["reply"]["kind"] == "completed",
            "missing advisory evidence"
        );
        let rationale = advice["reply"]["result"]["text"]
            .as_str()
            .filter(|s| !s.trim().is_empty() && s.len() <= 512)
            .context("empty rationale")?;
        println!("{}", json!({"input":input,"advisory":advice}));
        let first = self.call("submit", "caller", input)?;
        let mut receipt = self.advance(first)?;
        let repeat = self.call("submit", "caller", input)?;
        ensure!(repeat == receipt, "submission replay changed receipt");
        let read = json!({"case_id":"order","id":id});
        let high = amount >= 100000;
        let finish = phase != "submit";
        if !finish {
            if high {
                ensure!(
                    receipt["status"] == "waiting" && receipt["subscription"] == "review",
                    "missing independent review"
                );
            } else {
                let out = result(&receipt, input)?;
                ensure!(out["review"] == "automatic", "unexpected automatic result");
            }
            let args = json!({"case_id":"order","key":id,"request_id":format!("submit-{id}"),"pence":amount,"state":if high{"pending"}else{"completed"},"note":rationale});
            for _ in 0..2 {
                ensure!(
                    self.records(
                        "caller",
                        if high { "submit" } else { "automatic" },
                        args.clone()
                    )?["committed"]
                        == true
                );
            }
        }
        let stored = self.records("caller", "read", read.clone())?;
        let initial = json!({"rev":1,"pence":amount,"state":if high{"pending"}else{"completed"},"note":rationale});
        if !finish || !high {
            ensure!(stored == initial, "record mismatch");
            return Ok(());
        }
        // The test harness supplies a human response only for an outstanding task.
        // A terminal execution is the authority for recovering an interrupted write.
        let (choice, status, note) = if amount == 100000 {
            ("approve", "approved", "Budget confirmed")
        } else {
            ("reject", "rejected", "Insufficient budget")
        };
        if receipt["status"] == "waiting" {
            ensure!(
                receipt["subscription"] == "review" && stored == initial,
                "unexpected pending task or business state"
            );
            let event = json!({"execution":receipt["execution"],"revision":receipt["revision"],"event_id":format!("review-{id}"),"payload":{"choice":choice,"note":note}});
            let delivery = self.call("deliver", "reviewer", &event)?;
            ensure!(
                delivery["execution"] == receipt["execution"]
                    && self.call("deliver", "reviewer", &event)? == delivery,
                "delivery replay changed receipt"
            );
            receipt = self.advance(delivery)?;
        }
        let decision = result(&receipt, input)?;
        ensure!(decision["review"] == choice && decision["note"] == note);
        let target = json!({"rev":2,"state":status,"pence":amount,"note":note});
        if !needs_write(&stored, &initial, &target)? {
            println!("{}", json!({"reconciled":id,"action":"already committed"}));
            return Ok(());
        }
        if phase == "interrupt" && amount == 100001 {
            println!(
                "{}",
                json!({"interrupted":id,"execution":receipt["execution"],"after":"decision","before":"business write"})
            );
            std::io::stdout().flush()?;
            std::process::exit(75);
        }
        let args = json!({"case_id":"order","key":id,"request_id":format!("resolve-{id}"),"pence":amount,"rev":stored["rev"],"state":status,"note":decision["note"]});
        for _ in 0..2 {
            ensure!(self.records("reviewer", "decide", args.clone())?["committed"] == true);
        }
        ensure!(
            self.records("caller", "read", read)?
                == json!({"rev":2,"state":status,"pence":amount,"note":note})
        );
        ensure!(
            self.call("submit", "caller", input)? == receipt,
            "terminal replay mismatch"
        );
        Ok(())
    }
}
fn needs_write(stored: &Value, initial: &Value, target: &Value) -> Result<bool> {
    if stored == target {
        return Ok(false);
    }
    ensure!(
        stored == initial,
        "decision conflicts with persisted business record"
    );
    Ok(true)
}

fn result(receipt: &Value, input: &Value) -> Result<Value> {
    ensure!(receipt["status"] == "completed" && receipt.get("failure") == Some(&Value::Null));
    let out: Value =
        serde_json::from_str(receipt["output_json"].as_str().context("missing result")?)?;
    ensure!(out["request_id"] == input["request_id"] && out["amount"] == input["amount"]);
    Ok(out)
}
fn main() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let adapter = args.next().context("trusted trial_host path")?;
    let phase = args.next().context("submit or decide")?;
    ensure!(matches!(phase.as_str(), "submit" | "decide" | "interrupt"));
    let inputs: Vec<Value> = serde_json::from_slice(&fs::read("inputs.json")?)?;
    ensure!(inputs.iter().map(|v| v["amount"].as_u64()).eq([
        Some(99999),
        Some(100000),
        Some(100001)
    ]));
    let mut host = Command::new(adapter)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let output = BufReader::new(host.stdout.take().context("missing host output")?);
    let mut trial = Trial {
        host,
        output,
        plans: serde_json::from_slice(&fs::read("plans.json")?)?,
    };
    if phase == "submit" {
        trial.records("setup", "migrate", json!({}))?;
    }
    for input in inputs {
        trial.journey(&input, &phase)?;
    }
    println!("{}", json!({"phase":phase,"verified":3}));
    Ok(())
}

#[test]
fn recover_only_the_missing_effect() {
    let initial = json!({"state":"pending","rev":1,"pence":100000,"note":"policy"});
    let target = json!({"state":"approved","rev":2,"pence":100000,"note":"reviewed"});
    assert!(needs_write(&initial, &initial, &target).unwrap());
    assert!(!needs_write(&target, &initial, &target).unwrap());
    for (key, value) in [
        ("rev", json!(3)),
        ("pence", json!(1)),
        ("note", json!("changed")),
        ("state", json!("rejected")),
    ] {
        let mut conflict = target.clone();
        conflict[key] = value;
        assert!(needs_write(&conflict, &initial, &target).is_err());
    }
}
