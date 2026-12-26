# How much evidence buys a review?

## Fresh seeds

If each independent fresh seed still fails with probability `p`, the chance of seeing no failure is `missProbability = (1-p)^n`. These are probabilities, not percentages. Correlated seeds or a changed failure rate invalidate that estimate.

| p | n = 5 | 10 | 20 | 40 |
| ---: | ---: | ---: | ---: | ---: |
| 0.10 | 0.59049 | 0.34868 | 0.12158 | 0.01478 |
| 0.25 | 0.23730 | 0.05631 | 0.003171 | 1.006e-5 |
| 0.40 | 0.07776 | 0.006047 | 3.656e-5 | 1.337e-9 |
| 0.50 | 0.03125 | 0.0009766 | 9.537e-7 | 9.095e-13 |

The default **20 fresh seeds** (`src/evidence.ts`; V2 raises this for tests that ignore their seed) makes a frequent flake hard to miss, but still misses about 12% at p = 0.10. Doubling to 40 approximately doubles the expected fresh-seed execution time. Here's the estimated marginal cost per extra seed from official Hunter `attempts.jsonl`, not a separate benchmark of patched code:

| Test (fixture shorthand) | Rows | Mean ms | Median ms |
| --- | ---: | ---: | ---: |
| order: adding a product | 10157 | 294.23 | 269 |
| order: checkout | 10157 | 294.23 | 269 |
| timing | 10157 | 293.69 | 272 |
| random | 10157 | 291.61 | 269 |
| clock | 10157 | 292.16 | 269 |
| broken | 10157 | 290.63 | 264 |
| control | 10156 | 286.32 | 262 |

Multiply the mean by extra seeds for expected serial file time. Don't add the order rows: both tests share a process and duration (`src/runner.ts:100–109`).

## Bounded repair

Times below are `fix_finished.durationMs / 1000` in seconds, including unsuccessful calls. Line pairs are `fix_started → fix_finished` in each run's `events.jsonl`.

| Run / attempt | Outcome and duration by test | Lines |
| --- | --- | --- |
| Official / 1 | order timeout → RETRY 301.704; timing PATCHED 295.497; random PATCHED 249.697; clock PATCHED 206.324 | 147→150, 156→159, 161→164, 166→168 |
| Official / 2 | order no_change → ERROR 30.085 | 152→154 |
| Official / 3 | Not reached | — |
| Demo / 1 | catalog PATCHED 41.259; cart no_change → RETRY 15.594; delivery PATCHED 52.848 | 107→109, 111→113, 119→121 |
| Demo / 2 | cart PATCHED 30.557 | 115→117 |

**Up to 3 attempts per test, with a default budget of 12 calls per run.** A retry rescued demo cart; the official retry didn't help. A third gives room for guard or replay feedback, not a proven optimum. The cap covers `12 / 3 = 4` full retry sequences without letting one test spend the night. Official used **5/12** (line 1, holds/debits 146–167); its patches reached `REPLAY_OK` at 213, 257 and 291. See `src/omega/fix-batch.ts:56–57,145–146`, `src/shift.ts:101` and `src/budget.ts:8–14,20–40` (resume keeps prior holds).

**600 s per fix.** Official allowed 300 s: timing barely fit, and order timed out before the no-change retry ended in ERROR. The timeout itself was not the terminal event. Today's default doubles that allowance, capped by shift time (`src/shift.ts:97`, `src/omega/fix-batch.ts:53,156–157`). Demo used 600 s but never needed the extra time. Neither run shows whether longer would have fixed order.

## Why stop at a draft?

Replay checks behavior, not code quality. `src/sonar.ts:118–164` looks for SonarQube evidence tied to the candidate SHA. `src/omega/verify-batch.ts:66–101` rechecks the PR head, leaves unknown evidence pending and routes failure to repair or review. Only a pass earns `READY_FOR_REVIEW`. That's a ledger state, not merge authority: `src/publisher.ts:94–123` pushes the candidate and creates a **draft**; the review path edits its body, never merges it. A human judges intent and residual risk.

<details>
<summary>Reproduce from the repository root (PowerShell, Node built-ins only)</summary>

`official-6h` and `demo-publish` below select the dated run directories. The last numeric time before the budget field is the independent timestamp delta in ms for finish rows; the table uses the preceding recorded duration. Script formatted for readability:

```powershell
node -e "const fs=require('node:fs');
for(const run of ['official-6h','demo-publish']){
  const dir='runs/'+run+'-2026-12-17/';
  if(run==='official-6h'){
    const m=new Map;
    for(const line of fs.readFileSync(dir+'attempts.jsonl','utf8').trim().split('\n')){
      const {testId:k,durationMs:d}=JSON.parse(line);
      if(!m.has(k))m.set(k,[]);
      m.get(k).push(d)
    }
    for(const [k,a] of m){
      a.sort((x,y)=>x-y);const n=a.length;
      console.log(k,n,a.reduce((x,y)=>x+y)/n,(a[(n-1)>>1]+a[n>>1])/2)
    }
  }
  const starts=new Map;
  for(const [i,line] of fs.readFileSync(dir+'events.jsonl','utf8').trim().split('\n').entries()){
    if(!/fix_started|fix_finished|ERROR|shift_started|verification_finished/.test(line))continue;
    const e=JSON.parse(line),k=e.testId+e.attempt;
    if(e.action==='fix_started')starts.set(k,Date.parse(e.ts));
    console.log(i+1,e.action,e.testId?.split('#')[0],e.attempt,e.timeoutSec,e.status,e.state,e.outcome,e.durationMs,Date.parse(e.ts)-starts.get(k),e.config?.maxTirionCalls)
  }
}
for(const p of [.1,.25,.4,.5])console.log(p,[5,10,20,40].map(n=>(1-p)**n))"

node -e "require('node:fs').readFileSync('runs/official-6h-2026-12-17/events.jsonl','utf8').split('\n').forEach((s,i)=>{if(s.includes('budget_')){const e=JSON.parse(s);console.log(i+1,e.action,e.used,e.limit)}})"
```

</details>
