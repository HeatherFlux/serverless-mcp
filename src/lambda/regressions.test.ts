import type { APIGatewayProxyEvent, Context } from 'aws-lambda';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { McpServer } from '../core/server.js';
import { McpResourceProvider } from '../resources/provider.js';
import { createTimeoutMiddleware } from '../tools/middleware.js';
import { McpToolProvider } from '../tools/provider.js';
import { LambdaStreamingTransport } from './transport.js';
import type { LambdaHandler, LambdaStreamingHandler } from './types.js';

const context = { awsRequestId: 'r', getRemainingTimeInMillis: () => 30000 } as Context;

// A Lambda Function URL event: the method lives in requestContext, not httpMethod
const urlEvent = (body: unknown) =>
  ({
    requestContext: { http: { method: 'POST' } },
    body: JSON.stringify(body),
  }) as unknown as APIGatewayProxyEvent;

const request = (method: string, params?: unknown) => ({ jsonrpc: '2.0', id: 1, method, params });

function buffered() {
  const transport = new LambdaStreamingTransport({ enableStreaming: false, enableLogs: false });
  const server = new McpServer(transport, { name: 't', version: '1' });
  const handler = transport.createHandler() as LambdaHandler;
  const call = async (body: unknown) => {
    const response = await handler(urlEvent(body), context);
    return { status: response.statusCode, body: response.body && JSON.parse(response.body) };
  };
  return { server, call };
}

async function streaming(body: unknown) {
  let output = '';
  vi.stubGlobal('awslambda', {
    streamifyResponse: (h: unknown) => h,
    HttpResponseStream: {
      from: () => ({
        write: (chunk: string) => {
          output += chunk;
        },
        end: () => {},
      }),
    },
  });
  const transport = new LambdaStreamingTransport({ enableLogs: false });
  new McpServer(transport, { name: 't', version: '1' });
  await (transport.createHandler() as LambdaStreamingHandler)(urlEvent(body), {}, context);
  return output;
}

describe('regressions', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('accepts Function URL events', async () => {
    const { call } = buffered();
    expect(await call(request('ping'))).toMatchObject({ status: 200, body: { result: {} } });
  });

  it('answers a malformed request at once, keeping its id', async () => {
    const { call } = buffered();
    const response = await call({ jsonrpc: '1.0', id: 1, method: 'ping' });
    expect(response.body).toMatchObject({ id: 1, error: { code: -32600 } });
  });

  it('leaves no timer behind after a streamed request', async () => {
    vi.useFakeTimers();
    expect(JSON.parse(await streaming(request('ping')))).toMatchObject({ id: 1, result: {} });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not wait for a reply to a streamed notification', async () => {
    vi.useFakeTimers();
    expect(await streaming({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBe('');
  });

  it('does not double-wrap tool errors', async () => {
    const { server, call } = buffered();
    server.setToolProvider(new McpToolProvider());
    const { body } = await call(request('tools/call', { name: 'missing' }));
    expect(body.error.message).toBe('Tool execution error in missing: Tool not found');
  });

  it('clears the timeout middleware timer', async () => {
    vi.useFakeTimers();
    await createTimeoutMiddleware(5000)(
      { toolName: 't', args: {}, timestamp: '' },
      async () => 'ok',
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it('caches only the resources that asked for it', async () => {
    const provider = new McpResourceProvider();
    let reads = 0;
    const live = McpResourceProvider.createDynamicResource(
      'memory://live',
      'l',
      () => `${++reads}`,
    );
    provider.registerResource(McpResourceProvider.createStaticResource('memory://a', 'a', 'a'), {
      cache: true,
    });
    provider.registerResource(live);
    await provider.readResource('memory://live');
    expect((await provider.readResource('memory://live')).text).toBe('2');
  });
});
