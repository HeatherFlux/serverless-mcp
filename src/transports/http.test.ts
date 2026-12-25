import { afterEach, describe, expect, it } from 'vitest';
import { HttpStreamingTransport } from './http.js';

describe('HttpStreamingTransport request body', () => {
  const transport = new HttpStreamingTransport({ port: 38917, maxMessageSize: 100_000 });
  const url = 'http://localhost:38917/mcp';

  afterEach(() => transport.close());

  it('rejects an oversized body once and keeps serving', async () => {
    await transport.start();
    const big = await fetch(url, { method: 'POST', body: 'x'.repeat(2_000_000) });
    expect(big.status).toBe(413);

    const next = await fetch(url, { method: 'POST', body: '{"jsonrpc":"2.0","method":"x"}' });
    expect(next.status).toBe(200);
  });
});
