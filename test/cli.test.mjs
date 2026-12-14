import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compress } from "../dist/compressor.js";
import { tokens } from "../dist/estimator.js";
import { runCachedClaude } from "../dist/providers/claude.js";

test("safe compression preserves executed results, literal whitespace and argument effects", () => {
  const code = "let n = 0;\n\n// ordinary comment\nconsole.log('debug');\nconsole.log(++n);\nreturn [n, `a  b\n\nc`];";
  const compact = compress("a.js", code, "safe");
  assert.match(compact, /ordinary comment/);
  assert.match(compact, /console\.log/);
  const execute = source => Function("console",source)({ log() {} });
  assert.deepEqual(execute(compact), execute(code));
  const shadow = "function f(console){ console.log('data'); }";
  assert.match(compress("a.js", shadow, "safe"), /console\.log/);
});

test("aggressive output abbreviates repeated imports, large literals and long bodies", () => {
  const source = `import {a} from 'pkg';\nimport {b} from 'pkg';\nconst data=[1,2,3,4,5,6,7];\nconst msg="${"abcdefghij".repeat(18)}";\nfunction save(){${"write(data);\n".repeat(18)}}`;
  const output = compress("a.ts", source, "aggressive");
  for (const part of ["...imports", "5, …", "abcde…", "Calls: write"]) assert.ok(output.includes(part), part);
  assert.ok(tokens(output) < tokens(source));
});

test("CLI estimates, ignores folders, writes files and pipes compressed context to both commands", t => {
  const dir = mkdtempSync(join(tmpdir(),"token-saver-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const entry = resolve("dist/index.js");
  const env = {...process.env, PATH: dir + ":" + process.env.PATH};
  const run = (...args) => spawnSync(process.execPath,[entry,...args],{cwd:dir,env,encoding:"utf8"});
  writeFileSync(join(dir,"a.ts"), "// comment\nconsole.log('debug');\nconst a=1;");
  mkdirSync(join(dir,"vendor"));
  writeFileSync(join(dir,"vendor/x.ts"), "ignored");
  writeFileSync(join(dir,"tokensaver.config.json"), JSON.stringify({defaultModel:"claude",defaultLevel:"safe",ignoredFolders:["vendor"]}));
  const estimate = run("estimate","**/*.ts");
  assert.equal(estimate.status,0,estimate.stderr);
  assert.match(estimate.stdout,new RegExp("Total tokens: "+tokens(readFileSync(join(dir,"a.ts"),"utf8"))));
  assert.doesNotMatch(estimate.stdout,/vendor/);
  assert.equal(run("compress","a.ts").status,0);
  assert.match(readFileSync(join(dir,"a.ts.compressed.txt"),"utf8"),/debug/);
  assert.notEqual(run("compress","a.ts").status,0);
  for (const provider of ["claude","codex"]) {
    writeFileSync(join(dir,provider),'#!/bin/sh\nprintf "%s\\n" "$@"\ncat\n',{mode:0o755});
    const args = provider === "codex" ? ["--model","codex"] : [];
    const result = run("run",...args,"--files","*.ts","--prompt","review");
    assert.equal(result.status,0,result.stderr);
    assert.match(result.stdout,provider === "claude" ? /^-p\n/ : /^exec\n-\n/);
    if (provider === "codex") {
      const edit = run("run","--model","codex","--workspace-write","--skip-git-repo-check","--files","a.ts","--prompt","review");
      assert.equal(edit.status,0,edit.stderr);
      assert.match(edit.stdout,/^exec\n--skip-git-repo-check\n--sandbox\nworkspace-write\n-\n/);
    }
    assert.match(result.stdout,/compressed excerpts/);
    assert.match(result.stdout,/const a=1;/);
    assert.match(result.stdout,/Task:\nreview/);
    assert.match(result.stdout,/debug/);
  }
});

test("Anthropic request caches stable blocks and leaves the task outside the cache prefix", async t => {
  const saved = {key:process.env.ANTHROPIC_API_KEY,model:process.env.ANTHROPIC_MODEL};
  t.after(() => {
    for (const [key,value] of [["ANTHROPIC_API_KEY",saved.key],["ANTHROPIC_MODEL",saved.model]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  process.env.ANTHROPIC_API_KEY = "fixture";
  process.env.ANTHROPIC_MODEL = "fixture";
  t.mock.method(globalThis,"fetch",async (url,request) => {
    assert.equal(url,"https://api.anthropic.com/v1/messages");
    const body = JSON.parse(request.body);
    assert.deepEqual(body.system[0].cache_control,{type:"ephemeral"});
    assert.deepEqual(body.messages[0].content[0],{type:"text",text:"files",cache_control:{type:"ephemeral"}});
    assert.deepEqual(body.messages[0].content[1],{type:"text",text:"task"});
    return Response.json({content:[],usage:{}});
  });
  await runCachedClaude("files","task");
});

test("safe mode keeps user-visible output, comments, literal text and return boundaries", () => {
  const source = "function f(x) {\n    // Preserve units: seconds\n    console.log(   x   );\n    return\n    { answer: x };\n}\nf(   `two  spaces`   );";
  const output = compress("a.js", source, "safe");
  const execute = text => {
    const logs = [];
    const value = Function("console", text + "\nreturn f(42);")({log: x => logs.push(x)});
    return {value, logs};
  };
  assert.deepEqual(execute(output), execute(source));
  assert.match(output, /Preserve units: seconds/);
  assert.ok(tokens(output) < tokens(source));
  const jsx = "const label = <div> a   b\n c </div>;";
  assert.match(compress("ui.tsx", jsx, "safe"), / a   b\n c /);
});
