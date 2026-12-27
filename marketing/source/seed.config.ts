import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['marketing/source/seed.ts'], environment: 'node', env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' }, testTimeout: 110_000 } });
