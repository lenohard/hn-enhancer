import fs from "fs";
import { createHash } from "node:crypto";
import path from "path";
import archiver from "archiver";

const manifestChrome = JSON.parse(
  fs.readFileSync(new URL("../manifest.chrome.json", import.meta.url))
);
const manifestFirefox = JSON.parse(
  fs.readFileSync(new URL("../manifest.firefox.json", import.meta.url))
);

const DIST_DIR = "dist";
const OUTPUT_DIR_CHROME = "chrome";
const OUTPUT_DIR_FIREFOX = "firefox";
const VERSION = manifestChrome.version;
const OUTPUT_FILE_CHROME = `hn-companion-chrome-v${VERSION}.zip`;
const OUTPUT_FILE_FIREFOX = `hn-companion-firefox-v${VERSION}.zip`;

// Files to be included in the extension
const FILES_TO_COPY = [
  "background.js",
  "content.js",
  "popup.html",
  "popup.js",
  "src/options/options-styles.css",
  "src/options/options.html",
  "src/options/options.js",
  "src/page-script.js",
  "src/styles.css",
  "src/summary-panel.js",
];



// Image files with their directory
const IMAGE_FILES = [
  "icon-16.png",
  "icon-32.png",
  "icon-48.png",
  "icon-128.png",
];

async function build() {
  try {
    validateFiles();

    // Clean previous builds
    console.log("Cleaning previous builds...");
    if (fs.existsSync(DIST_DIR)) {
      fs.rmSync(DIST_DIR, { recursive: true, force: true });
    }

    // Create dist directory
    console.log("Creating dist directory...");
    fs.mkdirSync(DIST_DIR);

    // Copy src directory BEFORE building the zip so src/ files are included
    copySrcDirectory(path.join(DIST_DIR, OUTPUT_DIR_CHROME));
    await buildForBrowser(
      OUTPUT_DIR_CHROME,
      OUTPUT_FILE_CHROME,
      manifestChrome
    );

    copySrcDirectory(path.join(DIST_DIR, OUTPUT_DIR_FIREFOX));
    await buildForBrowser(
      OUTPUT_DIR_FIREFOX,
      OUTPUT_FILE_FIREFOX,
      manifestFirefox
    );
  } catch (error) {
    console.error("Build failed:", error);
    process.exit(1);
  }
}

async function buildForBrowser(outputDir, outputFile, manifest) {
  // Create output directory inside dist
  const outputPath = path.join(DIST_DIR, outputDir);
  fs.mkdirSync(outputPath, { recursive: true });

  // Create images directory
  const imagesPath = path.join(outputPath, "images");
  fs.mkdirSync(imagesPath, { recursive: true });

  // Copy main files
  console.log(`Copying extension files for ${outputDir}...`);
  FILES_TO_COPY.forEach((file) => {
    const srcPath = file;
    const destPath = path.join(outputPath, path.basename(file));
    fs.copyFileSync(srcPath, destPath);
  });

  // Copy image files
  console.log(`Copying image files for ${outputDir}...`);
  IMAGE_FILES.forEach((file) => {
    fs.copyFileSync(path.join("images", file), path.join(imagesPath, file));
  });

  // Chromium's content script loader rejects Unicode noncharacters even in valid UTF-8.
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const scripts = manifest.content_scripts.flatMap(entry => [...entry.js, ...(entry.css || [])]);
  for (const script of new Set(scripts)) {
    const bytes = fs.readFileSync(path.join(outputPath, script));
    try {
      if (/\p{Noncharacter_Code_Point}/u.test(decoder.decode(bytes))) {
        throw new Error("Unicode noncharacter");
      }
    } catch (error) {
      throw new Error(`Invalid content script encoding in ${script}: ${error.message}`);
    }
  }

  // Identify the actual packaged bytes, even when the release version stays the same.
  if (outputDir === OUTPUT_DIR_CHROME) {
    const hash = createHash("sha256").update(JSON.stringify(manifest));
    for (const file of fs.readdirSync(outputPath, { recursive: true }).sort()) {
      const filename = path.join(outputPath, file);
      if (fs.statSync(filename).isFile()) {
        hash.update(file).update(fs.readFileSync(filename));
      }
    }
    manifest.version_name = `${manifest.version} + ${hash.digest("hex").slice(0, 12)}`;
  }

  // Copy manifest file
  console.log(`Copying manifest file for ${outputDir}...`);
  fs.writeFileSync(
    path.join(outputPath, "manifest.json"),
    JSON.stringify(manifest, null, 2)
  );

  // Create zip archive
  console.log(`Creating zip archive for ${outputDir}...`);
  const output = fs.createWriteStream(path.join(DIST_DIR, outputFile));
  const archive = archiver("zip", {
    zlib: { level: 9 }, // Maximum compression
  });

  // Listen for archive events
  output.on("close", () => {
    console.log(`Successfully created ${outputFile}`);
    console.log(
      `Total size: ${(archive.pointer() / 1024 / 1024).toFixed(2)} MB`
    );
  });

  archive.on("error", (err) => {
    throw err;
  });

  // Pipe archive data to the output file
  archive.pipe(output);

  // Add the output directory to the archive
  archive.directory(outputPath, false);

  // Finalize the archive
  await archive.finalize();
}

function validateFiles() {
  const missingFiles = [
    ...FILES_TO_COPY,
    ...IMAGE_FILES.map((f) => `images/${f}`),
  ].filter((file) => !fs.existsSync(file));
  if (missingFiles.length > 0) {
    throw new Error(`Missing required files: ${missingFiles.join(", ")}`);
  }
}

function copySrcDirectory(targetDir) {
  // Create src directory in target
  const srcTargetPath = path.join(targetDir, "src");
  if (!fs.existsSync(srcTargetPath)) {
    fs.mkdirSync(srcTargetPath, { recursive: true });
  }

  // List of JavaScript files to copy from src directory
  const srcFiles = [
    "hn-state.js",
    "config-sync.js",
    "router-model-config.js",
    "api-client.js",
    "screenshot-capture.js",
    "markdown-utils.js",
    "dom-utils.js",
    "summary-panel.js",
    "navigation.js",
    "summarization.js",
    "author-tracking.js",
    "ui-components.js",
    "chat-modal.js",
    "hub-panel.js",
    "extract-panel.js",
    "selection-tools.js",
    "prompts.js",
    "substack-domains.js",
    "algolia-date-presets.js",
    "hn-enhancer.js",
  ];

  // Copy each file
  srcFiles.forEach((file) => {
    const sourcePath = path.join("src", file);
    const destPath = path.join(srcTargetPath, file);
    if (fs.existsSync(sourcePath)) {
      fs.copyFileSync(sourcePath, destPath);
      console.log(`Copied ${sourcePath} to ${destPath}`);
    } else {
      console.warn(
        `Warning: Source file ${sourcePath} does not exist, skipping.`
      );
    }
  });

  // Copy adapters directory
  const adaptersSourcePath = path.join("src", "adapters");
  const adaptersDestPath = path.join(srcTargetPath, "adapters");
  if (fs.existsSync(adaptersSourcePath)) {
    if (!fs.existsSync(adaptersDestPath)) {
      fs.mkdirSync(adaptersDestPath, { recursive: true });
    }
    const adapterFiles = fs.readdirSync(adaptersSourcePath).filter(f => f.endsWith('.js'));
    adapterFiles.forEach(file => {
      fs.copyFileSync(
        path.join(adaptersSourcePath, file),
        path.join(adaptersDestPath, file)
      );
      console.log(`Copied adapters/${file} to dist`);
    });
  }

  // Copy lib directory (e.g. readability.js)
  const libSourcePath = path.join("src", "lib");
  const libDestPath = path.join(srcTargetPath, "lib");
  fs.mkdirSync(libDestPath, { recursive: true });
  // The minified bundle contains a literal U+FFFF, rejected by Chromium content scripts.
  fs.copyFileSync("node_modules/temml/dist/temml.js", path.join(libDestPath, "temml.js"));
  fs.copyFileSync("node_modules/temml/LICENSE", path.join(libDestPath, "temml.LICENSE"));
  if (fs.existsSync(libSourcePath)) {
    const libFiles = fs.readdirSync(libSourcePath).filter(f => f.endsWith('.js'));
    libFiles.forEach(file => {
      fs.copyFileSync(
        path.join(libSourcePath, file),
        path.join(libDestPath, file)
      );
      console.log(`Copied lib/${file} to dist`);
    });
  }
}

// Run the build
build();
