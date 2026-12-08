// Claim codes: POST /api/keepers/code
//
// The claim form asks for one when a Keeper picks "photo with a claim code". The
// keeper writes it and the date on paper and photographs it beside the card, which
// shows the photo was taken for this claim. Codes are single use and last 14 days.
// Each visitor (by hashed IP) can make 20 a day.
// Settings: DB (D1 ludarium-site), optional WWP_HASH_SALT.
import { CODE_DAYS, newCode } from '../../../src/server/keepers/claims.ts';
import { clientIp, json, sha256Hex } from '../../../src/server/where-we-play/http.ts';

interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
}
export interface Env {
  DB?: { prepare(sql: string): D1Statement };
  WWP_HASH_SALT?: string;
}

const PER_DAY = 20;

export async function onRequestPost({ request, env }: { request: Request; env: Env }): Promise<Response> {
  if (!env.DB) return json({ error: 'unavailable' }, 503);
  const ipHash = await sha256Hex(`${env.WWP_HASH_SALT ?? ''}:keepers:${clientIp(request)}`);
  const now = new Date();
  const dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM keeper_codes WHERE ip_hash = ? AND created_at > ?')
    .bind(ipHash, dayAgo)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= PER_DAY) return json({ error: 'too_many' }, 429);

  const expires = new Date(now.getTime() + CODE_DAYS * 86_400_000);
  for (let tries = 0; tries < 5; tries++) {
    const code = newCode();
    try {
      await env.DB.prepare('INSERT INTO keeper_codes (code, ip_hash, created_at, expires_at) VALUES (?, ?, ?, ?)')
        .bind(code, ipHash, now.toISOString(), expires.toISOString())
        .run();
      return json({ code, expires: expires.toISOString().slice(0, 10) });
    } catch {
      // A collision on the primary key: try another code.
    }
  }
  return json({ error: 'unavailable' }, 503);
}
