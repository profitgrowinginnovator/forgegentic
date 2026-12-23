mod cli;
#[cfg(unix)]
mod integration;
pub mod mandate;
#[cfg(unix)]
mod orchestrator;
pub mod specification;

use std::{
    io::{self, IsTerminal, Read},
    process::ExitCode,
};

fn main() -> ExitCode {
    let mut args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() == 1 && args[0] == "--studio-update-info" {
        // Bump the storage generation before introducing incompatible writes.
        println!(
            "{}",
            concat!(
                "forgegentic-studio-v1/",
                env!("CARGO_PKG_VERSION"),
                "/",
                env!("STUDIO_TARGET"),
                "/storage-1/end"
            )
        );
        return ExitCode::SUCCESS;
    }
    if args.is_empty() && io::stdin().is_terminal() && cli::has_installed_studio() {
        args.push("studio".into());
    }
    if let Some(status) = cli::dispatch(&args) {
        return status;
    }
    if !args.is_empty() {
        #[cfg(not(unix))]
        {
            eprintln!("forgegentic: The standalone orchestration commands require a Unix host.");
            return ExitCode::FAILURE;
        }
        #[cfg(unix)]
        return match orchestrator::dispatch(&args) {
            Ok(true) => ExitCode::SUCCESS,
            Ok(false) => ExitCode::from(1),
            Err(error) => {
                eprintln!("forgegentic: {error}");
                ExitCode::from(1)
            }
        };
    }
    let mut input = Vec::new();
    let response = if io::stdin().read_to_end(&mut input).is_ok() {
        forgegentic::evaluate_json(&input)
    } else {
        forgegentic::evaluate_json(b"")
    };
    println!("{response}");
    ExitCode::from(if response.get("error").is_some() {
        2
    } else {
        0
    })
}
