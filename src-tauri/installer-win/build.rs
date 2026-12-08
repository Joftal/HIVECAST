fn main() {
    #[cfg(windows)]
    {
        let icon = "../../assets/icons/app_icon/windows/omnirec.ico";
        println!("cargo:rerun-if-changed=build.rs");
        println!("cargo:rerun-if-changed={icon}");
        let mut res = tauri_winres::WindowsResource::new();
        res.set_icon(icon);
        res.set("ProductName", "HIVECAST");
        res.set("FileDescription", "HIVECAST Setup");
        res.set("CompanyName", "HIVECAST");
        if let Err(err) = res.compile() {
            panic!("failed to embed Windows installer resources: {err}");
        }
    }
}
