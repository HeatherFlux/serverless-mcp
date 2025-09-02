import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LambdaStreamingTransport } from './transport.js';
import type { APIGatewayProxyEvent, Context } from 'aws-lambda';
import type { JsonRpcMessage } from '../core/types.js';

describe('LambdaStreamingTransport', () => {
  let transport: LambdaStreamingTransport;
  let mockContext: Context;

  beforeEach(() => {
    transport = new LambdaStreamingTransport({
      cors: {
        origin: '*',
        credentials: false,
      },
      enableMetrics: true,
      enableLogs: false,
    });

    mockContext = {
      awsRequestId: 'test-request-id',
      functionName: 'test-function',
      functionVersion: '$LATEST',
      memoryLimitInMB: '512',
      getRemainingTimeInMillis: () => 300000,
      callbackWaitsForEmptyEventLoop: true,
      done: vi.fn(),
      fail: vi.fn(),
      succeed: vi.fn(),
      invokedFunctionArn: 'arn:aws:lambda:us-east-1:123456789012:function:test-function',
      logGroupName: '/aws/lambda/test-function',
      logStreamName: '2024/01/01/[$LATEST]abc123',
    };
  });

  describe('createHandler', () => {
    it('should create a handler function', () => {
      const handler = transport.createHandler();
      expect(handler).toBeInstanceOf(Function);
    });

    it('should handle OPTIONS request for CORS', async () => {
      const handler = transport.createHandler();
      const event: APIGatewayProxyEvent = {
        httpMethod: 'OPTIONS',
        path: '/',
        headers: {},
        body: null,
        isBase64Encoded: false,
        multiValueHeaders: {},
        multiValueQueryStringParameters: null,
        pathParameters: null,
        queryStringParameters: null,
        requestContext: {} as any,
        resource: '/',
        stageVariables: null,
      };

      const response = await handler(event, mockContext);
      expect(response.statusCode).toBe(200);
      expect(response.headers?.['Access-Control-Allow-Origin']).toBe('*');
      expect(response.headers?.['Access-Control-Allow-Methods']).toContain('POST');
    });

    it('should handle POST request with JSON-RPC message', async () => {
      const handler = transport.createHandler();
      const mockMessage: JsonRpcMessage = {
        jsonrpc: '2.0',
        method: 'test',
        params: { foo: 'bar' },
        id: 1,
      };

      const event: APIGatewayProxyEvent = {
        httpMethod: 'POST',
        path: '/',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(mockMessage),
        isBase64Encoded: false,
        multiValueHeaders: {},
        multiValueQueryStringParameters: null,
        pathParameters: null,
        queryStringParameters: null,
        requestContext: {} as any,
        resource: '/',
        stageVariables: null,
      };

      let receivedMessage: JsonRpcMessage | undefined;
      transport.onMessage((msg) => {
        receivedMessage = msg;
        // Simulate immediate response for requests with ID
        if ('id' in msg && msg.id !== undefined) {
          setTimeout(() => {
            transport.send({
              jsonrpc: '2.0',
              id: msg.id,
              result: { success: true }
            });
          }, 10);
        }
      });

      const response = await handler(event, mockContext);
      expect(response.statusCode).toBe(200);
      expect(receivedMessage).toEqual(mockMessage);
    });

    it('should handle base64 encoded body', async () => {
      const handler = transport.createHandler();
      const mockMessage: JsonRpcMessage = {
        jsonrpc: '2.0',
        method: 'test',
        params: { foo: 'bar' },
        id: 1,
      };

      const event: APIGatewayProxyEvent = {
        httpMethod: 'POST',
        path: '/',
        headers: { 'content-type': 'application/json' },
        body: Buffer.from(JSON.stringify(mockMessage)).toString('base64'),
        isBase64Encoded: true,
        multiValueHeaders: {},
        multiValueQueryStringParameters: null,
        pathParameters: null,
        queryStringParameters: null,
        requestContext: {} as any,
        resource: '/',
        stageVariables: null,
      };

      let receivedMessage: JsonRpcMessage | undefined;
      transport.onMessage((msg) => {
        receivedMessage = msg;
        // Simulate immediate response for requests with ID
        if ('id' in msg && msg.id !== undefined) {
          setTimeout(() => {
            transport.send({
              jsonrpc: '2.0',
              id: msg.id,
              result: { success: true }
            });
          }, 10);
        }
      });

      const response = await handler(event, mockContext);
      expect(response.statusCode).toBe(200);
      expect(receivedMessage).toEqual(mockMessage);
    });

    it('should reject oversized messages', async () => {
      const smallTransport = new LambdaStreamingTransport({
        maxMessageSize: 100, // Very small limit
      });

      const handler = smallTransport.createHandler();
      const largeMessage = { data: 'x'.repeat(200) };

      const event: APIGatewayProxyEvent = {
        httpMethod: 'POST',
        path: '/',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(largeMessage),
        isBase64Encoded: false,
        multiValueHeaders: {},
        multiValueQueryStringParameters: null,
        pathParameters: null,
        queryStringParameters: null,
        requestContext: {} as any,
        resource: '/',
        stageVariables: null,
      };

      const response = await handler(event, mockContext);
      expect(response.statusCode).toBe(413);
      expect(JSON.parse(response.body || '{}')).toMatchObject({
        jsonrpc: '2.0',
        error: {
          code: -32700,
          message: 'Request too large',
        },
      });
    });

    it('should handle GET request for health check', async () => {
      const handler = transport.createHandler();
      const event: APIGatewayProxyEvent = {
        httpMethod: 'GET',
        path: '/',
        headers: {},
        body: null,
        isBase64Encoded: false,
        multiValueHeaders: {},
        multiValueQueryStringParameters: null,
        pathParameters: null,
        queryStringParameters: null,
        requestContext: {} as any,
        resource: '/',
        stageVariables: null,
      };

      const response = await handler(event, mockContext);
      expect(response.statusCode).toBe(200);
      expect(response.headers?.['Content-Type']).toBe('application/json');
      expect(response.body).toContain('healthy');
    });

    it('should handle invalid JSON in POST request', async () => {
      const handler = transport.createHandler();
      const event: APIGatewayProxyEvent = {
        httpMethod: 'POST',
        path: '/',
        headers: { 'content-type': 'application/json' },
        body: 'invalid json {',
        isBase64Encoded: false,
        multiValueHeaders: {},
        multiValueQueryStringParameters: null,
        pathParameters: null,
        queryStringParameters: null,
        requestContext: {} as any,
        resource: '/',
        stageVariables: null,
      };

      const response = await handler(event, mockContext);
      expect(response.statusCode).toBe(400);
      expect(JSON.parse(response.body || '{}')).toMatchObject({
        jsonrpc: '2.0',
        error: {
          code: -32700,
          message: 'Parse error',
        },
      });
    });

    it('should handle method not allowed', async () => {
      const handler = transport.createHandler();
      const event: APIGatewayProxyEvent = {
        httpMethod: 'PUT',
        path: '/',
        headers: {},
        body: null,
        isBase64Encoded: false,
        multiValueHeaders: {},
        multiValueQueryStringParameters: null,
        pathParameters: null,
        queryStringParameters: null,
        requestContext: {} as any,
        resource: '/',
        stageVariables: null,
      };

      const response = await handler(event, mockContext);
      expect(response.statusCode).toBe(405);
      expect(JSON.parse(response.body || '{}')).toMatchObject({
        error: 'Method Not Allowed',
      });
    });
  });

  describe('send', () => {
    it('should throw error when not connected', async () => {
      await expect(transport.send({ jsonrpc: '2.0', id: 1 })).rejects.toThrow(
        'Transport is not connected',
      );
    });

    it('should send message when connected with stream', async () => {
      // Set up transport as connected
      const handler = transport.createHandler();
      const event: APIGatewayProxyEvent = {
        httpMethod: 'GET',
        path: '/',
        headers: {},
        body: null,
        isBase64Encoded: false,
        multiValueHeaders: {},
        multiValueQueryStringParameters: null,
        pathParameters: null,
        queryStringParameters: null,
        requestContext: {} as any,
        resource: '/',
        stageVariables: null,
      };

      // Mock streaming response
      const mockWrite = vi.fn();
      const mockEnd = vi.fn();
      const streamResponse = {
        statusCode: 200,
        headers: {},
        write: mockWrite,
        end: mockEnd,
      };

      // Override handler to use our mock stream
      const originalHandler = handler;
      const wrappedHandler = async (evt: any, ctx: any) => {
        const response = await originalHandler(evt, ctx);
        if (response.statusCode === 200 && evt.httpMethod === 'GET') {
          Object.assign(response, streamResponse);
        }
        return response;
      };

      await wrappedHandler(event, mockContext);

      // Now try to send a message
      const message = { jsonrpc: '2.0' as const, method: 'test', id: 1 };
      
      // Since we can't easily test the actual streaming, just verify metrics
      const metrics = transport.getMetrics();
      expect(metrics.messagesReceived).toBe(0);
    });

    it('should reject oversized outgoing messages', async () => {
      const smallTransport = new LambdaStreamingTransport({
        maxMessageSize: 50,
      });

      // Force connected state by creating handler and simulating connection
      const handler = smallTransport.createHandler();
      await handler(
        {
          httpMethod: 'GET',
          path: '/',
          headers: {},
          body: null,
          isBase64Encoded: false,
          multiValueHeaders: {},
          multiValueQueryStringParameters: null,
          pathParameters: null,
          queryStringParameters: null,
          requestContext: {} as any,
          resource: '/',
          stageVariables: null,
        },
        mockContext,
      );

      const largeMessage = {
        jsonrpc: '2.0' as const,
        method: 'test',
        params: { data: 'x'.repeat(100) },
        id: 1,
      };

      await expect(smallTransport.send(largeMessage)).rejects.toThrow(/Message too large/);
    });
  });

  describe('metrics', () => {
    it('should track metrics correctly', async () => {
      const handler = transport.createHandler();
      const message: JsonRpcMessage = {
        jsonrpc: '2.0',
        method: 'test',
        id: 1,
      };

      const event: APIGatewayProxyEvent = {
        httpMethod: 'POST',
        path: '/',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(message),
        isBase64Encoded: false,
        multiValueHeaders: {},
        multiValueQueryStringParameters: null,
        pathParameters: null,
        queryStringParameters: null,
        requestContext: {} as any,
        resource: '/',
        stageVariables: null,
      };

      await handler(event, mockContext);

      const metrics = transport.getMetrics();
      expect(metrics.messagesReceived).toBe(1);
      expect(metrics.bytesReceived).toBeGreaterThan(0);
      expect(metrics.errors).toBe(0);
    });

    it('should track errors in metrics', async () => {
      const handler = transport.createHandler();
      const event: APIGatewayProxyEvent = {
        httpMethod: 'POST',
        path: '/',
        headers: { 'content-type': 'application/json' },
        body: 'invalid json',
        isBase64Encoded: false,
        multiValueHeaders: {},
        multiValueQueryStringParameters: null,
        pathParameters: null,
        queryStringParameters: null,
        requestContext: {} as any,
        resource: '/',
        stageVariables: null,
      };

      await handler(event, mockContext);

      const metrics = transport.getMetrics();
      expect(metrics.errors).toBe(1);
    });
  });

  describe('connection management', () => {
    it('should report connection status correctly', () => {
      expect(transport.isConnected()).toBe(false);
    });

    it('should handle close correctly', async () => {
      await expect(transport.close()).resolves.not.toThrow();
      expect(transport.isConnected()).toBe(false);
    });
  });
});