use std::{
    fs,
    path::{Path, PathBuf},
};

use md_hinagata_core::{ThemeManifest, ThemePackage, validate_theme};

/// The bundled and example themes are what authors copy, so they must be valid.
#[test]
fn repository_themes_have_no_problems() {
    let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let themes: Vec<PathBuf> = ["themes", "examples/basic/.md-hinagata/themes"]
        .iter()
        .flat_map(|directory| fs::read_dir(repository.join(directory)).expect("theme directory"))
        .map(|entry| entry.expect("theme entry").path())
        .filter(|path| path.join("theme.json").is_file())
        .collect();
    assert!(themes.len() >= 5, "themes should be found: {themes:?}");

    for root in themes {
        let theme = read_theme(&root);
        assert_eq!(validate_theme(&theme), [], "{}", root.display());
    }
}

fn read_theme(root: &Path) -> ThemePackage {
    let read = |path: &str| {
        fs::read_to_string(root.join(path))
            .unwrap_or_else(|error| panic!("{}/{path}: {error}", root.display()))
    };
    let manifest: ThemeManifest =
        serde_json::from_str(&read("theme.json")).expect("valid theme.json");
    ThemePackage {
        id: manifest.id.clone(),
        name: manifest.name.clone(),
        version: manifest.version.clone(),
        source: None,
        css: Some(read(&manifest.entry_css)),
        templates: manifest
            .templates
            .iter()
            .map(|(key, path)| (key.clone(), read(path)))
            .collect(),
        manifest: Some(manifest),
    }
}
