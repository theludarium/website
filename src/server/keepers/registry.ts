// The card and copy lists for the claim Functions. Plain JSON imports with no
// import attributes, which Cloudflare's Functions bundler (wrangler 3) needs.
// Only Functions import this file; tests build their own Registry from disk.
import cardData from '../../data/keepers/cards.json';
import copyData from '../../data/keepers/copies.json';
import { makeRegistry } from './claims.ts';

export const REGISTRY = makeRegistry(cardData, copyData);
