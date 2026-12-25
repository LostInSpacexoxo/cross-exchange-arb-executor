export const SUPPORTED_EXCHANGES = [
  'gateio',
  'kucoin',
  'coinbase',
  'hyperliquid',
  'kraken',
  'htx',
  'binance',
  'bybit',
  'okx',
  'bitget',
] as const;
export type Exchange = (typeof SUPPORTED_EXCHANGES)[number];
export type Market = 'spot' | 'perp';
export type Side = 'buy' | 'sell';
export type Level = [price: string, baseQuantity: string];
export interface Book {
  exchange: Exchange;
  symbol: string;
  market: Market;
  instrument: string;
  bids: Level[];
  asks: Level[];
  tick: string;
  priceTiers?: { from: string; tick: string }[];
  step: string;
  minQty: string;
  minUsd: string;
  /** Base units per SDK quantity unit. */
  unit: string;
  at: number;
}
export interface Settings {
  exchanges: Exchange[];
  symbol: string;
  market: Market;
  notionalUsd: number;
  fees: Record<Exchange, number>;
  slippageBps: number;
  minEdgeBps: number;
  limitBufferBps: number;
  maxSlippageBps: number;
  maxOpenOrders: number;
  maxNotionalUsd: number;
}
export type ScanOptions = Partial<Omit<Settings, 'fees'>> & {
  fees?: Partial<Record<Exchange, number>>;
};
export interface Opportunity {
  buy: Exchange;
  sell: Exchange;
  quantity: string;
  buyVwap: string;
  sellVwap: string;
  netBps: string;
  netUsd: string;
}
export interface Leg extends Omit<Book, 'asks' | 'bids'> {
  side: Side;
  price: string;
}
export interface Plan {
  id: string;
  settings: Settings;
  buy: Leg;
  sell: Leg;
  quantity: string;
  netBps: string;
  netUsd: string;
}
export interface ScanResult {
  books: Book[];
  unavailable: Exchange[];
  opportunities: Opportunity[];
}
export interface Order {
  side: Side;
  price: string;
  quantity: string;
  tag: string;
}
export interface Acknowledgement {
  id: string;
  filled?: string;
}
export interface Trader {
  createTag?(): string;
  openCount(cap: number): Promise<number>;
  submit(order: Order): Promise<Acknowledgement>;
  /** Only a terminal cumulative fill permits a hedge. */
  fill(id: string): Promise<string | undefined>;
  cancel(id: string): Promise<unknown>;
}
