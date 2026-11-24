import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const root =
  process.env.PI_AGENT_ROOT ||
  path.join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "@earendil-works/pi-coding-agent");
const require = createRequire(path.join(root, "package.json"));
const { createJiti } = require("jiti");
const agent = path.join(root, "dist/index.js");
const tuiPath = require.resolve("@earendil-works/pi-tui");
const jiti = createJiti(import.meta.url, {
  fsCache: false,
  moduleCache: false,
  alias: {
    "@earendil-works/pi-coding-agent": agent,
    "@earendil-works/pi-tui": tuiPath,
  },
});

const {
  default: activate,
  DEFAULT_ALIASES,
  resolveToken,
  rewriteWholeInput,
  scoreCommand,
} = await jiti.import("./extensions/index.ts");

const aliases = new Map(Object.entries(DEFAULT_ALIASES).map(([k, v]) => [k, [...v]]));

assert.equal(resolveToken("设置", aliases, []), "settings");
assert.equal(resolveToken("模型", aliases, []), "model");
assert.equal(resolveToken("名", aliases, []), "name");
assert.equal(resolveToken("settings", aliases, []), "settings");
assert.equal(rewriteWholeInput("、设置", aliases, []), "/settings");
assert.equal(rewriteWholeInput("、模型 sonnet", aliases, []), "/model sonnet");
assert.equal(rewriteWholeInput("/settings", aliases, []), undefined);
assert.equal(rewriteWholeInput("、没有这个命令", aliases, []), undefined);

const extra = new Map(aliases);
extra.set("auto-rename", ["自动命名"]);
assert.equal(resolveToken("名", extra, ["auto-rename"]), "name");
assert.equal(resolveToken("自动命名", extra, ["auto-rename"]), "auto-rename");

const nameScore = scoreCommand("名", "name", ["命名"]);
const autoScore = scoreCommand("名", "auto-rename", ["自动命名"]);
assert.ok(nameScore < autoScore);

assert.ok(!DEFAULT_ALIASES.ccstyle);
assert.ok(!DEFAULT_ALIASES.llama);
assert.ok(!DEFAULT_ALIASES["web-tools"]);
assert.ok(!DEFAULT_ALIASES["auto-rename"]);
assert.deepEqual(DEFAULT_ALIASES.settings, ["设置"]);
assert.deepEqual(DEFAULT_ALIASES.outline, ["大纲"]);

console.log("PASS: zh-slash aliases, unique resolve, no personal extras");

// Test the actual editor input pipeline, not just the rewrite functions.
const { CombinedAutocompleteProvider, Editor, getKeybindings } = await import(pathToFileURL(tuiPath).href);
const commands = [
  { name: "model" },
  { name: "settings" },
  {
    name: "open",
    getArgumentCompletions: () => [{ value: "/tmp/file", label: "/tmp/file" }],
  },
];
let onSessionStart;
let editorFactory;
let wrapProvider;
activate({
  on(event, fn) {
    assert.equal(event, "session_start");
    onSessionStart = fn;
  },
  getCommands: () => commands,
});
onSessionStart({}, {
  mode: "tui",
  ui: {
    addAutocompleteProvider(fn) { wrapProvider = fn; },
    getEditorComponent() { return undefined; },
    setEditorComponent(fn) { editorFactory = fn; },
  },
});

async function choose(input, key, { down = false, disabled = false, native = false } = {}) {
  const tui = { requestRender() {}, terminal: { rows: 24, columns: 80 } };
  const theme = { borderColor: (text) => text, selectList: {} };
  const provider = new CombinedAutocompleteProvider(commands, process.cwd());
  const editor = native ? new Editor(tui, theme) : editorFactory(tui, theme, getKeybindings());
  const submitted = [];
  editor.onSubmit = (text) => submitted.push(text);
  editor.setAutocompleteProvider(native ? provider : wrapProvider(provider));
  editor.disableSubmit = disabled;
  for (const char of input) editor.handleInput(char);
  for (let i = 0; i < 100 && !editor.isShowingAutocomplete(); i++) await delay(10);
  assert.ok(editor.isShowingAutocomplete(), `autocomplete did not open for ${input}`);
  if (down) editor.handleInput("\x1b[B");
  editor.handleInput(key);
  return { text: editor.getText().trimEnd(), submitted };
}

assert.deepEqual(await choose("、", "\r", { down: true }), { text: "", submitted: ["/settings"] },
  "Enter submits the highlighted 顿号 command exactly once");
assert.deepEqual(await choose("、", "\t", { down: true }), { text: "/settings", submitted: [] },
  "Tab inserts the command without submitting");
assert.deepEqual(await choose("、", "\r", { down: true, disabled: true }), { text: "/settings", submitted: [] },
  "Enter respects disabled submission");
assert.deepEqual(await choose("/", "\r", { down: true }), { text: "", submitted: ["/settings"] },
  "the native slash menu still submits on Enter");
assert.deepEqual(await choose("/open /tm", "\r"), await choose("/open /tm", "\r", { native: true }),
  "slash argument completion keeps the installed Pi editor's behavior");

console.log("PASS: zh-slash menu confirm, Tab and native completion");
