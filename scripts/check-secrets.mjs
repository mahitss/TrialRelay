import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skippedDirectories = new Set([".git", "node_modules", "dist", "coverage"]);

const patterns = [
  { name: "aws-access-key-id", regex: /AKIA[0-9A-Z]{16}/ },
  {
    name: "private-key",
    regex: new RegExp(`-----BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----`),
  },
  { name: "github-token", regex: /ghp_[A-Za-z0-9]{36}/ },
  { name: "github-fine-grained-pat", regex: /github_pat_[A-Za-z0-9_]{20,}/ },
  { name: "slack-token", regex: /xox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: "openai-style-key", regex: /sk-(?:live|proj|test)-[A-Za-z0-9_-]{20,}/ },
  { name: "google-api-key", regex: /AIza[0-9A-Za-z\-_]{35}/ },
  { name: "assigned-secret", regex: /(?:FORGE_API_TOKEN|API_KEY|SECRET)\s*=\s*\S+/i },
];

const findings = [];

function scan(filePath) {
  const content = readFileSync(filePath);
  if (content.includes(0)) {
    return;
  }

  const text = content.toString("utf8");
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    for (const pattern of patterns) {
      if (pattern.regex.test(line)) {
        findings.push(`${path.relative(root, filePath)}:${index + 1} ${pattern.name}`);
      }
    }
  });
}

function walk(directory) {
  for (const entry of readdirSync(directory)) {
    if (skippedDirectories.has(entry)) {
      continue;
    }

    const fullPath = path.join(directory, entry);
    const info = statSync(fullPath);
    if (info.isDirectory()) {
      walk(fullPath);
      continue;
    }

    if (info.isFile() && info.size <= 1_000_000) {
      scan(fullPath);
    }
  }
}

walk(root);

if (findings.length > 0) {
  console.error("Potential secrets found:");
  for (const finding of findings) {
    console.error(`- ${finding}`);
  }
  process.exit(1);
}

console.log("Secret scan completed with no findings.");
