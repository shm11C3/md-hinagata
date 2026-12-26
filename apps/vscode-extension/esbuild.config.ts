import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type BuildOptions, build, context } from "esbuild";

const watch = process.argv.includes("--watch");
const release = process.argv.includes("--release");
const configDirectory = path.dirname(fileURLToPath(import.meta.url));

const sharedOptions = {
  bundle: true,
  logLevel: "info",
  minify: release,
  sourcemap: !release,
} as const satisfies BuildOptions;

const bundles = [
  {
    ...sharedOptions,
    alias: {
      yaml: path.join(configDirectory, "node_modules/yaml/browser/index.js"),
    },
    entryPoints: ["src/extension.ts"],
    external: ["vscode"],
    format: "esm",
    outfile: "dist/extension.js",
    platform: "node",
    target: "node22",
  },
  {
    ...sharedOptions,
    entryPoints: ["media/preview/diagramRenderer.ts"],
    format: "iife",
    outfile: "dist/webview/diagram-renderer.js",
    platform: "browser",
    target: "es2023",
  },
] as const satisfies readonly BuildOptions[];

await writeMermaidLicenses();
await copyFile(
  path.join(configDirectory, "../../schemas/theme.schema.json"),
  path.join(configDirectory, "dist/theme.schema.json"),
);
if (watch) {
  for (const options of bundles) {
    const buildContext = await context(options);
    await buildContext.watch();
  }
} else {
  if (release) {
    for (const { outfile } of bundles) {
      await rm(`${outfile}.map`, { force: true });
    }
  }
  await Promise.all(bundles.map((options) => build(options)));
}

/** Ships mermaid's license texts next to the bundle that contains it. */
async function writeMermaidLicenses(): Promise<void> {
  const mermaidDirectory = path.join(configDirectory, "node_modules/mermaid");
  const texts = await Promise.all(
    ["LICENSE", "THIRD_PARTY_NOTICES"].map((name) =>
      readFile(path.join(mermaidDirectory, name), "utf8"),
    ),
  );
  await mkdir(path.join(configDirectory, "dist/webview"), { recursive: true });
  await writeFile(
    path.join(configDirectory, "dist/webview/diagram-renderer.LICENSES.txt"),
    texts.join("\n\n"),
  );
}
