import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE } from '../data/mode';
import { formatINR } from '../domain/money';

/**
 * An answer from the database, or none. refused: the server understood and said no, so sending the
 * same thing again changes nothing. Otherwise the network or the login failed and it is sent again.
 */
export class ServerError extends Error {
  readonly refused: boolean;
  readonly code: string;
  constructor(message: string, code: string, refused: boolean) {
    super(message);
    this.code = code;
    this.refused = refused;
  }
}

type Row = Record<string, unknown>;

/** The few things the app asks of the database. Tests give one that runs on PGlite. */
export interface Api {
  call<T>(fn: string, args?: Row): Promise<T>;
  insert(table: string, row: Row): Promise<void>;
  /** For tables where the server makes the id. */
  insertForId(table: string, row: Row): Promise<string>;
  /** Fails when no row was changed: row-level security hides rows instead of refusing. */
  update(table: string, id: string, patch: Row): Promise<void>;
  remove(table: string, match: Record<string, string>): Promise<void>;
}

interface Answer {
  data: unknown;
  error: { message: string; code?: string } | null;
  status: number;
}

/** The database writes money in paise: "owes only 50000" is ₹500. */
const inRupees = (message: string) =>
  message.replace(/(^Credit limit exceeded:|, limit|owes only|owes us only|drawer has only|credit note has only|^We owe .+ only|^Only(?= \d+ is left to pay)|already has(?= \d+ of advance)|^Not deleted:|credit note \S+ still has|^The pay is now|^The amount is now) (\d+)/g, (_, before: string, paise: string) => `${before} ${formatINR(Number(paise))}`);

/** 401 is an old login (it is renewed by itself), 408, 429 and 5xx are passing troubles. */
export function readAnswer({ data, error, status }: Answer): unknown {
  if (!error) return data;
  const code = error.code ?? '';
  const passing = status === 0 || status === 401 || status === 408 || status === 429 || status >= 500 || code.startsWith('PGRST3');
  if (passing) throw new ServerError(status === 0 ? 'No internet' : `The server did not answer (${status})`, code, false);
  throw new ServerError(inRupees(error.message), code, true);
}

export function supabaseApi(db: SupabaseClient): Api {
  return {
    call: async <T,>(fn: string, args: Row = {}) => readAnswer(await db.rpc(fn, args)) as T,
    insert: async (table, row) => void readAnswer(await db.from(table).insert(row)),
    insertForId: async (table, row) => (readAnswer(await db.from(table).insert(row).select('id').single()) as { id: string }).id,
    update: async (table, id, patch) => {
      const rows = readAnswer(await db.from(table).update(patch).eq('id', id).select('id')) as unknown[];
      if (rows.length === 0) throw new ServerError('This login may not change that', '42501', true);
    },
    remove: async (table, match) => void readAnswer(await db.from(table).delete().match(match)),
  };
}

export const AUTH_KEY = 'foslive-auth';
let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!SUPABASE) throw new Error('No Supabase project is set up');
  client ??= createClient(SUPABASE.url, SUPABASE.key, { auth: { storageKey: AUTH_KEY, detectSessionInUrl: false } });
  return client;
}

/** For a customer who opens the catalog link: no login, whoever uses this browser. */
export function visitorClient(): SupabaseClient {
  if (!SUPABASE) throw new Error('No Supabase project is set up');
  return createClient(SUPABASE.url, SUPABASE.key, { auth: { storageKey: 'foslive-visitor', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

/** A second client with its own login, kept only in memory. Used to make the login of a counter. */
export function separateClient(): SupabaseClient {
  if (!SUPABASE) throw new Error('No Supabase project is set up');
  return createClient(SUPABASE.url, SUPABASE.key, {
    auth: { storageKey: 'foslive-new-counter', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
