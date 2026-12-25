import { settings } from './settings.js';
import { opportunities, buildPlan } from './pricing.js';
import { snapshot } from './venues/index.js';
import type { Book, Exchange, ScanOptions, ScanResult, Settings } from './types.js';

async function collect(s: Settings) {
  const results = await Promise.allSettled(s.exchanges.map((e) => snapshot(e, s)));
  const books: Book[] = [],
    unavailable: Exchange[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') books.push(r.value);
    else unavailable.push(s.exchanges[i]);
  });
  return { books, unavailable };
}
export async function scanArbOpportunities(options: ScanOptions = {}): Promise<ScanResult> {
  const s = settings(options),
    result = await collect(s);
  return { ...result, opportunities: opportunities(result.books, s) };
}
export async function planArbExecution(options: ScanOptions = {}) {
  const s = settings(options);
  const { books, unavailable } = await collect(s);
  if (books.length < 2)
    throw new Error('Insufficient markets available (' + unavailable.join(', ') + ')');
  return buildPlan(books, s);
}
