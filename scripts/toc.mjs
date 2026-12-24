#!/usr/bin/env node
// Source: the-pact da2e709ff160fd921c33a228db4e4df6bb347513
// Writes each long doc's table of contents from its headings (PACT-78).
//
//   node <this file>           write every covered doc whose table is missing or stale
//   node <this file> --check   write nothing; list each doc that is off, exit 1 if any
//
// A doc is covered when it is a tracked Markdown file of over maxUncoveredLines
// lines (100 by default), its table not counted, and outside the exclude list
// (EXCLUDED by default, below). Its table sits between the TOC_OPEN and
// TOC_CLOSE lines, just before its first top-level H2, and links each top-level
// H2 and H3 by GitHub's anchor. Run the script after a heading change.
//
// The script is portable (PACT-84): another repo vendors this file
// unchanged, and its own toc.config.json, beside the file, sets the threshold
// and the exclusions. A copy carries a Source line at line 2, naming the pact
// commit it came from, and then refuses to run without a config. The defaults
// are the pact's own.
//
// Importing this module reads no file and starts no process. Run as a script,
// it finds the repo root with git, from the folder the script sits in, and
// lists the tracked files from there.
//
// Headings come from the mdast tree (mdast-util-from-markdown), so a heading
// line inside a fence is text and a YAML front matter block is not a heading,
// as on GitHub. Anchors come from github-slugger, which follows GitHub's anchor
// rules and counts every heading, a nested one too. The packages load from
// pact/deps in the folder above the script's folder: pact/deps here, and in a
// vendoring repo, whose script folder sits directly under its root, its own
// copy of pact/deps/package.json and its lockfile. A run with no packages
// exits 2.
//
// Node 24, ESM.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOC_OPEN = '<!-- toc -->';
export const TOC_CLOSE = '<!-- /toc -->';
/** A doc is covered once it has more lines than this, its table not counted. */
export const MAX_UNCOVERED_LINES = 100;

/**
 * Paths left out, repo-relative with forward slashes: a prefix ends in '/'.
 * The logs and ADRs (the issue's own exclusions), test fixtures, which must
 * stay byte for byte, and what sessions load whole: the rules file,
 * AGENTS.md (CLAUDE.md imports it), the agents and the
 * commands. And README.md, written for people. Anthropic's guidance asks for a
 * table in reference files a model may read only in part (ADR 0168).
 */
export const EXCLUDED = Object.freeze(['docs/log/', 'docs/adr/', 'gates/tests/fixtures/', 'pact/rules.md', 'pact/agents/', 'pact/commands/', 'AGENTS.md', 'README.md']);

/** What a config holds when a key is left out: this repo's own values. */
export const DEFAULTS = Object.freeze({ maxUncoveredLines: MAX_UNCOVERED_LINES, exclude: EXCLUDED });

/** The config file's name, kept in the folder that holds the script. */
export const CONFIG_FILE = 'toc.config.json';

/** The line a vendored copy carries at line 2: the pact commit it came from. */
export const SOURCE_LINE = /^\/\/ Source: the-pact [0-9a-f]{7,40}$/;

/** What to do after each refusal and each kind of finding, printed on the line after it. */
export const NEXT_FOR = Object.freeze({
  'toc/deps': 'NEXT: run npm ci --prefix pact/deps --ignore-scripts at the repo root, with the script\'s folder directly under the root (a vendoring repo first copies pact/deps/package.json and its lockfile from the pact), then run again.',
  'toc/git': 'NEXT: run git rev-parse --show-toplevel in the script\'s folder, fix what it reports, then run again.',
  'toc/config-missing': `NEXT: put a ${CONFIG_FILE} beside the script, {} for the pact's defaults or this repo's own maxUncoveredLines and exclude, then run again.`,
  'toc/config': `NEXT: correct ${CONFIG_FILE}, beside the script: one JSON object that may hold maxUncoveredLines (an integer of at least 1) and exclude (an array of path strings), and nothing else. Then run again.`,
  'toc/config-read': `NEXT: make ${CONFIG_FILE}, beside the script, a file this account can read, then run again.`,
  'toc/off': 'NEXT: run the script again without --check, which writes or removes these tables, then commit what it changed.',
  'toc/unclosed': `NEXT: in each doc named with no ${TOC_CLOSE}, put that line on its own after the table, or delete the ${TOC_OPEN} line, then run again.`,
});

/** A run that can't go on: the message is the REFUSED line to print, and `rule` names its NEXT_FOR line. */
export class Refusal extends Error {
  /** @param {keyof typeof NEXT_FOR} rule @param {string} why */
  constructor(rule, why) {
    super(`REFUSED ${rule}: ${why}`);
    this.rule = rule;
  }
}

/** @type {{ tree: (text: string) => any, toString: (node: any, options?: object) => string, Slugger: any, slug: (text: string) => string } | undefined} */
let libs;

/** The packages, loaded on first use from pact/deps in the folder above this file's folder. Throws a Refusal. */
function deps() {
  if (libs) return libs;
  try {
    const req = createRequire(fileURLToPath(new URL('../pact/deps/package.json', import.meta.url)));
    const { fromMarkdown } = req('mdast-util-from-markdown');
    const { frontmatter } = req('micromark-extension-frontmatter');
    const { frontmatterFromMarkdown } = req('mdast-util-frontmatter');
    const yamlOnly = { extensions: [frontmatter('yaml')], mdastExtensions: [frontmatterFromMarkdown('yaml')] };
    libs = {
      tree: text => fromMarkdown(text, yamlOnly),
      toString: req('mdast-util-to-string').toString,
      Slugger: req('github-slugger').default,
      slug: req('github-slugger').slug,
    };
  } catch {
    throw new Refusal('toc/deps', 'its npm packages would not load from pact/deps in the folder above the script\'s folder');
  }
  return libs;
}

/** The text's own line ending: CRLF when its first line ends in one. */
const eolOf = text => (/^[^\n]*\r\n/.test(text) ? '\r\n' : '\n');

/** The text's lines, without their line endings. */
const linesOf = text => text.split(/\r?\n/);

/** Every node of the tree, depth first, in document order. */
function* walk(node) {
  yield node;
  for (const child of node.children ?? []) yield* walk(child);
}

/** Where the table sits, each marker its own top-level HTML block: the open and close line indexes, or null when there is none. */
function tocSpan(tree) {
  const marks = tree.children.filter(n => n.type === 'html' && (n.value === TOC_OPEN || n.value === TOC_CLOSE));
  const open = marks.find(n => n.value === TOC_OPEN);
  if (!open) return null;
  const close = marks.find(n => n.value === TOC_CLOSE && n.position.start.offset > open.position.start.offset);
  if (!close) throw new Error(`${TOC_OPEN} with no ${TOC_CLOSE}`);
  return { open: open.position.start.line - 1, close: close.position.start.line - 1 };
}

/** The text with its table, and the one blank line after it, taken out. */
export function stripToc(text) {
  const span = tocSpan(deps().tree(text));
  if (!span) return text;
  const eol = eolOf(text);
  const lines = linesOf(text);
  const after = lines[span.close + 1] === '' && span.close + 1 < lines.length - 1 ? 2 : 1;
  lines.splice(span.open, span.close - span.open + after);
  return lines.join(eol);
}

/** GitHub's anchor for heading text, before the repeat suffix. */
export const slug = text => deps().slug(text);

/** A heading's text as written, links reduced to their text: the table's link label. It is cut from the source, not built from the tree, because the label keeps code spans and emphasis as written, which the tree's text drops. */
const label = (text, node) => {
  if (!node.children.length) return '';
  // The parser's offsets leave out a leading byte order mark; the text keeps it.
  const bom = text.startsWith('\uFEFF') ? 1 : 0;
  const raw = text.slice(node.children[0].position.start.offset + bom, node.children.at(-1).position.end.offset + bom);
  return raw.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
};

/** Each heading outside the table: level, text as written, anchor (repeats suffixed as GitHub does), its first line's index, and `top`, true when it is a top-level block rather than inside a list or quote. */
export function headings(text) {
  const { toString, Slugger } = deps();
  const tree = deps().tree(text);
  const span = tocSpan(tree);
  const slugger = new Slugger();
  const out = [];
  for (const node of walk(tree)) {
    if (node.type !== 'heading') continue;
    const line = node.position.start.line - 1;
    if (span && line >= span.open && line <= span.close) continue;
    // GitHub slugs the rendered text: code spans and link text kept, image alt and inline HTML tags left out.
    const anchor = slugger.slug(toString(node, { includeImageAlt: false, includeHtml: false }));
    out.push({ level: node.depth, text: label(text, node), anchor, line, top: tree.children.includes(node) });
  }
  return out;
}

/** The table's lines for this text, markers included, or null when it has no top-level H2. A heading inside a list or quote gets no line. */
export function tocBlock(text) {
  const hs = headings(text).filter(h => h.top && (h.level === 2 || h.level === 3));
  if (!hs.some(h => h.level === 2)) return null;
  const items = hs.map(h => `${h.level === 3 ? '  ' : ''}- [${h.text}](#${h.anchor})`);
  return [TOC_OPEN, '', ...items, '', TOC_CLOSE];
}

/** The text with its table written: replaced in place, or put before the first top-level H2 with a blank line after. */
export function withToc(text) {
  const block = tocBlock(text);
  if (!block) return stripToc(text);
  const eol = eolOf(text);
  const lines = linesOf(text);
  const span = tocSpan(deps().tree(text));
  if (span) {
    lines.splice(span.open, span.close - span.open + 1, ...block);
    return lines.join(eol);
  }
  const first = headings(text).find(h => h.level === 2 && h.top);
  if (!first) return text;
  lines.splice(first.line, 0, ...block, '');
  return lines.join(eol);
}

/** Lines in the text with its table taken out, counted as an editor numbers them. */
const lineCount = text => {
  const t = stripToc(text);
  const n = linesOf(t).length;
  return /\r?\n$/.test(t) ? n - 1 : n;
};

/** Whether an exclude entry names the path: a folder prefix ends in '/', an entry that starts with two stars and a slash names a file in any folder, the root included, and any other entry is one file. */
const excludes = (entry, path) => (entry.endsWith('/') ? path.startsWith(entry) : entry.startsWith('**/') ? path === entry.slice(3) || path.endsWith(entry.slice(2)) : path === entry);

/** Whether a tracked file gets a table: Markdown, over the config's maxUncoveredLines lines without its table, outside its exclude list. */
export function covered(path, text, config = DEFAULTS) {
  if (!path.endsWith('.md')) return false;
  if (config.exclude.some(e => excludes(e, path))) return false;
  return lineCount(text) > config.maxUncoveredLines;
}

/** The config from its file's text, its left-out keys at their defaults. Throws a Refusal. */
export function parseConfig(text) {
  let raw;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch (e) {
    throw new Refusal('toc/config', `${CONFIG_FILE}: not valid JSON: ${e.message}`);
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Refusal('toc/config', `${CONFIG_FILE}: not an object`);
  for (const key of Object.keys(raw)) if (!Object.hasOwn(DEFAULTS, key)) throw new Refusal('toc/config', `${CONFIG_FILE}: ${key}: unknown key`);
  const { maxUncoveredLines = DEFAULTS.maxUncoveredLines, exclude = DEFAULTS.exclude } = raw;
  if (!Number.isInteger(maxUncoveredLines) || maxUncoveredLines < 1) throw new Refusal('toc/config', `${CONFIG_FILE}: maxUncoveredLines: must be an integer of at least 1`);
  if (!Array.isArray(exclude) || exclude.some(e => typeof e !== 'string')) throw new Refusal('toc/config', `${CONFIG_FILE}: exclude: must be an array of strings`);
  return { maxUncoveredLines, exclude };
}

/** What is off in one file, its line and the NEXT_FOR key that answers it, or null: a covered file whose table is missing or stale, an uncovered one that holds a table, or an unclosed marker. */
function problem(path, text, config) {
  let has;
  try {
    has = tocSpan(deps().tree(text)) !== null;
  } catch (e) {
    return { line: `${path}: ${e.message}`, rule: 'toc/unclosed' };
  }
  const off = why => ({ line: `${path}: ${why}`, rule: 'toc/off' });
  if (!covered(path, text, config)) return has ? off('holds a table of contents but is not covered') : null;
  if (withToc(text) === text) return null;
  return off(has ? 'table of contents is stale' : 'no table of contents');
}

/** What is off across the files given, a { line, rule } each. Each file is { path, text }. */
export function problems(files, config = DEFAULTS) {
  return files.map(({ path, text }) => problem(path, text, config)).filter(Boolean);
}

/** The tracked Markdown files under `repo`, read: { path, text }. */
export function trackedDocs(repo) {
  return execFileSync('git', ['ls-files', '-z', '--', '*.md'], { cwd: repo, encoding: 'utf8', env: gitEnv() })
    .split('\0')
    .filter(Boolean)
    .map(path => ({ path, text: readFileSync(join(repo, path), 'utf8') }));
}

/** The environment for a git call that finds its repo from the folder it runs in: the variables git exports to a hook, which name another repo or index, are left out. */
const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|PREFIX)$/i.test(k)));

/** The repo root git reports from `folder`, or null when git is missing or the folder is in no work tree. */
function repoRoot(folder) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: folder, encoding: 'utf8', env: gitEnv(), stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

/** The config beside the script: its file's, or the defaults when there is none and this is no vendored copy. Throws a Refusal. */
function loadConfig(folder, script) {
  let text;
  try {
    text = readFileSync(join(folder, CONFIG_FILE), 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Refusal('toc/config-read', `${CONFIG_FILE}: not readable: ${e.code ?? e.message}`);
    if (SOURCE_LINE.test(linesOf(readFileSync(script, 'utf8'))[1] ?? '')) throw new Refusal('toc/config-missing', `${CONFIG_FILE}: missing in a vendored copy`);
    return DEFAULTS;
  }
  return parseConfig(text);
}

function main(argv) {
  try {
    return run(argv);
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    console.log(e.message);
    console.log(NEXT_FOR[e.rule]);
    return 2;
  }
}

/** The run itself: the exit code. Throws a Refusal before it writes anything. */
function run(argv) {
  deps();
  const script = fileURLToPath(import.meta.url);
  const folder = dirname(script);
  const repo = repoRoot(folder);
  if (!repo) throw new Refusal('toc/git', "git finds no work tree at the script's folder");
  const config = loadConfig(folder, script);
  const check = argv.includes('--check');
  const files = trackedDocs(repo);
  if (check) {
    const off = problems(files, config);
    for (const { line } of off) console.log(line);
    for (const rule of new Set(off.map(o => o.rule))) console.log(NEXT_FOR[rule]);
    return off.length ? 1 : 0;
  }
  let code = 0;
  for (const { path, text } of files) {
    let next;
    try {
      next = covered(path, text, config) ? withToc(text) : stripToc(text);
    } catch (e) {
      console.log(`${path}: ${e.message}`);
      code = 1;
      continue;
    }
    if (next !== text) {
      writeFileSync(join(repo, path), next);
      console.log(`wrote ${path}`);
    }
  }
  if (code) console.log(NEXT_FOR['toc/unclosed']);
  return code;
}


/** True when this file is the script node was started with, compared by real path (macOS reaches /var through /private/var). */
const startedAsScript = () => {
  try {
    const self = fileURLToPath(import.meta.url);
    if (!process.argv[1]) return false;
    if (resolve(process.argv[1]) === self) return true;
    // Only a script of this file's name is looked up on disk, so an importer touches no file.
    return basename(process.argv[1]) === basename(self) && realpathSync(process.argv[1]) === realpathSync(self);
  } catch {
    return false;
  }
};
if (startedAsScript()) process.exit(main(process.argv.slice(2)));
