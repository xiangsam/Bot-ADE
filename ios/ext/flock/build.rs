//! Builds the Swift bridge (swift/FlockBridge.swift) into a static library for iOS; nothing elsewhere.
use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=swift");
    println!("cargo:rerun-if-changed=build.rs");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("ios") {
        return;
    }
    let abi = env::var("CARGO_CFG_TARGET_ABI").unwrap_or_default();
    // (Mac Catalyst has no Live Activities of its own.)
    let (sdk, target) = match abi.as_str() {
        "macabi" => return,
        "sim" => ("iphonesimulator", "arm64-apple-ios15.0-simulator"),
        _ => ("iphoneos", "arm64-apple-ios15.0"),
    };
    let xcrun = |args: &[&str]| {
        let out = Command::new("xcrun").args(["--sdk", sdk]).args(args).output().expect("xcrun: is Xcode installed?");
        assert!(out.status.success(), "xcrun {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap().trim().to_owned()
    };
    let root = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).join("swift");
    let out = PathBuf::from(env::var("OUT_DIR").unwrap());
    let sdk_path = xcrun(&["--show-sdk-path"]);
    let lib = out.join("libflock_bridge.a");
    let status = Command::new("xcrun")
        .args(["--sdk", sdk, "swiftc", "-emit-library", "-static", "-parse-as-library", "-O", "-module-name", "FlockBridge"])
        .args(["-swift-version", "5", "-target", target, "-sdk", &sdk_path])
        .arg("-o")
        .arg(&lib)
        .args([root.join("FlockState.swift"), root.join("FlockAttributes.swift"), root.join("FlockBridge.swift")])
        .status()
        .expect("swiftc");
    assert!(status.success(), "the Swift bridge didn't build");
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=flock_bridge");
    println!("cargo:rustc-link-search=native={sdk_path}/usr/lib/swift");
    // The toolchain's libraries that bring newer Swift to older systems (iOS 15's).
    let swiftc = PathBuf::from(xcrun(&["--find", "swiftc"]));
    println!("cargo:rustc-link-search=native={}", swiftc.parent().unwrap().parent().unwrap().join("lib/swift").join(sdk).display());
    // `#available` asks clang's runtime, which rustc's linking leaves out.
    let clang = PathBuf::from(xcrun(&["clang", "-print-resource-dir"]));
    println!("cargo:rustc-link-search=native={}", clang.join("lib/darwin").display());
    println!("cargo:rustc-link-lib={}", if sdk == "iphoneos" { "clang_rt.ios" } else { "clang_rt.iossim" });
    // iOS 15 has no ActivityKit: linked weakly, asked for only where it is.
    println!("cargo:rustc-link-lib=framework=Foundation");
}
