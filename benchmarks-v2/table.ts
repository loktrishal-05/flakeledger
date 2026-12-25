// Prints the results table in docs/v2/README.md from the evidence in runs-v2/. node benchmarks-v2/table.ts
import { existsSync, readFileSync } from 'node:fs';

const cases = [
  ['node-cron `isBusy`', '8702f78', 'real-node-cron-isbusy-2026-12-25', 'wrong', 'waits 100 ms longer'],
  ['node-cron daemon events', '0a5190b', 'real-node-cron-daemon-2026-12-25', 'half', 'fixes one of the two tests'],
  ['es-toolkit `debounce`', 'a5611b0b', 'real-es-toolkit-debounce-2026-12-25', 'half', 'widens the wrong margin'],
] as const;
console.log('| Flaky test | Upstream fix | Failed in hunt | Maintainers\' fix | Bad patch |\n| --- | --- | ---: | --- | --- |');
for (const [name, fix, run, bad, what] of cases) {
  const read = (kind: string) => {
    const path = `runs-v2/${run}/verify-${kind}.json`;
    if (!existsSync(path)) return { text: 'not finished', hunt: undefined };
    const { verdict, evidence: { replay }, hunt } = JSON.parse(readFileSync(path, 'utf8'));
    const passed = replay.filter((row: { outcome: string }) => row.outcome === 'pass').length;
    return { hunt, text: verdict === 'REPLAY_OK' ? `accepted, ${passed}/${replay.length} replays passed` : `\`${verdict}\` on replay ${replay.length}` };
  };
  const good = read('upstream');
  const wrong = read(bad);
  const hunt = wrong.hunt ?? good.hunt;
  console.log(`| ${name} | \`${fix}\` | ${hunt.fail} of ${hunt.fail + hunt.pass} | ${good.text} | ${what}: ${wrong.text} |`);
}
