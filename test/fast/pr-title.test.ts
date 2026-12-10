// The pull request title check (ATH-28): scripts/check-pr-title.mjs, run as
// pr-title.yml runs it, against a fake GitHub. Claims CR1 to CR4 are in
// docs/spec/04-claims-checks-and-release.md.
// One top-level test per acceptance claim.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tempDir, writeFiles } from '../helpers.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const scriptUrl = pathToFileURL(join(root, 'scripts', 'check-pr-title.mjs')).href;

const REPO = 'mephistopheles4/athanor';
const OWNER = 36282106;
const OTHER = 1;

interface Pull {
  title: string;
  body?: string;
  user?: number;
  head?: string;
  headRepo?: string;
  events?: { event: string; rename?: { to: string }; actor?: { id: number } }[];
  commits?: string[];
  files?: Record<string, string>;
}

const lock = (v: string) => JSON.stringify({ name: '@mephistopheles4/athanor', version: v, packages: { '': { version: v } } });
const base = {
  'package.json': JSON.stringify({ name: '@mephistopheles4/athanor', version: '0.4.0' }),
  'package-lock.json': lock('0.4.0'),
  '.release-please-manifest.json': JSON.stringify({ '.': '0.4.0' }),
};

// Runs the check on one pull request, with the base's files in a temporary
// checkout, and returns its exit code and printed lines.
async function check(t: TestContext, p: Pull): Promise<{ code: number; out: string }> {
  const { main } = await import(scriptUrl);
  const dir = tempDir(t);
  writeFiles(dir, base);
  const pull = { title: p.title, body: p.body ?? '', user: { id: p.user ?? OTHER }, head: { sha: 'h'.repeat(40), ref: p.head ?? 'feature', repo: { full_name: p.headRepo ?? REPO } } };
  const files = p.files ?? {};
  const api = {
    pull: async () => pull,
    events: async () => p.events ?? [],
    commits: async () => (p.commits ?? ['fix: one']).map((message, i) => ({ sha: String(i).repeat(40), commit: { message } })),
    files: async () => Object.keys(files).map((filename) => ({ filename })),
    pullsOf: async () => [],
    fileAt: async (path: string) => files[path] ?? null,
  };
  const lines: string[] = [];
  const env = { GITHUB_REPOSITORY: REPO, OWNER_ID: String(OWNER), PR_NUMBER: '7' };
  const code: number = await main({ env, apiFor: () => api, root: dir, print: (s: string) => lines.push(s) });
  return { code, out: lines.join('\n') };
}

test('CR1 a Conventional Commit title passes, and any other is refused with a NEXT: line', async (t) => {
  for (const title of ['feat(ATH-28): keep a release pull request', 'fix: a fix', 'docs(ATH-1): words', 'build(deps): bump the dev-packages group']) {
    const r = await check(t, { title });
    assert.equal(r.code, 0, `${title}: ${r.out}`);
  }
  for (const title of ['ATH-28: keep a release pull request', 'Bump @types/node', 'feature(ATH-28): x', 'feat(ATH-28):x', 'feat(): x']) {
    const r = await check(t, { title });
    assert.equal(r.code, 1, title);
    assert.match(r.out, /REFUSED: #7: the title is no Conventional Commit subject/);
    assert.match(r.out, /\nNEXT: Retitle the pull request/);
  }
});

test('CR2 a major ("!") passes only when the owner\'s account set the title', async (t) => {
  const title = 'feat(ATH-28)!: drop a flag';
  assert.equal((await check(t, { title, user: OWNER })).code, 0);
  const r = await check(t, { title, user: OTHER });
  assert.equal(r.code, 1);
  assert.match(r.out, /marks a major with "!"/);
  // The owner renamed it to the title as it is now.
  assert.equal((await check(t, { title, user: OTHER, events: [{ event: 'renamed', rename: { to: title }, actor: { id: OWNER } }] })).code, 0);
  // The owner renamed it, then someone else set the "!".
  const later = await check(t, { title, user: OWNER, events: [{ event: 'renamed', rename: { to: title }, actor: { id: OTHER } }] });
  assert.equal(later.code, 1);
});

test('CR3 a body or commit that would set the release past the title is refused', async (t) => {
  for (const body of ['BREAKING CHANGE: gone', 'text\nRelease-As: 2.0.0', 'BEGIN_COMMIT_OVERRIDE\nfeat: x\nEND_COMMIT_OVERRIDE', 'fix(ATH-1)!: hidden major']) {
    const r = await check(t, { title: 'fix: x', body });
    assert.equal(r.code, 1, body);
    assert.match(r.out, /the body carries/);
  }
  const r = await check(t, { title: 'fix: x', commits: ['fix: subject only is fine\n\nBREAKING-CHANGE: in the body'] });
  assert.equal(r.code, 1);
  assert.match(r.out, /commit 0{12} carries a BREAKING CHANGE note/);
  // A subject with "!" on the commit's own first line is not read; the title is.
  assert.equal((await check(t, { title: 'fix: x', commits: ['feat!: first line only'] })).code, 0);
});

test('CR4 only release-please\'s pull request moves the version, by one step, and only the owner changes its config', async (t) => {
  const moved = { 'package.json': JSON.stringify({ version: '0.5.0' }), 'package-lock.json': lock('0.5.0'), '.release-please-manifest.json': JSON.stringify({ '.': '0.5.0' }) };
  const release = { title: 'chore(main): release 0.5.0', user: OTHER, head: 'release-please--branches--main', files: moved };
  assert.equal((await check(t, release)).code, 0);

  const fromFeature = await check(t, { ...release, head: 'feature' });
  assert.equal(fromFeature.code, 1);
  assert.match(fromFeature.out, /moves the version in package\.json from 0\.4\.0 to 0\.5\.0, and only release-please's pull request/);

  const fromFork = await check(t, { ...release, headRepo: 'someone/athanor' });
  assert.equal(fromFork.code, 1);

  const jump = await check(t, { ...release, files: { 'package.json': JSON.stringify({ version: '0.6.0' }) } });
  assert.equal(jump.code, 1);
  assert.match(jump.out, /which is no one patch, minor or major step/);

  // The lock's second version moved alone.
  const half = await check(t, { title: 'fix: x', files: { 'package-lock.json': JSON.stringify({ version: '0.4.0', packages: { '': { version: '0.4.1' } } }) } });
  assert.equal(half.code, 1);
  assert.match(half.out, /package-lock\.json from a version that is no MAJOR\.MINOR\.PATCH|package-lock\.json from 0\.4\.0 to a version/);

  // A dependency bump touches the lock and leaves the version alone.
  assert.equal((await check(t, { title: 'build(deps): bump x', files: { 'package-lock.json': lock('0.4.0') } })).code, 0);

  const config = { 'release-please-config.json': '{}' };
  assert.equal((await check(t, { title: 'ci: x', user: OWNER, files: config })).code, 0);
  const notOwner = await check(t, { title: 'ci: x', user: OTHER, files: config });
  assert.equal(notOwner.code, 1);
  assert.match(notOwner.out, /changes release-please-config\.json/);
});
