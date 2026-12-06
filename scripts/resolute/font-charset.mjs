// The characters RESOLUTE's pages can show from their own source (app/resolute/fonts/README.md). Every file under app/resolute and
// lib/resolute, and every module they import from elsewhere in the repo (followed through imports), is read with the TypeScript
// parser; only string literals, template text and JSX text count (comments do not). JSON files count their string values and CSS
// files their quoted strings. The subset fonts must hold all of these plus ASCII U+0020–U+007E.
//   node scripts/resolute/font-charset.mjs            → prints the characters (one line)
//   node scripts/resolute/font-charset.mjs --count    → prints how many
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ROOTS = ["app/resolute", "lib/resolute"];
const CODE = /\.(tsx?|mjs|js)$/;
/** Not page words: the relationship-map data (data/chain, read on the server only to match company names in story titles) and the
 * billing and API services behind the routes (their answers are checked and turned into the pages' own words). */
const SKIP = /^(data|services)\//;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (CODE.test(name) || name.endsWith(".json") || name.endsWith(".css")) out.push(path);
  }
  return out;
}

function resolveImport(from, spec) {
  let base;
  if (spec.startsWith("@/")) base = join(ROOT, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return null; // a package: not our copy
  for (const candidate of [base, ...[".ts", ".tsx", ".mjs", ".js", ".json"].map(ext => base + ext), ...["index.ts", "index.tsx"].map(i => join(base, i))]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Characters in one file's strings, and the files it imports. */
export function fileStrings(path) {
  const text = readFileSync(path, "utf8"), strings = [], imports = [];
  if (path.endsWith(".json")) {
    const visit = v => { if (typeof v === "string") strings.push(v); else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => { strings.push(k); visit(x); }); };
    visit(JSON.parse(text));
    return { strings, imports };
  }
  if (path.endsWith(".css")) {
    for (const m of text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/"([^"\n]*)"|'([^'\n]*)'/g)) strings.push(m[1] ?? m[2]);
    return { strings, imports };
  }
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = node => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const parent = node.parent;
      if (parent && (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isExternalModuleReference(parent) ||
          (ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword))) imports.push(node.text);
      else strings.push(node.text);
    } else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) strings.push(node.text);
    else if (ts.isJsxText(node)) strings.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { strings, imports };
}

/** Every file RESOLUTE's pages read their words from (repo-relative, sorted). */
export function resoluteFiles() {
  const seen = new Set(), queue = ROOTS.flatMap(r => walk(join(ROOT, r)));
  while (queue.length) {
    const path = queue.pop();
    if (seen.has(path) || SKIP.test(relative(ROOT, path))) continue;
    seen.add(path);
    if (!CODE.test(path)) continue;
    for (const spec of fileStrings(path).imports) { const next = resolveImport(path, spec); if (next && !seen.has(next)) queue.push(next); }
  }
  return [...seen].filter(p => !p.includes("/node_modules/")).map(p => relative(ROOT, p)).sort();
}

/** The characters (code points ≥ U+00A0, beyond ASCII) RESOLUTE's strings use, sorted. Line breaks and controls are left out. */
export function resoluteCharacters(files = resoluteFiles()) {
  const chars = new Set();
  for (const file of files) for (const s of fileStrings(join(ROOT, file)).strings) for (const ch of s) if (ch.codePointAt(0) >= 0xa0) chars.add(ch);
  return [...chars].sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const chars = resoluteCharacters();
  console.log(process.argv.includes("--count") ? String(chars.length) : chars.join(""));
}
