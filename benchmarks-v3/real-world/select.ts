// Build the list of candidates in RULES.md from GitHub's commit search. Reads public data only.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const [from, to, wanted, out] = [process.argv[2]!, process.argv[3]!, Number(process.argv[4]), process.argv[5]!];
const gh = (...args: string[]) => JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }));
// Already used while V2 was built.
const used = /^(?:node-cron\/node-cron|toss\/es-toolkit|joke2k\/faker|remeda\/remeda|open-thought\/reasoning-gym)$/i;
const testFile = /(?:\.(?:test|spec)\.[cm]?[jt]sx?|(?:^|\/)test_[^/]+\.py|_test\.py)$/;
const permissive = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC']);

interface Hit { sha: string; commit: { message: string; committer: { date: string } }; parents: unknown[]; repository: { full_name: string; node_id: string; fork: boolean } }
const hits: Hit[] = [];
for (let day = new Date(`${to}T00:00:00Z`); day >= new Date(`${from}T00:00:00Z`); day.setUTCDate(day.getUTCDate() - 1)) {
  const date = day.toISOString().slice(0, 10);
  for (let page = 1; page <= 3; page++) {
    let items: Hit[] | undefined;
    // GitHub throttles bursts of searches. A missing day would change the list, so wait and ask again.
    for (let tries = 1; !items; tries++) {
      try {
        items = gh(`search/commits?q=${encodeURIComponent(`flaky test fix merge:false committer-date:${date}`)}&sort=committer-date&order=desc&per_page=100&page=${page}`).items as Hit[];
      } catch (error) {
        if (tries === 10) throw error;
        await delay(65_000);
      }
    }
    hits.push(...items);
    await delay(2200); // The search limit is 30 requests a minute.
    if (items.length < 100) break;
  }
}
if (process.env.COMMITS) writeFileSync(process.env.COMMITS, JSON.stringify(hits));
const repos = new Map<string, { stars: number; language: string; license: string; archived: boolean }>();
const ids = [...new Set(hits.filter(hit => !hit.repository.fork).map(hit => hit.repository.node_id))];
for (let i = 0; i < ids.length; i += 50) {
  const query = `{nodes(ids:${JSON.stringify(ids.slice(i, i + 50))}){... on Repository{nameWithOwner stargazerCount isArchived primaryLanguage{name} licenseInfo{spdxId}}}}`;
  let reply;
  // A deleted project makes gh exit with an error, but the answer still holds all the others.
  try { reply = gh('graphql', '-f', `query=${query}`); } catch (error) { reply = JSON.parse(String((error as { stdout?: string }).stdout)); }
  for (const repo of reply.data.nodes) {
    if (repo) repos.set(repo.nameWithOwner, { stars: repo.stargazerCount, language: repo.primaryLanguage?.name, license: repo.licenseInfo?.spdxId, archived: repo.isArchived });
  }
}
const seen = new Set<string>(), candidates = [];
for (const hit of hits.sort((a, b) => b.commit.committer.date.localeCompare(a.commit.committer.date) || a.sha.localeCompare(b.sha))) {
  const name = hit.repository.full_name, repo = repos.get(name);
  if (!repo || seen.has(name) || used.test(name) || repo.archived || repo.stars < 500 || !permissive.has(repo.license)) continue;
  if (!['TypeScript', 'JavaScript', 'Python'].includes(repo.language) || hit.parents.length !== 1 || !/flak/i.test(hit.commit.message)) continue;
  const commit = gh(`repos/${name}/commits/${hit.sha}`);
  const files = commit.files as { filename: string; status: string }[];
  if (files.length !== 1 || files[0]!.status !== 'modified' || !testFile.test(files[0]!.filename)) continue;
  seen.add(name);
  candidates.push({ repository: name, stars: repo.stars, license: repo.license, language: repo.language, fix: hit.sha, base: commit.parents[0].sha,
    file: files[0]!.filename, date: hit.commit.committer.date, subject: hit.commit.message.split('\n')[0] });
  if (candidates.length === wanted) break;
}
writeFileSync(out, `${JSON.stringify({ from, to, commitsFound: hits.length, repositories: repos.size, candidates }, null, 2)}\n`);
console.log(`${hits.length} commits, ${repos.size} repositories, ${candidates.length} candidates`);
