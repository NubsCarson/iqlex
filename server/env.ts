import fs from "node:fs";
import path from "node:path";

const ENV_KEY_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function parseEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const line = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    if (!ENV_KEY_REGEX.test(key)) continue;

    let value = line.slice(eqIndex + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value
        .slice(1, -1)
        .replace(/\\n/g, "\n")
        .replace(/\\r/g, "\r")
        .replace(/\\t/g, "\t")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    } else {
      const commentIdx = value.search(/\s+#/);
      if (commentIdx !== -1) {
        value = value.slice(0, commentIdx).trim();
      }
    }

    result[key] = value;
  }

  return result;
}

export interface LoadEnvOptions {
  rootDir?: string;
  targetEnv?: Record<string, string | undefined>;
  files?: string[];
}

/**
 * Loads .env then .env.local from rootDir without overriding pre-existing targetEnv keys.
 * Values in .env.local take precedence over values in .env when not already set in targetEnv.
 */
export function loadEnvFiles(options: LoadEnvOptions = {}): Record<string, string> {
  const rootDir = options.rootDir ?? process.cwd();
  const targetEnv = options.targetEnv ?? process.env;
  const files = options.files ?? [".env", ".env.local"];

  const preExistingKeys = new Set<string>();
  for (const [key, value] of Object.entries(targetEnv)) {
    if (value !== undefined) {
      preExistingKeys.add(key);
    }
  }

  const loaded: Record<string, string> = {};
  for (const filename of files) {
    const fullPath = path.join(rootDir, filename);
    if (!fs.existsSync(fullPath)) continue;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;

    const parsed = parseEnvFile(fs.readFileSync(fullPath, "utf8"));
    for (const [key, value] of Object.entries(parsed)) {
      if (preExistingKeys.has(key)) continue;
      targetEnv[key] = value;
      loaded[key] = value;
    }
  }

  return loaded;
}
