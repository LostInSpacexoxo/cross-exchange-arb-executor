import { Decimal } from 'decimal.js';

// Isolate calculation precision from applications importing this library.
export const D = Decimal.clone({ precision: 96 });
export type D = Decimal;
