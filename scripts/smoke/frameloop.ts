/**
 * Unit checks for `FrameLoop` (render/scene). No DOM, no Three.js: the scheduler is injected.
 * Run: npx tsx scripts/smoke/frameloop.ts
 */
import { FrameLoop } from '../../src/render/scene/FrameLoop';

let fail = 0;
const check = (label: string, ok: boolean): void => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) fail++;
};

/** Manual scheduler: collects callbacks so the test decides when a frame happens. */
function manual() {
  const pending = new Map<number, (t: number) => void>();
  let nextId = 0;
  return {
    schedule: (cb: (t: number) => void) => {
      const id = ++nextId;
      pending.set(id, cb);
      return id;
    },
    cancel: (id: number) => {
      pending.delete(id);
    },
    tick: (t: number) => {
      const first = pending.entries().next();
      if (first.done) return 0;
      pending.delete(first.value[0]);
      first.value[1](t);
      return pending.size;
    },
    get queued(): number {
      return pending.size;
    },
  };
}

console.log('\nframeloop checks');

// 1. healthy frames keep running
{
  const s = manual();
  let steps = 0;
  const loop = new FrameLoop({ step: () => steps++, onError: () => undefined, schedule: s.schedule, cancel: s.cancel });
  loop.start();
  for (let i = 0; i < 5; i++) s.tick(i * 16);
  check('5 frames → 5 steps', steps === 5);
  check('loop reschedules itself', s.queued === 1);
  loop.stop();
  check('stop() prevents the next step', (s.tick(100), steps === 5));
}

// 2. a throwing step does not escape, and is reported once
{
  const s = manual();
  const seen: unknown[] = [];
  const loop = new FrameLoop({
    step: () => {
      throw new Error('gpu gone');
    },
    onError: (e) => seen.push(e),
    schedule: s.schedule,
    cancel: s.cancel,
  });
  loop.start();
  s.tick(0);
  s.tick(16);
  s.tick(32);
  check('first failure reported', String((seen[0] as Error)?.message).includes('gpu gone'));
  check('not reported once per frame', seen.length === 2);
  check('loop stopped after 3 failures', !loop.isRunning && s.queued === 0);
  check('"stopped" notice carries the reason', String((seen[1] as Error)?.message).includes('stopped'));
}

// 3. a transient failure resets the counter
{
  const s = manual();
  let n = 0;
  const seen: unknown[] = [];
  const loop = new FrameLoop({
    step: () => {
      n++;
      if (n !== 2 && n !== 4) throw new Error('flaky');
    },
    onError: (e) => seen.push(e),
    schedule: s.schedule,
    cancel: s.cancel,
  });
  loop.start();
  for (let i = 0; i < 6; i++) s.tick(i * 16);
  check('interleaved failures never stop the loop', loop.isRunning);
  check('only the first failure was reported', seen.length === 1);
  loop.stop();
}

// 4. start() twice does not double-schedule
{
  const s = manual();
  let steps = 0;
  const loop = new FrameLoop({ step: () => steps++, onError: () => undefined, schedule: s.schedule, cancel: s.cancel });
  loop.start();
  loop.start();
  check('double start → one queued frame', s.queued === 1);
  s.tick(0);
  check('double start → one step per tick', steps === 1);
  loop.stop();
}

console.log(fail === 0 ? 'PASS: frameloop' : `FAIL: ${fail} check(s) failed`);
process.exit(fail === 0 ? 0 : 1);
