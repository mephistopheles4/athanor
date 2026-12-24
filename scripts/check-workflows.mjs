// The workflow check (spec on issue 6, S6): every actions/checkout step sets
// persist-credentials: false in its with: block, every actions/setup-node step
// sets package-manager-cache: false there with no cache or registry-url input,
// no step uses a cache action, and no line names an npm token or reads a
// secret. Action names and input keys match in any case.
// It reads each .yml and .yaml file by lines and step blocks, with no YAML
// package, so it sees only the named actions written in block style, and it
// refuses a step, or a with: on those actions, written in flow style. It
// guards against mistakes, not against someone set on getting round it.
//   node scripts/check-workflows.mjs [folder]   (default: .github/workflows)
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const folder = process.argv[2] ?? join(root, '.github', 'workflows');

const indent = (line) => line.match(/^ */)[0].length;
const meaningful = (line) => line.trim() !== '' && !line.trim().startsWith('#');
// The value of a key on its line, without quotes or a trailing comment.
const value = (line, key) => line.match(new RegExp(`^\\s*(?:-\\s+)?${key}:\\s*['"]?([^'"\\s#]*)`, 'i'))?.[1]?.toLowerCase();
// The text of a line that sits inside ${{ }} expressions, given whether an
// expression is still open from the line before; an expression may run on
// over several lines. Returns the inside text and whether one stays open.
function insideExpressions(line, open) {
  let inside = '';
  let rest = line;
  for (;;) {
    if (open) {
      const end = rest.indexOf('}}');
      if (end < 0) return { inside: inside + rest, open: true };
      inside += rest.slice(0, end) + ' ';
      rest = rest.slice(end + 2);
      open = false;
    }
    const start = rest.indexOf('${{');
    if (start < 0) return { inside, open: false };
    rest = rest.slice(start + 3);
    open = true;
  }
}
// The secrets context named anywhere inside an expression, in any case and
// any form (by name, by index, whole, or filtered with .*).
const namesSecrets = (inside) => /\bsecrets\b/i.test(inside);

// The lines of the step that holds line i: from its "- " line to the next
// line at or left of that dash.
function stepAround(lines, i) {
  let start = i;
  while (start >= 0 && !(/^\s*-\s/.test(lines[start]) && indent(lines[start]) < indent(lines[i]) + (/^\s*-\s/.test(lines[i]) ? 1 : 0))) start--;
  if (start < 0) start = i;
  const dash = indent(lines[start]);
  let end = start + 1;
  while (end < lines.length && !(meaningful(lines[end]) && indent(lines[end]) <= dash)) end++;
  return { start, end };
}

// The release rules (spec on issue 88, S9). They are mistake guards behind
// stage-only publishing, not a defence against someone set on getting round
// them. Each line is trimmed of its indentation and a backslash continuation is
// joined to the next line before it is matched; "a command" is a shell line or
// a run: line that begins with it, so an echo that mentions it is not one.
// A comment line is no command.
function commands(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let text = lines[i].trim();
    if (text === '' || text.startsWith('#')) continue;
    const at = i;
    while (text.endsWith('\\') && i + 1 < lines.length) {
      i++;
      text = `${text.slice(0, -1).trimEnd()} ${lines[i].trim()}`;
    }
    out.push({ at, command: text.replace(/^-\s+/, '').replace(/^run:\s*/i, '').replace(/^["']/, '') });
  }
  return out;
}

// Rule 1: a workflow that can mint an identity token starts only on a push of
// tags v*, with nothing else under push, and by a bare workflow_dispatch after
// it if it names one: release-please.yml starts the release that way (ADR
// 0045). No other event.
function checkIdTokenTriggers(lines, report) {
  if (!lines.some((l) => meaningful(l) && /^\s*id-token:\s*write\b/i.test(l))) return;
  const why = 'a workflow with id-token: write must start only on a push of tags v*: on: push: tags: [\'v*\'], with at most a workflow_dispatch: with no inputs after it, no other event, no other key under push and no wider tag pattern.';
  const start = lines.findIndex((l) => /^on:/.test(l));
  if (start < 0) return report(0, `this workflow has id-token: write but no top-level on: this check can read. ${why}`);
  const inline = lines[start].replace(/^on:/, '').replace(/#.*$/, '').trim();
  if (inline !== '') return report(start, `on: is not written as a block. ${why}`);
  let end = start + 1;
  while (end < lines.length && !(meaningful(lines[end]) && indent(lines[end]) === 0)) end++;
  const body = [];
  for (let i = start + 1; i < end; i++) if (meaningful(lines[i])) body.push({ at: i, text: lines[i].replace(/\s+#.*$/, '').trimEnd(), depth: indent(lines[i]) });
  if (body.length === 0) return report(start, `on: holds no event. ${why}`);
  const push = body[0];
  if (!/^\s+push:$/.test(push.text)) return report(push.at, `the first event is not push. ${why}`);
  let tags = 0;
  let items = 0;
  let tagsDepth = -1;
  let dispatched = false;
  for (const l of body.slice(1)) {
    if (!dispatched && l.depth === push.depth && /^\s+workflow_dispatch:$/.test(l.text)) {
      dispatched = true;
    } else if (dispatched) {
      report(l.at, `something follows workflow_dispatch: under on:. ${why}`);
    } else if (l.depth <= push.depth) {
      report(l.at, `another event is named under on:. ${why}`);
    } else if (tagsDepth < 0 || l.depth === tagsDepth) {
      tagsDepth = tagsDepth < 0 ? l.depth : tagsDepth;
      const key = l.text.match(/^\s+(tags):\s*(.*)$/);
      if (!key) {
        report(l.at, `a key other than tags sits under push. ${why}`);
      } else if (++tags > 1) {
        report(l.at, `tags is set twice under push. ${why}`);
      } else if (key[2] !== '' && !/^\[\s*['"]?v\*['"]?\s*\]$/.test(key[2])) {
        report(l.at, `the tag pattern is not v*. ${why}`);
      } else if (key[2] !== '') {
        items++;
      }
    } else if (l.depth > tagsDepth && /^\s+-\s*['"]?v\*['"]?$/.test(l.text) && ++items === 1) {
      // the one pattern v*
    } else {
      report(l.at, `the tag pattern is not exactly one v*. ${why}`);
    }
  }
  if (tags === 0) report(push.at, `push names no tags. ${why}`);
  else if (items === 0) report(push.at, `push names no tag pattern. ${why}`);
}

// Rule 2: the job that names environment: npm, where the identity token is
// minted, has no actions/checkout step.
function checkNoCheckoutWhereTheTokenIsMinted(lines, report) {
  const jobs = lines.findIndex((l) => /^jobs:/.test(l));
  if (jobs < 0) return;
  const first = lines.findIndex((l, i) => i > jobs && meaningful(l));
  if (first < 0) return;
  const depth = indent(lines[first]);
  if (depth === 0) return;
  const headers = [];
  for (let i = jobs + 1; i < lines.length; i++) if (meaningful(lines[i]) && indent(lines[i]) === depth) headers.push(i);
  lines.forEach((line, i) => {
    if (i <= jobs || value(line, 'environment') !== 'npm' || !meaningful(line)) return;
    const from = headers.filter((h) => h <= i).pop() ?? first;
    const to = headers.find((h) => h > i) ?? lines.length;
    for (let k = from; k < to; k++) {
      if (meaningful(lines[k]) && value(lines[k], 'uses')?.startsWith('actions/checkout@')) {
        report(k, `the job that names environment: npm, where the identity token is minted, must not check out the repo: it would run repo code beside the token (line ${i + 1}).`);
      }
    }
  });
}

// Rules 3 and 4: the workflows stage and never publish. npm stage publish
// always sets the dist-tag with --tag, and no workflow runs npm publish,
// npm dist-tag or npm stage approve.
function checkStagingCommands(lines, report) {
  for (const { at, command } of commands(lines)) {
    if (/^npm\s+stage\s+publish\b/.test(command) && !/\s--tag(?:=|\s)/.test(`${command} `)) {
      report(at, 'npm stage publish must be run with --tag, so the dist-tag is set when the version is staged.');
    }
    const forbidden = command.match(/^npm\s+(publish|dist-tag|stage\s+approve)\b/);
    if (forbidden) {
      report(at, `no workflow runs npm ${forbidden[1].replace(/\s+/g, ' ')}: a workflow stages, and only the owner makes a version live or moves a dist-tag.`);
    }
  }
}

const problems = [];
let files = 0;
for (const name of readdirSync(folder).filter((n) => /\.ya?ml$/.test(n)).sort()) {
  files++;
  const path = join(folder, name);
  const shown = relative(process.cwd(), path);
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  const report = (i, why) => problems.push(`${shown}:${i + 1}: ${why}`);
  let open = false;
  checkIdTokenTriggers(lines, report);
  checkNoCheckoutWhereTheTokenIsMinted(lines, report);
  checkStagingCommands(lines, report);

  lines.forEach((line, i) => {
    const expr = insideExpressions(line, open);
    open = expr.open;
    const persist = value(line, 'persist-credentials');
    if (persist !== undefined && persist !== 'false') report(i, 'persist-credentials must be false, so the job\'s token is not left in the clone.');
    if (/NODE_AUTH_TOKEN|_authToken/.test(line)) report(i, 'an npm token is named here. Remove it: releases publish through the trusted publisher, and no npm token is kept anywhere.');
    // The secrets context read in an expression, or passed on to a called workflow.
    if (namesSecrets(expr.inside) || /^\s*secrets\s*:/i.test(line)) report(i, 'a secret is read here. Remove it: no workflow in this repo holds a secret.');
    if (/^\s*-\s*\{/.test(line)) {
      report(i, 'this step is in flow style, which this check can\'t read. Write it in block style, one key per line.');
      return;
    }

    const uses = value(line, 'uses')?.toLowerCase();
    if (uses === undefined) return;
    if (/^actions\/cache(\/restore|\/save)?@/.test(uses)) {
      report(i, `${uses.split('@')[0]} must not be used: no workflow restores or saves an Actions cache.`);
      return;
    }
    const checkout = uses.startsWith('actions/checkout@');
    const setupNode = uses.startsWith('actions/setup-node@');
    if (!checkout && !setupNode) return;
    const action = checkout ? 'actions/checkout' : 'actions/setup-node';
    const { start, end } = stepAround(lines, i);
    const step = lines.slice(start, end).map((text, k) => ({ text, at: start + k }));
    const withLine = step.find((l) => /^\s*(?:-\s+)?with:/.test(l.text));
    if (withLine && /^\s*(?:-\s+)?with:\s*\{/.test(withLine.text)) {
      report(withLine.at, `${action}'s with: is in flow style, which this check can't read. Write it in block style, one input per line.`);
      return;
    }
    // The action's inputs: the lines indented under its with: line, and no other.
    const inputs = [];
    if (withLine) {
      const under = indent(withLine.text);
      for (const l of step.filter((s) => s.at > withLine.at)) {
        if (meaningful(l.text) && indent(l.text) <= under) break;
        inputs.push(l);
      }
    }
    if (checkout && !inputs.some((l) => value(l.text, 'persist-credentials') !== undefined)) {
      report(i, 'actions/checkout must set persist-credentials: false in its with: block, so the job\'s token is not left in the clone.');
    }
    if (setupNode) {
      if (!inputs.some((l) => value(l.text, 'package-manager-cache') === 'false')) {
        report(i, 'actions/setup-node must set package-manager-cache: false in its with: block, so no Actions cache is restored.');
      }
      for (const l of inputs) {
        if (value(l.text, 'cache') !== undefined) report(l.at, 'actions/setup-node must not set cache: no workflow restores an Actions cache.');
        if (value(l.text, 'registry-url') !== undefined) report(l.at, 'actions/setup-node must not set registry-url, which writes an .npmrc that reads an npm token.');
      }
    }
  });
}

if (problems.length > 0) {
  for (const p of problems) console.error(p);
  console.error(`${problems.length} workflow rule${problems.length === 1 ? '' : 's'} broken.`);
  console.error('NEXT: Fix each line named above, then run node scripts/check-workflows.mjs again.');
  process.exit(1);
}
console.log(`${files} workflow file${files === 1 ? '' : 's'} checked; every rule kept.`);
