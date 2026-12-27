/**
 * A stand-in for a Supabase project: the real migrations on PGlite, answered the way PostgREST answers.
 * Used directly by engine.test.ts, and over HTTP by the browser test (run this file with node).
 */
import { createServer, type IncomingMessage } from 'node:http';
import type { PGlite } from '@electric-sql/pglite';
import { openDatabase } from '../db/database.ts';

export type Row = Record<string, unknown>;
export interface Login {
  id: string;
  is_anonymous: boolean;
}
export interface Answer {
  data: unknown;
  error: { message: string; code: string } | null;
  status: number;
}

const word = (s: string) => {
  if (!/^[a-z_]+$/.test(s)) throw new Error(`Unexpected name ${s}`);
  return s;
};
const plain = (v: unknown) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v);

export class FakeSupabase {
  readonly db: PGlite;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(db: PGlite) {
    this.db = db;
  }
  static async open(last?: string): Promise<FakeSupabase> {
    return new FakeSupabase(await openDatabase(last));
  }

  async addLogin(is_anonymous = false): Promise<Login> {
    const login = { id: crypto.randomUUID(), is_anonymous };
    await this.db.query('insert into auth.users (id) values ($1)', [login.id]);
    return login;
  }

  /** One statement as this login. One at a time, because there is one connection. */
  private run(login: Login | null, sql: string, params: unknown[]): Promise<Answer> {
    const work = async (): Promise<Answer> => {
      await this.db.exec('reset role');
      await this.db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [
        login?.id ?? '', JSON.stringify(login ? { sub: login.id, is_anonymous: login.is_anonymous } : {}),
      ]);
      await this.db.exec(`set role ${login ? 'authenticated' : 'anon'}`);
      try {
        return { data: (await this.db.query(sql, params)).rows, error: null, status: 200 };
      } catch (e) {
        const { message, code = 'P0001' } = e as { message: string; code?: string };
        return { data: null, error: { message, code }, status: code === '42501' ? (login ? 403 : 401) : code.startsWith('23') ? 409 : 400 };
      } finally {
        await this.db.exec('reset role');
      }
    };
    const next = this.queue.then(work, work);
    this.queue = next;
    return next;
  }

  async rpc(login: Login | null, fn: string, args: Row): Promise<Answer> {
    const names = Object.keys(args);
    const a = await this.run(login, `select to_jsonb(public.${word(fn)}(${names.map((n, i) => `${word(n)} => $${i + 1}`).join(', ')})) as v`, names.map((n) => plain(args[n])));
    // PostgREST names a missing function in its own way.
    if (a.error?.code === '42883' && a.error.message.includes(`function public.${fn}(`)) return { data: null, error: { ...a.error, code: 'PGRST202' }, status: 404 };
    return a.error ? a : { ...a, data: (a.data as { v: unknown }[])[0]?.v ?? null };
  }
  insert(login: Login | null, table: string, row: Row, returning: string | null): Promise<Answer> {
    const names = Object.keys(row).map(word);
    const sql = `insert into public.${word(table)} (${names.join(', ')}) values (${names.map((_, i) => `$${i + 1}`).join(', ')})${returning ? ` returning ${word(returning)}` : ''}`;
    return this.run(login, sql, Object.values(row).map(plain));
  }
  update(login: Login | null, table: string, id: string, patch: Row): Promise<Answer> {
    const names = Object.keys(patch).map(word);
    return this.run(login, `update public.${word(table)} set ${names.map((n, i) => `${n} = $${i + 2}`).join(', ')} where id = $1 returning id`, [id, ...Object.values(patch).map(plain)]);
  }
  remove(login: Login | null, table: string, match: Record<string, string>): Promise<Answer> {
    const names = Object.keys(match).map(word);
    return this.run(login, `delete from public.${word(table)} where ${names.map((n, i) => `${n} = $${i + 1}`).join(' and ')}`, Object.values(match));
  }
}

// ---------------------------------------------------------------------------------------------------
// Over HTTP
// ---------------------------------------------------------------------------------------------------

/**
 * Every e-mail at example.com is a login of its own, all with the password test-password. Counters sign up
 * without an e-mail. Someone at signup.example.com must sign up first, and confirm.example.com also waits
 * for the e-mail to be confirmed: the first log in answers "not confirmed", the second works.
 */
async function serve(port: number): Promise<void> {
  const shop = await FakeSupabase.open();
  const people = new Map<string, Login>();
  const logins = new Map<string, Login>();
  const signedUp = new Map<string, { password: string; confirmed: boolean }>();
  const session = (login: Login) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const token = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: login.id, exp, is_anonymous: login.is_anonymous, role: 'authenticated' })}.${part({ n: logins.size })}`;
    logins.set(token, login);
    logins.set(`refresh-${token}`, login);
    return { access_token: token, refresh_token: `refresh-${token}`, token_type: 'bearer', expires_in: 3600, expires_at: exp, user: person(login) };
  };
  const person = (l: Login) => ({ id: l.id, aud: 'authenticated', role: 'authenticated', is_anonymous: l.is_anonymous, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
  const body = async (req: IncomingMessage): Promise<Row> => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    return parts.length ? (JSON.parse(Buffer.concat(parts).toString()) as Row) : {};
  };

  createServer((req, res) => {
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' });
      res.end(status === 204 || data === undefined ? undefined : JSON.stringify(data));
    };
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (req.method === 'OPTIONS') return send(204, undefined);
      if (url.pathname === '/') return send(200, 'ready');
      const token = (req.headers.authorization ?? '').replace('Bearer ', '');
      const login = logins.get(token) ?? null;
      const input = await body(req);
      if (url.pathname === '/auth/v1/token') {
        if (url.searchParams.get('grant_type') === 'refresh_token') {
          const old = logins.get(String(input.refresh_token));
          return old ? send(200, session(old)) : send(400, { error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' });
        }
        const email = String(input.email);
        const own = signedUp.get(email);
        if (own && input.password === own.password) {
          if (own.confirmed) return send(200, session(people.get(email)!));
          own.confirmed = true;
          return send(400, { error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
        }
        if (email.endsWith('@example.com') && input.password === 'test-password') {
          if (!people.has(email)) people.set(email, await shop.addLogin());
          return send(200, session(people.get(email)!));
        }
        return send(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      }
      if (url.pathname === '/auth/v1/signup') {
        if (!input.email) return send(200, session(await shop.addLogin(true)));
        const email = String(input.email);
        if (people.has(email)) return send(422, { error_code: 'user_already_exists', msg: 'User already registered' });
        const made = await shop.addLogin();
        people.set(email, made);
        const confirmed = !email.endsWith('@confirm.example.com');
        signedUp.set(email, { password: String(input.password), confirmed });
        return send(200, confirmed ? session(made) : person(made));
      }
      if (url.pathname === '/auth/v1/user') return login ? send(200, person(login)) : send(401, { message: 'no login' });
      if (url.pathname === '/auth/v1/logout') return send(204, undefined);
      const path = /^\/rest\/v1\/(rpc\/)?([a-z_]+)$/.exec(url.pathname);
      if (!path) return send(404, { message: 'not here' });
      const match = Object.fromEntries([...url.searchParams].filter(([, v]) => v.startsWith('eq.')).map(([k, v]) => [k, v.slice(3)]));
      const name = path[2]!;
      const a = path[1]
        ? await shop.rpc(login, name, input)
        : req.method === 'POST' ? await shop.insert(login, name, input, url.searchParams.get('select'))
        : req.method === 'PATCH' ? await shop.update(login, name, match.id ?? '', input)
        : await shop.remove(login, name, match);
      if (a.error) return send(a.status, a.error);
      const one = (req.headers.accept ?? '').includes('pgrst.object');
      return send(200, one ? (a.data as unknown[])[0] : a.data);
    })().catch((e: unknown) => send(500, { message: String(e) }));
  }).listen(port);
}

if (process.argv[1]?.endsWith('tests/live/server.ts')) void serve(Number(process.argv[2]));
