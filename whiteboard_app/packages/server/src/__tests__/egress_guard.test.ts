/**
 * B8 — runtime egress guard unit tests.
 *
 * Verifies the WB_ALLOWED_EGRESS list is parsed correctly and that host admission fails CLOSED:
 * on-host hosts (loopback + compose service names) are allowed; everything else is refused. This
 * is the runtime complement to the static egress scan (egress_static_scan.test.ts) and the e2e
 * request interceptor — together they cover source, runtime, and browser egress.
 */
import { describe, it, expect } from 'vitest';
import { parseAllowList, isAllowedHost } from '../egress.js';

describe('B8 · runtime egress guard', () => {
  it('parses the allow-list and always includes loopback', () => {
    const allow = parseAllowList('postgres,minio,client');
    expect(allow.has('postgres')).toBe(true);
    expect(allow.has('minio')).toBe(true);
    // loopback is implicit regardless of the env value
    expect(allow.has('localhost')).toBe(true);
    expect(allow.has('127.0.0.1')).toBe(true);
  });

  it('allows on-host hosts', () => {
    const allow = parseAllowList('localhost,127.0.0.1,postgres,minio,client');
    for (const h of ['localhost', '127.0.0.1', 'postgres', 'minio', 'client', '::1'])
      expect(isAllowedHost(h, allow)).toBe(true);
  });

  it('refuses any third-party host (fail closed)', () => {
    const allow = parseAllowList('localhost,127.0.0.1');
    for (const h of [
      'evil.example',
      'api.openai.com',
      'fonts.googleapis.com',
      's3.amazonaws.com',
      '8.8.8.8',
    ])
      expect(isAllowedHost(h, allow)).toBe(false);
  });

  it('treats an empty/undefined host as local (unix socket), not an off-host dial', () => {
    const allow = parseAllowList('localhost');
    expect(isAllowedHost(undefined, allow)).toBe(true);
    expect(isAllowedHost('', allow)).toBe(true);
  });
});
