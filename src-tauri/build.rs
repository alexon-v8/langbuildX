use std::fs;
use std::path::Path;

fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let target = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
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

    let src_dir = web_root.join("src");
    if src_dir.is_dir() {
        println!("cargo:rerun-if-changed={}", src_dir.display());
        copy_dir_all(&src_dir, &dist_dir.join("src")).expect("failed to copy src/ into dist/");
    }
}

fn main() {
    sync_frontend_dist();
    tauri_build::build()
}
