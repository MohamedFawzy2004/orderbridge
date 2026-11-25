# Action Center timing: M8 vs redesign vs final (back to back)

Question from the final-closure brief (§4): the final signature report recorded a throttled Action
Center p95 of 2,862 ms against 1,870 ms in M8. Is the difference reproducible, and can it be
attributed to the new code?

**Answer: no attributable regression.** When the three builds take turns sample by sample, their
timings are the same within noise. The earlier gap came from runs made on different days on a
machine whose speed drifts by more than the gap itself.

## Setup (both runs)

- One running demo server (`npm run demo:start`, built app on port 4173) and one database
  (`orderbridge_demo`, Sahara workspace: 5,000 fictional orders, 600 open issues added through the
  API). The API process is the same throughout; only `apps/web/dist` is swapped.
- Builds: M8 `975971e`, the merged premium redesign `ecfd425`, and the final signature `ac13d58`,
  each built with `npm run build --workspace apps/web` from a `git archive` of that commit.
- Measure: A-08, as in `e2e/demo/perf.demo.ts`: navigation start to the first data row painted, in
  the page, 1440×900, Chromium 156 (Playwright), assets from cache.
- Throttled: 150 ms RTT, 1.6 Mbit/s down, 750 kbit/s up, CPU ×4 (Chrome DevTools Protocol).
- Machine: Intel i7-13650HX, 20 logical CPUs, 16 GiB, Windows 11 10.0.26300, Node 24.19.0.
- No request was rate limited (0 × 429) in either run.

## Run 1: sequential ([ab-sequential.json](ab-sequential.json), script [ab-sequential.iter.ts.txt](ab-sequential.iter.ts.txt))

Each build in turn (M8, redesign, final), 10 unthrottled then 10 throttled loads, twice.

| Build                | Unthrottled p50 / p95 | Throttled p50 / p95 | API calls per load |
| -------------------- | --------------------- | ------------------- | ------------------ |
| M8 `975971e`         | 341 / 464 ms          | 2,077 / 5,853 ms    | 7                  |
| Redesign `ecfd425`   | 338 / 1,629 ms        | 2,454 / 3,750 ms    | 8                  |
| Final `ac13d58`      | 492 / 662 ms          | 3,722 / 6,873 ms    | 8                  |

Not usable for attribution. Every build was slower in round 2 than in round 1 (M8 throttled: about
1.4 s per load in round 1, 3.3–6.0 s in round 2), and within round 1 the final build's samples
climbed from 1.9 s to 12.4 s. Because the order was fixed, that drift lands on whichever build ran
at the time. The one difference in requests: since the redesign, the Action Center page also asks
for `/returns` (8 calls instead of 7); the final build adds none.

## Run 2: interleaved ([ab-interleaved.json](ab-interleaved.json), script [ab-interleaved.iter.ts.txt](ab-interleaved.iter.ts.txt))

12 iterations per mode. In each iteration every build gets one unthrottled warm-up load and one
measured load, and the order of the builds rotates, so drift falls on all three alike.

| Build                | Unthrottled min / p50 / max | Throttled min / p50 / max |
| -------------------- | --------------------------- | ------------------------- |
| M8 `975971e`         | 412 / 508 / 567 ms          | 1,409 / 1,542 / 3,799 ms  |
| Redesign `ecfd425`   | 306 / 456 / 637 ms          | 1,401 / 1,672 / 3,255 ms  |
| Final `ac13d58`      | 376 / 466 / 552 ms          | 1,371 / 1,543 / 3,847 ms  |

With 12 samples the p95 is the maximum, so the table shows the maximum. The slow samples
(iterations 9–12, 2.0–3.8 s) hit all three builds in the same iterations: drift in the machine,
not in a build.

## Conclusion and limits

- The final build is not slower than M8 on this measure, throttled or not. Nothing was changed in
  the code for performance, and no threshold was changed.
- NFR-002's 1 s baseline is unthrottled and is met by all three builds. The throttled figure has no
  threshold.
- The figures depend heavily on the machine's state at the time; single runs on different days
  (1,870 ms in M8, 2,862 ms in the final signature report) should not be compared.
- One laptop, one browser engine, local server. Not a hosted or field measurement.
