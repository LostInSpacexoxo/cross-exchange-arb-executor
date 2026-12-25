import { scanArbOpportunities, SUPPORTED_EXCHANGES } from '../dist/index.js';
const { books, unavailable, opportunities } = await scanArbOpportunities({
  symbol: 'BTC/USDT',
  market: 'perp',
});
console.log(JSON.stringify({ venues: books.map((b) => b.exchange), unavailable, opportunities }));
if (books.length !== SUPPORTED_EXCHANGES.length) process.exitCode = 1;
