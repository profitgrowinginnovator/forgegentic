mod integration;
mod orchestrator;

use std::{
    io::{self, Read},
    process::ExitCode,
};

fn main() -> ExitCode {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if !args.is_empty() {
        return match orchestrator::dispatch(&args) {
            Ok(true) => ExitCode::SUCCESS,
            Ok(false) => ExitCode::from(1),
            Err(error) => {
                eprintln!("forgentic: {error}");
                ExitCode::from(1)
            }
        };
    }
    let mut input = Vec::new();
    let response = if io::stdin().read_to_end(&mut input).is_ok() {
        forgentic::evaluate_json(&input)
    } else {
        forgentic::evaluate_json(b"")
    };
    println!("{response}");
    ExitCode::from(if response.get("error").is_some() {
        2
    } else {
        0
    })
}
