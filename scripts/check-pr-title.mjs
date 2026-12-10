// The pull request title check (ATH-28), taken from grimoire's
// scripts/release.mjs. Node's own modules only (ADR 0001).
//
//   node scripts/check-pr-title.mjs
//
// The repo squash-merges, so a pull request's title becomes the commit subject
// on main, and release-please reads those subjects to choose the next version:
// feat a minor, fix a patch, a "!" a major, the other types none. This check
// fails a pull request when:
//   - its title is no Conventional Commit subject;
//   - its title marks a major with "!" and the owner's account did not set it;
//   - its body or a commit's body holds a footer or note that release-please
//     reads past the title (BREAKING CHANGE, Release-As, an override block);
//   - it changes release-please-config.json and the owner's account did not
//     open it;
//   - it moves the version and is not release-please's own pull request, or
//     moves it by more than one step.
// It is a mistake guard: GitHub runs this file as the pull request has it, so
// a pull request that edits it is held by review, not by this check.
// Every input comes from the environment, which pr-title.yml fills through
// env:, never through ${{ }} inside run:. The GitHub calls go through makeApi,
// so test/fast/pr-title.test.ts passes a fake one and needs no network.

import { appendFileSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LEVELS = ['patch', 'minor', 'major'];
export const RELEASE_MANIFEST = '.release-please-manifest.json';
export const RELEASE_CONFIG = 'release-please-config.json';
export const VERSION_FILES = ['package.json', 'package-lock.json', RELEASE_MANIFEST];
// release-please's branch for the root package into main, and the name some of
// its versions give it with the component after it. Only these two count.
export const RELEASE_BRANCH_PREFIX = 'release-please--branches--main';
export const RELEASE_BRANCHES = [RELEASE_BRANCH_PREFIX, `${RELEASE_BRANCH_PREFIX}--components--athanor`];

export const TYPES = ['build', 'chore', 'ci', 'docs', 'feat', 'fix', 'perf', 'refactor', 'revert', 'style', 'test'];
const TITLE = new RegExp(`^(${TYPES.join('|')})(?:\\(([A-Za-z0-9][A-Za-z0-9._-]*)\\))?(!)?: \\S`);
const BANG_LINE = new RegExp(`^\\s*(?:${TYPES.join('|')})(?:\\([^)\\n]*\\))?!:`, 'im');

// What release-please reads in a commit's body as a major, a fixed version or
// another commit, past the title: a breaking-change note, a Release-As footer,
// an override or nested-commit block, and a line that is itself a subject
// marked with "!".
export function forcingMarker(text) {
  const t = String(text ?? '');
  if (/BREAKING[ -]CHANGE\s*:/i.test(t)) return 'a BREAKING CHANGE note';
  if (/^Release-As\s*:/im.test(t)) return 'a Release-As footer';
  const block = t.match(/BEGIN_(COMMIT_OVERRIDE|NESTED_COMMIT)/);
  if (block) return `a BEGIN_${block[1]} block`;
  if (BANG_LINE.test(t)) return 'a line marked with "!"';
  return null;
}

// A title, read: its type, scope and whether it marks a major; null when it is
// no Conventional Commit subject.
export function parseTitle(title) {
  const m = String(title ?? '').match(TITLE);
  if (!m) return null;
  return { type: m[1], scope: m[2] ?? null, major: m[3] === '!' };
}

// The account that set the title as it is now: the last renamed event whose
// new title it is, or the pull request's author when none renamed it there.
export function titleSetBy(pull, events) {
  let by = pull.user?.id ?? null;
  for (const e of events) {
    if (e.event === 'renamed' && e.rename?.to === pull.title) by = e.actor?.id ?? null;
  }
  return by;
}

export function bumpVersion(version, level) {
  const m = String(version).match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  const [x, y, z] = m.slice(1).map(Number);
  if (level === 'major') return `${x + 1}.0.0`;
  if (level === 'minor') return `${x}.${y + 1}.0`;
  return `${x}.${y}.${z + 1}`;
}

// The versions a file holds, as one string, or undefined when it is not JSON.
// package-lock.json holds the version twice; both are read.
export function versionIn(file, text) {
  try {
    const json = JSON.parse(text);
    if (file === RELEASE_MANIFEST) return String(json['.']);
    if (file === 'package-lock.json') {
      const top = String(json.version);
      const root = String(json.packages?.['']?.version);
      return top === root ? top : `${top} and ${root}`;
    }
    return String(json.version);
  } catch {
    // The parser's message quotes the file, so it is not passed on.
    return undefined;
  }
}
// A version from a pull request's head is the author's text, so anything but
// MAJOR.MINOR.PATCH is not echoed.
const shown = (v) => (/^\d+\.\d+\.\d+$/.test(String(v)) ? v : 'a version that is no MAJOR.MINOR.PATCH');

// A small GitHub client. get follows every page of a list, on the API's own
// host only.
export function makeApi({ token, repo, base = 'https://api.github.com' }) {
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'athanor-pr-title' };
  if (token) headers.authorization = `Bearer ${token}`;
  const get = async (path) => {
    let url = `${base}${path}`;
    let out = null;
    while (url) {
      const r = await fetch(url, { headers });
      if (!r.ok) throw Object.assign(new Error(`GitHub answered ${r.status} for ${url.replace(base, '')}`), { status: r.status });
      const body = await r.json();
      if (!Array.isArray(body)) return body;
      out = (out ?? []).concat(body);
      const next = (r.headers.get('link') ?? '').match(/<([^>]+)>;\s*rel="next"/);
      if (next && !next[1].startsWith(`${base}/`)) throw new Error('GitHub gave a next page on another host');
      url = next ? next[1] : null;
    }
    return out;
  };
  return {
    pull: (n) => get(`/repos/${repo}/pulls/${n}`),
    events: (n) => get(`/repos/${repo}/issues/${n}/events?per_page=100`),
    commits: (n) => get(`/repos/${repo}/pulls/${n}/commits?per_page=100`),
    files: (n) => get(`/repos/${repo}/pulls/${n}/files?per_page=100`),
    pullsOf: (sha) => get(`/repos/${repo}/commits/${sha}/pulls?per_page=100`),
    // A file's text at a commit, or null when it has none there.
    fileAt: async (path, sha) => {
      try {
        const f = await get(`/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${sha}`);
        return Buffer.from(f.content, 'base64').toString('utf8');
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
    },
  };
}

const isReleasePull = (pull, repo) => RELEASE_BRANCHES.includes(pull.head?.ref) && pull.head?.repo?.full_name === repo;

// Every reason one pull request is refused. read reads the base's checkout.
export async function judge({ api, repo, number, ownerId, read }) {
  const problems = [];
  const pull = await api.pull(number);
  const t = parseTitle(pull.title);
  if (!t) {
    problems.push(`the title is no Conventional Commit subject: <type>(<scope>): <subject>, the type one of ${TYPES.join(', ')} and the scope the item, such as ATH-28`);
  } else if (t.major && titleSetBy(pull, (await api.events(number)) ?? []) !== ownerId) {
    problems.push('the title marks a major with "!", and only the repository owner\'s account sets that');
  }
  // The squash message may take the body or the commits, so both are read.
  const inBody = forcingMarker(pull.body);
  if (inBody) problems.push(`the body carries ${inBody}, which release-please would read past the title`);
  for (const c of (await api.commits(number)) ?? []) {
    const m = forcingMarker(String(c.commit?.message ?? '').split('\n').slice(1).join('\n'));
    if (m) problems.push(`commit ${String(c.sha).slice(0, 12)} carries ${m} in its body, which release-please would read past the title`);
  }
  const files = ((await api.files(number)) ?? []).map((f) => f.filename);
  if (files.includes(RELEASE_CONFIG) && pull.user?.id !== ownerId) {
    problems.push(`it changes ${RELEASE_CONFIG}, which can set the next version, and only a pull request the repository owner's account opened changes it`);
  }
  for (const file of VERSION_FILES.filter((f) => files.includes(f))) {
    const base = read(file);
    if (base === null) continue;
    const was = versionIn(file, base);
    const at = await api.fileAt(file, pull.head.sha);
    const now = at === null ? was : versionIn(file, at);
    if (now === undefined) {
      problems.push(`${file} at the pull request's head is not JSON`);
      continue;
    }
    if (was === now) continue;
    const move = `it moves the version in ${file} from ${shown(was)} to ${shown(now)}`;
    if (!isReleasePull(pull, repo)) problems.push(`${move}, and only release-please's pull request, from ${RELEASE_BRANCH_PREFIX} in ${repo}, moves it`);
    else if (!LEVELS.map((l) => bumpVersion(was, l)).includes(now)) problems.push(`${move}, which is no one patch, minor or major step`);
  }
  return { title: t, problems };
}

// A file the check reads is a plain file in the base's checkout.
export const readFile = (root) => (rel) => {
  const path = join(root, ...rel.split('/'));
  let st;
  try {
    st = lstatSync(path);
  } catch {
    return null;
  }
  if (!st.isFile()) throw new Error(`${rel} is not a plain file; the check reads only plain files`);
  return readFileSync(path, 'utf8');
};

// The command line. env and the client come in as arguments, so the tests run
// it as the workflow does, with a fake GitHub. Returns the exit code.
export async function main({ env = process.env, apiFor = makeApi, root = process.cwd(), print = console.log } = {}) {
  const say = (text) => {
    print(text);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n`);
  };
  const need = (k) => {
    if (!env[k]) throw new Error(`${k} is not set`);
    return env[k];
  };
  const repo = need('GITHUB_REPOSITORY');
  const ownerId = Number(need('OWNER_ID'));
  if (!Number.isSafeInteger(ownerId)) throw new Error('OWNER_ID is not a number');
  const api = apiFor({ token: env.GITHUB_TOKEN, repo });
  let numbers;
  if (env.PR_NUMBER) numbers = [Number(env.PR_NUMBER)];
  else {
    // Started by hand: judge each open pull request whose head is this commit.
    const sha = need('DISPATCH_SHA');
    numbers = ((await api.pullsOf(sha)) ?? []).filter((p) => p.state === 'open' && p.head?.sha === sha).map((p) => p.number);
    if (!numbers.length) say(`No open pull request has ${sha.slice(0, 12)} as its head: nothing to judge.`);
  }
  let code = 0;
  for (const number of numbers) {
    const r = await judge({ api, repo, number, ownerId, read: readFile(root) });
    if (r.title) say(`#${number} is a ${r.title.type}${r.title.major ? ', a major' : ''}.`);
    for (const p of r.problems) {
      say(`REFUSED: #${number}: ${p}.`);
      code = 1;
    }
    if (r.problems.length) {
      say('NEXT: Retitle the pull request as <type>(ATH-<n>): <subject>; leave "!", version moves and release-please-config.json to the owner; and drop any BREAKING CHANGE note, Release-As footer, override or nested-commit block and "!" line from the body and the commits.');
    }
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(`pr-title: ${e.message}`);
      console.error('NEXT: Re-run the pr-title check; if it fails the same way, read the step\'s environment in .github/workflows/pr-title.yml.');
      process.exit(1);
    },
  );
}
