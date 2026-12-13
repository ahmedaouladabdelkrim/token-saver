import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { invoke } from "./process.js";

const bundledCodex = "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex";

export async function runCodex(input: string, skipGitRepoCheck = false, workspaceWrite = false) {
  const args = ["exec"];
  if (skipGitRepoCheck) args.push("--skip-git-repo-check");
  if (workspaceWrite) args.push("--sandbox", "workspace-write");
  args.push("-");
  try {
    await invoke("codex", args, input);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (process.platform === "darwin") {
      const available = await access(bundledCodex, constants.X_OK).then(() => true, () => false);
      if (available) return invoke(bundledCodex, args, input);
    }
    throw new Error("Could not locate the Codex CLI. Add the codex executable directory to PATH and retry.");
  }
}
