use std::{env, fs, path::PathBuf};

fn main() {
    println!(
        "cargo:rustc-env=STUDIO_TARGET={}",
        env::var("TARGET").unwrap()
    );
    const RUNTIME: &str = "FORGEGENTIC_BUNDLE_RUNTIME";
    println!("cargo:rerun-if-env-changed={RUNTIME}");
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("studio.tar.gz");
    if let Some(input) = env::var_os(RUNTIME).map(PathBuf::from) {
        println!("cargo:rerun-if-changed={}", input.display());
        fs::copy(input, output).expect("copy the Studio runtime");
    } else {
        fs::write(output, []).expect("create an empty runtime placeholder");
    }
}
