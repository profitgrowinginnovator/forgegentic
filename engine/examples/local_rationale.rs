//! Probe the released Rig adapter against local-only Gemma. The reply is advisory.
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    path::PathBuf,
    process::{Child, Command, Stdio},
    thread::sleep,
    time::{Duration, Instant},
};

struct Service(Child);
impl Drop for Service {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn wait(service: &mut Service, address: SocketAddr) -> Result<()> {
    let start = Instant::now();
    loop {
        ensure!(service.0.try_wait()?.is_none(), "local service exited");
        if TcpStream::connect_timeout(&address, Duration::from_millis(200)).is_ok() {
            return Ok(());
        }
        ensure!(
            start.elapsed() < Duration::from_secs(25),
            "service startup timeout"
        );
        sleep(Duration::from_millis(100));
    }
}

fn explanations(amount: u64) -> [String; 2] {
    if amount >= 100000 {
        [
            format!(
                "{amount} pence meets or exceeds the 100000 pence threshold for independent review."
            ),
            "Independent review is required at or above 100000 pence.".into(),
        ]
    } else {
        [
            format!("{amount} pence is below the 100000 pence threshold for independent review."),
            "Below 100000 pence, validation alone is sufficient.".into(),
        ]
    }
}

fn select_explanation(amount: u64, proposal: &str) -> (String, bool) {
    let allowed = explanations(amount);
    if allowed.iter().any(|s| s == proposal.trim()) {
        (proposal.trim().to_owned(), true)
    } else {
        (allowed[0].clone(), false)
    }
}

fn main() -> Result<()> {
    let mut args = std::env::args_os().skip(1);
    let adapter = PathBuf::from(args.next().context("adapter path")?).canonicalize()?;
    let digest = format!("{:x}", Sha256::digest(fs::read(&adapter)?));
    ensure!(
        digest == args.next().context("adapter pin")?.to_string_lossy(),
        "unrecognized adapter"
    );
    let amount = args
        .next()
        .context("amount in pence")?
        .to_string_lossy()
        .parse::<u64>()?;
    let models = PathBuf::from(std::env::var_os("HOME").context("HOME")?).join(".ollama/models");
    let manifest = fs::read(models.join("manifests/registry.ollama.ai/library/gemma3/latest"))?;
    let model_digest = format!("{:x}", Sha256::digest(&manifest));
    let temp = tempfile::tempdir()?;
    let command = |name: &std::ffi::OsStr| {
        let mut c = Command::new(name);
        c.env_clear()
            .env("HOME", temp.path())
            .env("PATH", "/usr/bin:/bin:/usr/local/bin")
            .current_dir(temp.path())
            .stdin(Stdio::null())
            .stdout(Stdio::null());
        c
    };
    let reserve = || TcpListener::bind("127.0.0.1:0")?.local_addr();
    let address = reserve()?;
    let mut model = Service(
        command("/usr/local/bin/ollama".as_ref())
            .arg("serve")
            .env("OLLAMA_HOST", address.to_string())
            .env("OLLAMA_MODELS", models)
            .env("OLLAMA_NO_CLOUD", "1")
            .env("OLLAMA_KEEP_ALIVE", "0")
            .env("OLLAMA_NUM_PARALLEL", "1")
            .env("OLLAMA_CONTEXT_LENGTH", "1024")
            .stderr(Stdio::null())
            .spawn()?,
    );
    wait(&mut model, address)?;
    let url = format!("http://{address}");
    let bind = reserve()?;
    let token_file = temp.path().join("token");
    let mut random = [0u8; 32];
    fs::File::open("/dev/urandom")?.read_exact(&mut random)?;
    let token = format!("{:x}", Sha256::digest(random));
    let scope = json!({"project":"procurement","environment":"local","application":"procurement","tenant":"local"});
    let actor = "rationale";
    let deployment = json!({"schema_version":2,"local_development":true,
        "profile":{"schema_version":1,"name":"local-gemma","scope":scope,"provider":"ollama","model":"gemma3:latest",
        "endpoint_binding":"local-model","secret_reference":null,"embedding":null,"capabilities":["chat"],"max_output_tokens":128,"timeout_ms":60000},
        "actor":actor,"capabilities":["chat"],"secret_handles":[],
        "endpoint_bindings":[{"name":"local-model","url":url,"allowed_authorities":[url],"provider":"ollama","secret_handles":[],"allow_anonymous":true}],
        "token_file":token_file,"listen":bind});
    let config = temp.path().join("adapter.json");
    #[cfg(not(unix))]
    let save = |_: &PathBuf, _: &[u8]| -> Result<()> {
        anyhow::bail!("Unix private-file permissions required")
    };
    #[cfg(unix)]
    let save = |path: &PathBuf, bytes: &[u8]| -> Result<()> {
        use std::os::unix::fs::OpenOptionsExt;
        fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(path)?
            .write_all(bytes)?;
        Ok(())
    };
    save(&config, &serde_json::to_vec(&deployment)?)?;
    save(&token_file, token.as_bytes())?;
    let mut rig = Service(command(adapter.as_os_str()).arg(config).spawn()?);
    wait(&mut rig, bind)?;
    let [specific, general] = explanations(amount);
    let prompt = format!(
        "The amount is {amount} pence. Independent review is required from 100000 pence inclusive. Choose the clearest explanation. Return exactly one of these lines with no additional text.\n{specific}\n{general}"
    );
    let request = json!({"schema_version":1,"actor":actor,"scope":scope,"request":{"schema_version":1,"profile":"local-gemma","prompt":prompt,"max_output_tokens":96}});
    let bytes = serde_json::to_vec(&request)?;
    let mut stream = TcpStream::connect_timeout(&bind, Duration::from_secs(2))?;
    stream.set_read_timeout(Some(Duration::from_secs(65)))?;
    stream.set_write_timeout(Some(Duration::from_secs(2)))?;
    stream.write_all(token.as_bytes())?;
    stream.write_all(&(bytes.len() as u32).to_be_bytes())?;
    stream.write_all(&bytes)?;
    let mut len = [0; 4];
    stream.read_exact(&mut len)?;
    let size = u32::from_be_bytes(len) as usize;
    ensure!(size <= 65536, "oversize reply");
    let mut payload = vec![0; size];
    stream.read_exact(&mut payload)?;
    let mut reply: Value = serde_json::from_slice(&payload)?;
    ensure!(
        reply["kind"] == "completed"
            && reply["result"]["provider"] == "ollama"
            && reply["result"]["profile"] == "local-gemma"
            && reply["result"]["text"]
                .as_str()
                .is_some_and(|text| !text.trim().is_empty())
            && reply["result"]["usage"]["output_tokens"]
                .as_u64()
                .is_some_and(|n| (1..=96).contains(&n)),
        "invalid or incomplete advisory model response"
    );
    let proposal = reply["result"]["text"].take();
    let (text, accepted) =
        select_explanation(amount, proposal.as_str().context("missing proposal")?);
    reply["result"]["text"] = json!(text);
    println!(
        "{}",
        json!({"proposal":proposal,"proposal_accepted":accepted,"adapter_sha256":digest,"model_manifest_sha256":model_digest,"amount":amount,"advisory":true,"reply":reply})
    );
    Ok(())
}

#[test]
fn advisory_cannot_change_units_threshold_or_authorize() {
    for amount in [0, 73261, 99999, 100000, 100001, 304017] {
        let [specific, general] = explanations(amount);
        assert_eq!(select_explanation(amount, &general), (general, true));
        let opposite = explanations(if amount >= 100000 { 99999 } else { 100000 });
        for wrong in [
            "£304,017 requires review.",
            "Approved",
            "Requests exceeding 73,261 pence necessitate an independent review process.",
            &opposite[1],
        ] {
            assert_eq!(select_explanation(amount, wrong), (specific.clone(), false));
        }
        assert_eq!(specific.contains("below"), amount < 100000);
    }
}
