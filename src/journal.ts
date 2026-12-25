import { open, unlink } from 'node:fs/promises';
import { check } from './settings.js';
import type { Plan, Side } from './types.js';
import type { flattenPlan } from './pricing.js';

export const defaultJournal = 'arb-execution.jsonl';
export interface Outcome {
  status: 'dry-run' | 'complete' | 'unfilled' | 'recovery-required' | 'unknown';
  id: string;
  bought?: string;
  sold?: string;
  residual?: string;
  recovery?: ReturnType<typeof flattenPlan>;
}
type Event =
  | { kind: 'plan' | 'live-plan'; plan: Plan }
  | { kind: 'preflight-failed' }
  | { kind: 'intent'; side: Side; tag: string; quantity: string; price: string }
  | { kind: 'ack' | 'cancel-intent'; side: Side; orderId: string }
  | { kind: 'fill'; side: Side; quantity: string }
  | { kind: 'outcome'; result: Outcome };
export type Entry = Event & { id: string; at: string };
export interface Journal {
  entries: Entry[];
  add(id: string, event: Event): Promise<void>;
}
export async function withJournal<T>(
  path: string,
  action: (journal: Journal) => Promise<T>,
): Promise<T> {
  const lock = await open(path + '.lock', 'wx', 0o600).catch((err) => {
    if (err.code === 'EEXIST')
      throw new Error('Journal is locked. Check the owning process before removing a stale lock.');
    throw err;
  });
  try {
    await lock.writeFile(String(process.pid));
    const file = await open(path, 'a+', 0o600);
    try {
      const raw = await file.readFile('utf8');
      check(!raw || raw.endsWith('\n'), 'Incomplete journal record. Reconcile before resuming.');
      const entries: Entry[] = raw
        ? raw
            .trimEnd()
            .split('\n')
            .map((line) => {
              let row: Entry;
              try {
                row = JSON.parse(line);
              } catch {
                throw new Error('Invalid journal record');
              }
              check(
                row &&
                  typeof row.id === 'string' &&
                  [
                    'plan',
                    'live-plan',
                    'preflight-failed',
                    'intent',
                    'ack',
                    'cancel-intent',
                    'fill',
                    'outcome',
                  ].includes(row.kind),
                'Invalid journal record',
              );
              return row;
            })
        : [];
      return await action({
        entries,
        async add(id, event) {
          const entry = { id, at: new Date().toISOString(), ...event };
          await file.writeFile(JSON.stringify(entry) + '\n');
          await file.sync();
          entries.push(entry);
        },
      });
    } finally {
      await file.close();
    }
  } finally {
    await lock.close();
    await unlink(path + '.lock');
  }
}
export function findPlan(entries: Entry[], id: string) {
  const row = entries.find((e) => e.id === id && e.kind === 'plan');
  check(row?.kind === 'plan', 'Plan ID missing from journal');
  return row.plan;
}
export async function recordPlan(plan: Plan, path = defaultJournal) {
  await withJournal(path, async (j) => {
    check(!j.entries.some((e) => e.id === plan.id), 'Duplicate plan ID');
    await j.add(plan.id, { kind: 'plan', plan });
  });
}
