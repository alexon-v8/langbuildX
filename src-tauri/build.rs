use std::fs;
use std::path::Path;

fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    println!("cargo:rerun-if-changed={}", src.display());
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let path = entry.path();
        let ty = entry.file_type()?;
        let target = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_all(&path, &target)?;
        } else {
            println!("cargo:rerun-if-changed={}", path.display());
            fs::copy(&path, target)?;
        }
    }
    Ok(())
}

fn sync_frontend_dist() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let web_root = manifest_dir.parent().expect("src-tauri has parent dir");
    let dist_dir = manifest_dir.join("dist");

    if dist_dir.exists() {
        let _ = fs::remove_dir_all(&dist_dir);
    }
    fs::create_dir_all(&dist_dir).expect("failed to create src-tauri/dist");

    for file_name in ["index.html", "styles.css"] {
        let src = web_root.join(file_name);
        if src.is_file() {
            println!("cargo:rerun-if-changed={}", src.display());
            fs::copy(&src, dist_dir.join(file_name))
                .unwrap_or_else(|e| panic!("failed to copy {file_name}: {e}"));
        }
    }

    for dir_name in ["src", "skills"] {
        let src_dir = web_root.join(dir_name);
        if src_dir.is_dir() {
            copy_dir_all(&src_dir, &dist_dir.join(dir_name))
                .unwrap_or_else(|e| panic!("failed to copy {dir_name}/ into dist/: {e}"));
        }
    }
}

fn main() {
    sync_frontend_dist();
    tauri_build::build()
}
