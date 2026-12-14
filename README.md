![token-saver — Context compression for Claude Code and Codex](docs/banner.svg)

# token-saver

Send a smaller source excerpt with your prompt. Safe mode keeps the code, comments and output statements that explain how the program works.

[Quick start](#install) · [Commands](#usage) · [Claude prompt caching](#claude-api-caching) · [Configuration](#configuration)

## Measured input savings

| Seven source files at revision `509ffe3` | Input tokens |
| --- | ---: |
| Original files | 3,344 |
| Previous safe mode | 3,075 |
| New safe mode | **2,957** |

**11.6% fewer tokens than the original source**, while retaining logging and comments. Counts are the sum of per-file `cl100k_base` measurements. Savings depend on formatting and exclude the prompt, tool calls and model output.

## Install

Requires Node.js 20+ and npm.

```sh
git clone https://github.com/ahmedaouladabdelkrim/token-saver.git
cd token-saver
npm ci
npm link
token-saver --help
```

Installation compiles the TypeScript entry point. You can also use `node dist/index.js` in place of `token-saver`. Install and authenticate the provider CLI you plan to use and ensure its executable is on PATH. Run Codex in a project directory that its CLI trusts.

## Usage

```sh
token-saver estimate src/compressor.ts
token-saver estimate src
token-saver compress src/compressor.ts --level safe
token-saver compress src/compressor.ts --level aggressive -o overview.txt
token-saver run --model codex --prompt "Fix the parser bug" --files 'src/**/*.ts'
token-saver run --model claude --prompt "Explain the architecture" --files src/*.ts
```

Estimate accepts files, directories or globs and ranks up to five matches by token count. Counts use tiktoken’s cl100k_base encoding. The displayed input estimates use the requested rates of $3 and $5 per million tokens. Provider tokenizers, system instructions, tool calls, output, caching and subscription billing can change actual costs.

Compress writes a new `<file>.compressed.txt` by default. Choose an unused name with `-o` for subsequent runs. The UTF-8 excerpts are for model context. The tool parses JavaScript, TypeScript, JSX and TSX, and passes other text and syntactically invalid source through verbatim. Binary files are skipped. Both modes retain the original text if the candidate would cost more tokens.

* **Safe** compares whitespace layouts using tiktoken. It keeps comments, logs, identifiers, literals and function bodies, then reparses the candidate and checks its syntax-tree structure and exact token spellings. It returns the original if no verified candidate costs fewer tokens. Use this for debugging and implementation work.
* **Aggressive** can strip standalone logging and ordinary comments. It replaces function bodies of at least 10 statements or 240 tokens with a two-line structural summary, abbreviates later imports from the same module, and shortens large literals. Arrays retain five items. Strings longer than 80 UTF-16 code units retain five Unicode code points. Summaries omit implementation details and may be unsuitable for debugging.

Run sends a deterministic sequence of labeled excerpts followed by your prompt over stdin to `claude -p` or `codex exec -`. Provider output streams to the terminal. Savings on stderr measure file context, including labels. Providers may request additional context during a session.

## Claude API caching

```sh
# Set ANTHROPIC_API_KEY and ANTHROPIC_MODEL in your environment first.
token-saver run --model claude --api --files 'src/**/*.ts' --prompt "Review error handling"
```

This opt-in mode calls Anthropic’s Messages API directly and prints the response. It marks the system text and the sorted file context with ephemeral cache breakpoints, then appends the changing task. Repeat requests with the same model and identical prefix during the cache lifetime to benefit from reads. Eligibility depends on model-specific minimum prefix lengths. Writes can cost extra. Actual cache usage is printed on stderr. Claude Code manages its own caching when using the default CLI transport. [Anthropic prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)

## Configuration

Place `tokensaver.config.json` in the working directory:

```json
{
  "defaultModel": "codex",
  "defaultLevel": "safe",
  "ignoredFolders": ["dist", "coverage"]
}
```

Flags override config. Omitting defaultLevel selects safe for both providers. Folder names match at any depth. The tool always ignores node_modules and .git. Quote globs to let the CLI expand them. Select the files you want to share with the provider.

## Verification

```sh
npm run build
npm test
node dist/index.js estimate src/compressor.ts
```

Tests exercise compression, config, file handling, provider stdin and Anthropic cache payloads. Provider transport tests use local subprocess fixtures and an intercepted HTTP request. They run offline.

For Codex edits, add `--workspace-write` to the run command. Outside a Git repository, add `--skip-git-repo-check`. On macOS the wrapper also recognizes the Codex executable bundled with ChatGPT.
