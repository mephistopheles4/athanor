// The spec check (docs/spec/README.md, ADR 0044). Each part under docs/spec/
// has its four documents and a line in the index, and each claim in a part's
// 04-claims.md is backed: it links every test file whose test or subtest is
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

export const DOCUMENTS = ['01-philosophy.md', '02-design-patterns.md', '03-modules.md', '04-claims.md'];
const PARTS = '## Parts';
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
  /** Each folder under docs/spec/ and the files in it. */
  parts: Record<string, string[]>;
  /** Files at the top of docs/spec/ besides the folders. */
  loose: string[];
  /** Each part's 04-claims.md text, by part. */
  claims: Record<string, string>;
  /** Each test file's source, by its repo-relative path. */
  tests: Record<string, string>;
}

/** One problem line per fault, none when the specs are whole. */
export function specProblems(tree: Tree): string[] {
  const problems: string[] = [];
  if (tree.readme === null) return ['docs/spec/README.md: missing. Restore the index of parts.'];
  const lines = tree.readme.split(/\r?\n/);
  const start = lines.indexOf(PARTS);
  if (start < 0) problems.push(`docs/spec/README.md: no "${PARTS}" section. Add it, with a line linking each part's 01-philosophy.md.`);
  const section = start < 0 ? [] : lines.slice(start + 1);
  const end = section.findIndex((l) => l.startsWith('## '));
  const listed = (end < 0 ? section : section.slice(0, end)).join('\n');
  for (const f of tree.loose) {
    if (f !== 'README.md') problems.push(`docs/spec/${f}: a file outside a part. Move what it says into a part's documents, then delete it.`);
  }
  const seen = new Map<string, string>();
  for (const [part, files] of Object.entries(tree.parts)) {
    if (start >= 0 && !listed.includes(`](${part}/01-philosophy.md)`)) problems.push(`docs/spec/${part}/: not listed under "${PARTS}". Add a line linking ${part}/01-philosophy.md.`);
    for (const d of DOCUMENTS) if (!files.includes(d)) problems.push(`docs/spec/${part}/${d}: missing. Each part has the four documents.`);
    for (const f of files) if (!DOCUMENTS.includes(f)) problems.push(`docs/spec/${part}/${f}: not one of the four documents. Fold it into them, or ask the owner before adding a fifth.`);
    const where = `docs/spec/${part}/04-claims.md`;
    for (const line of (tree.claims[part] ?? '').split(/\r?\n/)) {
      if (line.startsWith('**') && !CLAIM.test(line)) problems.push(`${where}: "${line.slice(0, 40)}" starts like a claim the check cannot read. Write its id in bold with a full stop, such as **C1.**, or start the line another way.`);
    }
    for (const claim of claimsOf(tree.claims[part] ?? '')) {
      const before = seen.get(claim.id);
      if (before) problems.push(`${where}: ${claim.id} is also defined in ${before}. Give one of them an id no claim has used.`);
      seen.set(claim.id, where);
      const links = [...claim.text.matchAll(LINK)]
        .map((m) => relative(root, resolve(specDir, part, m[1])).split(sep).join('/'))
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
  const parts: Record<string, string[]> = {};
  const claims: Record<string, string> = {};
  for (const e of entries.filter((e) => e.isDirectory())) {
    parts[e.name] = readdirSync(join(specDir, e.name));
    const c = join(specDir, e.name, '04-claims.md');
    if (existsSync(c)) claims[e.name] = readFileSync(c, 'utf8');
  }
  const readme = join(specDir, 'README.md');
  return {
    readme: existsSync(readme) ? readFileSync(readme, 'utf8') : null,
    parts,
    loose: entries.filter((e) => !e.isDirectory()).map((e) => e.name),
    claims,
    tests: Object.fromEntries(testFiles('test').map((p) => [p, readFileSync(join(root, p), 'utf8')])),
  };
}

test('SP1 the real specs are whole: every part is listed with its four documents, and every claim is backed', () => {
  const tree = realTree();
  assert.ok(Object.keys(tree.parts).length > 0, 'docs/spec/ holds no part');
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
  '**A1.** One. Test: [`a.test.ts`](../../../test/fast/a.test.ts).',
  '',
  '**A2.** Two, over two lines,',
  'still the same claim. Tests: [`a.test.ts`](../../../test/fast/a.test.ts), [`b.test.ts`](../../../test/docker/b.test.ts#L1).',
  '',
  '**A4.** Four. Checked by hand: once, in the pull request that added it.',
  '',
  '**A5.** Five. Checked in CI: the suite job.',
  '',
].join('\n');
const tree = (change: Partial<Tree> = {}): Tree => ({
  readme: '# Specs\n\n## Parts\n\n- [Example](example/01-philosophy.md) — a part.\n\n## Writing\n',
  parts: { example: [...DOCUMENTS] },
  loose: ['README.md'],
  claims: { example: CLAIMS },
  tests: TESTS,
  ...change,
});

test('SP2 a well-formed tree passes: two ids on one title, an id on a subtest, a title on the next line, a line anchor, a claim over two lines, hand and CI checks', () => {
  assert.deepEqual([...titleIds(TESTS['test/fast/a.test.ts'])].sort(), ['A1', 'A2', 'A3']);
  assert.deepEqual(claimsOf(CLAIMS).map((c) => c.id), ['A1', 'A2', 'A4', 'A5']);
  assert.deepEqual(specProblems(tree()), []);
  assert.deepEqual(specProblems(tree({ readme: tree().readme!.replace(/\n/g, '\r\n'), claims: { example: CLAIMS.replace(/\n/g, '\r\n') } })), []);
});

test('SP3 each fault is a problem that names its way out', () => {
  const one = (change: Partial<Tree>, expected: RegExp) => {
    const problems = specProblems(tree(change));
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0], expected);
    assert.match(problems[0], /\. [A-Z]/, 'the problem says what to do next');
  };
  one({ readme: null }, /README\.md: missing/);
  one({ readme: '# Specs\n\n- [Example](example/01-philosophy.md)\n' }, /no "## Parts" section/);
  one({ readme: '# Specs\n\n## Parts\n\nNone.\n' }, /example\/: not listed/);
  one({ loose: ['README.md', '0001-old.md'] }, /0001-old\.md: a file outside a part/);
  one({ parts: { example: DOCUMENTS.slice(1) } }, /01-philosophy\.md: missing/);
  one({ parts: { example: [...DOCUMENTS, '05-more.md'] } }, /05-more\.md: not one of the four/);
  one({ claims: { example: `${CLAIMS}\n**A6.** Six, with nothing behind it.\n` } }, /A6 links no test file/);
  one({ claims: { example: `${CLAIMS}\n**A7.** Seven, said to be checked by hand, with no how. Checked by hand:\n` } }, /A7 links no test file/);
  one({ claims: { example: `${CLAIMS}\n**A9.** Nine. Test: [\`a.test.ts\`](../../../test/fast/a.test.ts).\n` } }, /A9 links test\/fast\/a\.test\.ts, where no test title/);
  one({ claims: { example: `${CLAIMS}\n**A8.** Eight. Test: [\`gone.test.ts\`](../../../test/fast/gone.test.ts).\n` } }, /A8 links test\/fast\/gone\.test\.ts, which does not exist/);
  one({ claims: { example: `${CLAIMS}\n**A1.** One again. Test: [\`a.test.ts\`](../../../test/fast/a.test.ts).\n` } }, /A1 is also defined in/);
  one({ claims: { example: `${CLAIMS}\n**A10a.** A claim the check cannot read.\n` } }, /"\*\*A10a\.\*\* A claim the check cannot read\." starts like a claim the check cannot read/);
  one({ claims: { example: CLAIMS.replace(', [`b.test.ts`](../../../test/docker/b.test.ts#L1)', '') } }, /A2 does not link test\/docker\/b\.test\.ts, where a test title starts with A2/);
  one({ claims: { example: CLAIMS.replace('**A4.** Four. Checked by hand: once, in the pull request that added it.\n\n**A5.**', '**A6.** Six, with nothing behind it.\n**A5.**') } }, /A6 links no test file/);
  one(
    {
      readme: '# Specs\n\n## Parts\n\n- [Example](example/01-philosophy.md)\n- [Other](other/01-philosophy.md)\n',
      parts: { example: [...DOCUMENTS], other: [...DOCUMENTS] },
      claims: { example: CLAIMS, other: '**A4.** Four, in a second part. Checked in CI: the suite job.\n' },
    },
    /other\/04-claims\.md: A4 is also defined in docs\/spec\/example/,
  );
});
