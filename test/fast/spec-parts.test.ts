// The spec check (docs/spec/README.md, ADR 0044). docs/spec/ holds the
// philosophy, the design patterns, the modules and one or more claims files,
// each listed in the index, and each claim in a claims file is backed: it links every test file whose test or subtest is
// titled with the claim's id, or, with none, says how it is checked without one. The
// check reads one way only, from a claim to its tests: a test may carry an id
// no claim names, so the check never asks for a claim to be written to match a
// test. It reads the working tree; whose text counts is not its job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const specDir = join(root, 'docs', 'spec');

export const DOCUMENTS = ['01-philosophy.md', '02-design-patterns.md', '03-modules.md'];
const CLAIMS_FILE = /^04-claims-[a-z0-9-]+\.md$/;
const INDEX = '## Documents';
// A claim starts a line: its id in bold with a full stop, such as **C1.** or **WH12.**
const CLAIM = /^\*\*([A-Z]{1,3}\d+)\.\*\*/;
// How a claim with no test says it is checked.
const UNTESTED = /\b(Checked by hand|Checked in CI):\s*\S/;
// A Markdown link's target.
const LINK = /\]\(([^)\s#]+)(?:#[^)]*)?\)/g;
// A test or a subtest and the ids that lead its title, such as
// test('C21 C30 a run changes ...' or t.test('MC8 on Windows ...'.
const TITLE = /^[ \t]*(?:(?:await[ \t]+)?t\.)?test\(\s*(['"`])((?:[A-Z]{1,3}\d+[a-z]? )+)/gm;

/** The ids that lead each test or subtest title in a test file's source. */
export function titleIds(source: string): Set<string> {
  const ids = new Set<string>();
  for (const m of source.matchAll(TITLE)) for (const id of m[2].trim().split(/\s+/)) ids.add(id);
  return ids;
}

/** One claim: its id and the paragraph it starts, up to the next blank line or claim. */
export function claimsOf(text: string): { id: string; text: string }[] {
  const lines = text.split(/\r?\n/);
  const out: { id: string; text: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = CLAIM.exec(lines[i]);
    if (!m) continue;
    let j = i;
    while (j + 1 < lines.length && lines[j + 1].trim() !== '' && !CLAIM.test(lines[j + 1])) j++;
    out.push({ id: m[1], text: lines.slice(i, j + 1).join('\n') });
  }
  return out;
}

export interface Tree {
  /** The index, docs/spec/README.md, or null when it is missing. */
  readme: string | null;
  /** The files at the top of docs/spec/. */
  files: string[];
  /** The folders in docs/spec/. */
  folders: string[];
  /** Each claims file's text, by its name. */
  claims: Record<string, string>;
  /** Each test file's source, by its repo-relative path. */
  tests: Record<string, string>;
}

/** One problem line per fault, none when the specs are whole. */
export function specProblems(tree: Tree): string[] {
  const problems: string[] = [];
  if (tree.readme === null) return ['docs/spec/README.md: missing. Restore the index of the spec documents.'];
  const lines = tree.readme.split(/\r?\n/);
  const start = lines.indexOf(INDEX);
  if (start < 0) problems.push(`docs/spec/README.md: no "${INDEX}" section. Add it, with a line linking each document.`);
  const section = start < 0 ? [] : lines.slice(start + 1);
  const end = section.findIndex((l) => l.startsWith('## '));
  const listed = (end < 0 ? section : section.slice(0, end)).join('\n');
  for (const d of tree.folders) problems.push(`docs/spec/${d}/: a folder. The specs are one set of documents; fold what it holds into them, then delete it.`);
  for (const d of DOCUMENTS) if (!tree.files.includes(d)) problems.push(`docs/spec/${d}: missing. The specs hold the philosophy, the design patterns and the modules.`);
  const claimsFiles = tree.files.filter((f) => CLAIMS_FILE.test(f));
  if (claimsFiles.length === 0) problems.push('docs/spec/: no claims file. Add one named 04-claims-<area>.md.');
  for (const f of tree.files) {
    if (f === 'README.md') continue;
    if (!DOCUMENTS.includes(f) && !CLAIMS_FILE.test(f)) problems.push(`docs/spec/${f}: not one of the spec documents. Fold it into them, or name a claims file 04-claims-<area>.md.`);
    else if (start >= 0 && !listed.includes(`](${f})`)) problems.push(`docs/spec/${f}: not listed under "${INDEX}". Add a line linking ${f}.`);
  }
  const seen = new Map<string, string>();
  for (const f of claimsFiles) {
    const where = `docs/spec/${f}`;
    const text = tree.claims[f] ?? '';
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith('**') && !CLAIM.test(line)) problems.push(`${where}: "${line.slice(0, 40)}" starts like a claim the check cannot read. Write its id in bold with a full stop, such as **C1.**, or start the line another way.`);
    }
    for (const claim of claimsOf(text)) {
      const before = seen.get(claim.id);
      if (before) problems.push(`${where}: ${claim.id} is also defined in ${before}. Give one of them an id no claim has used.`);
      seen.set(claim.id, where);
      const links = [...claim.text.matchAll(LINK)]
        .map((m) => relative(root, resolve(specDir, m[1])).split(sep).join('/'))
        .filter((p) => p.endsWith('.test.ts'));
      if (links.length === 0 && !UNTESTED.test(claim.text)) problems.push(`${where}: ${claim.id} links no test file. Link the test titled ${claim.id}, or say "Checked by hand:" or "Checked in CI:" and how.`);
      for (const p of links) {
        const source = tree.tests[p];
        if (source === undefined) problems.push(`${where}: ${claim.id} links ${p}, which does not exist. Link the file that holds its test.`);
        else if (!titleIds(source).has(claim.id)) problems.push(`${where}: ${claim.id} links ${p}, where no test title starts with ${claim.id}. Link the file whose test carries the id, or title the test with it.`);
      }
      for (const [p, source] of Object.entries(tree.tests)) {
        if (!links.includes(p) && titleIds(source).has(claim.id)) problems.push(`${where}: ${claim.id} does not link ${p}, where a test title starts with ${claim.id}. Link that file too.`);
      }
    }
  }
  return problems;
}

// Every *.test.ts under a repo folder, as repo-relative paths.
function testFiles(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? testFiles(`${dir}/${e.name}`) : e.name.endsWith('.test.ts') ? [`${dir}/${e.name}`] : [],
  );
}

function realTree(): Tree {
  const entries = existsSync(specDir) ? readdirSync(specDir, { withFileTypes: true }) : [];
  const files = entries.filter((e) => !e.isDirectory()).map((e) => e.name);
  const readme = join(specDir, 'README.md');
  return {
    readme: existsSync(readme) ? readFileSync(readme, 'utf8') : null,
    files,
    folders: entries.filter((e) => e.isDirectory()).map((e) => e.name),
    claims: Object.fromEntries(files.filter((f) => CLAIMS_FILE.test(f)).map((f) => [f, readFileSync(join(specDir, f), 'utf8')])),
    tests: Object.fromEntries(testFiles('test').map((p) => [p, readFileSync(join(root, p), 'utf8')])),
  };
}

test('SP1 the real specs are whole: every document is listed, and every claim is backed', () => {
  const tree = realTree();
  assert.ok(Object.keys(tree.claims).length > 0, 'docs/spec/ holds no claims file');
  assert.deepEqual(specProblems(tree), []);
});

// A small tree that passes, changed one fault at a time.
const TESTS: Record<string, string> = {
  'test/fast/a.test.ts': "test('A1 A2 one test backs two claims', () => {});\n  await t.test('A3 a subtest carries its own', () => {});\n  t.test('the rest of a subtest title, A9 inside it, carries none', () => {});\n",
  'test/docker/b.test.ts': "test(\n  'A2 a title on the next line', () => {});\n",
};
const CLAIMS = [
  '# Example claims',
  '',
  '**A1.** One. Test: [`a.test.ts`](../../test/fast/a.test.ts).',
  '',
  '**A2.** Two, over two lines,',
  'still the same claim. Tests: [`a.test.ts`](../../test/fast/a.test.ts), [`b.test.ts`](../../test/docker/b.test.ts#L1).',
  '',
  '**A4.** Four. Checked by hand: once, in the pull request that added it.',
  '',
  '**A5.** Five. Checked in CI: the suite job.',
  '',
].join('\n');
const README = '# Specs\n\n## Documents\n\n- [Philosophy](01-philosophy.md)\n- [Design patterns](02-design-patterns.md)\n- [Modules](03-modules.md)\n- [Example claims](04-claims-example.md)\n\n## Writing\n';
const tree = (change: Partial<Tree> = {}): Tree => ({
  readme: README,
  files: ['README.md', ...DOCUMENTS, '04-claims-example.md'],
  folders: [],
  claims: { '04-claims-example.md': CLAIMS },
  tests: TESTS,
  ...change,
});
const withClaims = (text: string): Partial<Tree> => ({ claims: { '04-claims-example.md': text } });

test('SP2 a well-formed tree passes: two ids on one title, an id on a subtest, a title on the next line, a line anchor, a claim over two lines, hand and CI checks', () => {
  assert.deepEqual([...titleIds(TESTS['test/fast/a.test.ts'])].sort(), ['A1', 'A2', 'A3']);
  assert.deepEqual(claimsOf(CLAIMS).map((c) => c.id), ['A1', 'A2', 'A4', 'A5']);
  assert.deepEqual(specProblems(tree()), []);
  assert.deepEqual(specProblems(tree({ readme: README.replace(/\n/g, '\r\n'), ...withClaims(CLAIMS.replace(/\n/g, '\r\n')) })), []);
});

test('SP3 each fault is a problem that names its way out', () => {
  const one = (change: Partial<Tree>, expected: RegExp) => {
    const problems = specProblems(tree(change));
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0], expected);
    assert.match(problems[0], /\. [A-Z]/, 'the problem says what to do next');
  };
  one({ readme: null }, /README\.md: missing/);
  one({ readme: README.replace('## Documents', '## Parts') }, /no "## Documents" section/);
  one({ readme: README.replace('- [Modules](03-modules.md)\n', '') }, /03-modules\.md: not listed/);
  one({ folders: ['run'] }, /docs\/spec\/run\/: a folder/);
  one({ files: ['README.md', ...DOCUMENTS, '04-claims-example.md', '0001-old.md'] }, /0001-old\.md: not one of the spec documents/);
  one({ files: ['README.md', ...DOCUMENTS.slice(1), '04-claims-example.md'], readme: README.replace('- [Philosophy](01-philosophy.md)\n', '') }, /01-philosophy\.md: missing/);
  one({ files: ['README.md', ...DOCUMENTS], claims: {} }, /no claims file/);
  one(withClaims(`${CLAIMS}\n**A6.** Six, with nothing behind it.\n`), /A6 links no test file/);
  one(withClaims(`${CLAIMS}\n**A7.** Seven, said to be checked by hand, with no how. Checked by hand:\n`), /A7 links no test file/);
  one(withClaims(`${CLAIMS}\n**A9.** Nine. Test: [\`a.test.ts\`](../../test/fast/a.test.ts).\n`), /A9 links test\/fast\/a\.test\.ts, where no test title/);
  one(withClaims(`${CLAIMS}\n**A8.** Eight. Test: [\`gone.test.ts\`](../../test/fast/gone.test.ts).\n`), /A8 links test\/fast\/gone\.test\.ts, which does not exist/);
  one(withClaims(`${CLAIMS}\n**A1.** One again. Test: [\`a.test.ts\`](../../test/fast/a.test.ts).\n`), /A1 is also defined in/);
  one(withClaims(`${CLAIMS}\n**A10a.** A claim the check cannot read.\n`), /"\*\*A10a\.\*\* A claim the check cannot read\." starts like a claim the check cannot read/);
  one(withClaims(CLAIMS.replace(', [`b.test.ts`](../../test/docker/b.test.ts#L1)', '')), /A2 does not link test\/docker\/b\.test\.ts, where a test title starts with A2/);
  one(withClaims(CLAIMS.replace('**A4.** Four. Checked by hand: once, in the pull request that added it.\n\n**A5.**', '**A6.** Six, with nothing behind it.\n**A5.**')), /A6 links no test file/);
  one(
    {
      readme: README.replace('\n\n## Writing', '\n- [Other claims](04-claims-other.md)\n\n## Writing'),
      files: ['README.md', ...DOCUMENTS, '04-claims-example.md', '04-claims-other.md'],
      claims: { '04-claims-example.md': CLAIMS, '04-claims-other.md': '**A4.** Four, in a second file. Checked in CI: the suite job.\n' },
    },
    /04-claims-other\.md: A4 is also defined in docs\/spec\/04-claims-example\.md/,
  );
});
