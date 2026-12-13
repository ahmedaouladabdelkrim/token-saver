#!/usr/bin/env node
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import fg from "fast-glob";
import { Command } from "commander";
import { compress, type Level } from "./compressor.js";
import { stats, tokens } from "./estimator.js";
import { runCachedClaude, runClaude } from "./providers/claude.js";
import { runCodex } from "./providers/codex.js";

function modelName(value: unknown) {
  if (value !== "claude" && value !== "codex") throw new Error("Model must be claude or codex.");
  return value;
}
function compressionLevel(value: unknown): Level {
  if (value !== "safe" && value !== "aggressive") throw new Error("Level must be safe or aggressive.");
  return value;
}
async function config() {
  let settings;
  try {
    settings = JSON.parse(await readFile("tokensaver.config.json", "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    settings = {};
  }
  const folders: unknown = settings.ignoredFolders ?? [];
  if (!Array.isArray(folders) || folders.some(x => typeof x !== "string" || !x || x.includes("/"))) {
    throw new Error("ignoredFolders must be an array of folder names.");
  }
  return {
    model: modelName(settings.defaultModel ?? "codex"),
    level: settings.defaultLevel === undefined ? undefined : compressionLevel(settings.defaultLevel),
    folders: [...new Set<string>([".git","node_modules", ...folders])]
  };
}

async function files(inputs: string[], folders: string[]) {
  const selected = new Set<string>();
  const ignore = folders.map(folder => "**/" + fg.escapePath(folder) + "/**");
  for (const input of inputs) {
    const entry = await stat(input).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    const pattern = entry?.isDirectory() ? fg.escapePath(input) + "/**/*" : input;
    const matches = entry?.isFile() ? [input] : await fg(pattern, {ignore, followSymbolicLinks:false});
    for (const match of matches) {
      const name = path.relative(".", path.resolve(match));
      if (!path.resolve(match).split(path.sep).slice(0,-1).some(folder => folders.includes(folder))) selected.add(name);
    }
    if (!matches.length) throw new Error("No matching files: " + input);
  }
  const result = [];
  for (const name of [...selected].sort()) {
    const bytes = await readFile(name);
    if (bytes.includes(0)) continue;
    try {
      result.push({ name, text: new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(bytes) });
    } catch { /* Binary input */ }
  }
  if (!result.length) throw new Error("No eligible UTF-8 files.");
  return result;
}

const cli = new Command().name("token-saver");
cli.command("estimate <paths...>").action(async (paths: string[]) => {
  const rows = (await files(paths, (await config()).folders)).map(f => ({name:f.name, count:tokens(f.text)}));
  const total = rows.reduce((sum, f) => sum + f.count, 0);
  console.log(`Total tokens: ${total.toLocaleString("en-US")} (cl100k_base)`);
  console.log(`Claude input estimate: $${(total * 3 / 1e6).toFixed(6)}`);
  console.log(`Codex input estimate: $${(total * 5 / 1e6).toFixed(6)}`);
  console.log("Top 5 largest files by tokens:");
  rows.sort((a,b) => b.count-a.count).slice(0,5).forEach(f => console.log(f.count, f.name));
});

cli.command("compress <file>").option("--level <level>").option("-o, --output <path>").action(async (file, options) => {
  const cfg = await config();
  if (!(await stat(file)).isFile()) throw new Error("compress expects a single file.");
  const [input] = await files([file], cfg.folders);
  const level = compressionLevel(options.level ?? cfg.level ?? (cfg.model === "claude" ? "aggressive" : "safe"));
  const output = compress(input.name, input.text, level);
  const destination = options.output ?? file + ".compressed.txt";
  await writeFile(destination, output, {flag:"wx"});
  console.log(destination);
  console.log(stats(tokens(input.text), tokens(output)));
});

cli.command("run").option("--model <provider>").option("--level <level>").option("--api").option("--skip-git-repo-check", "allow Codex exec outside a Git repository")
  .option("--workspace-write", "allow Codex to edit files in this workspace")
  .requiredOption("--prompt <text>").requiredOption("--files <paths...>").action(async options => {
    const cfg = await config();
    const model = modelName(options.model ?? cfg.model);
    if (options.api && model !== "claude") throw new Error("--api requires --model claude.");
    if (options.workspaceWrite && model !== "codex") throw new Error("--workspace-write requires Codex.");
    const level = compressionLevel(options.level ?? cfg.level ?? (model === "claude" ? "aggressive" : "safe"));
    const inputs = await files(options.files, cfg.folders);
    const render = (compact: boolean) => inputs.map(f =>
      `--- ${JSON.stringify(f.name)} ---\n${compact ? compress(f.name, f.text, level) : f.text}`
    ).join("\n\n");
    const context = render(true);
    console.error(stats(tokens(render(false)), tokens(context)));
    if (options.api) return runCachedClaude(context, options.prompt);
    const input = `These are ${level}-compressed excerpts. Standalone console.log calls may be omitted. Verify suspected defects against the original files.\n\n` + context + "\n\nTask:\n" + options.prompt;
    if (model === "codex") await runCodex(input, options.skipGitRepoCheck, options.workspaceWrite);
    else await runClaude(input);
  });

cli.parseAsync().catch(error => { console.error("token-saver:", error.message); process.exitCode = 1; });
