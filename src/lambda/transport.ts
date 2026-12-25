import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';
import type { JsonRpcMessage } from '../core/types.js';
import type { Transport, TransportMetrics } from '../transports/types.js';
import type {
  AwsLambdaGlobal,
  HttpResponseStream,
  LambdaHandler,
  LambdaInvocationContext,
  LambdaMcpEvent,
  LambdaStreamingHandler,
  LambdaTransportOptions,
  StreamifyResponse,
} from './types.js';

/** API Gateway (v1) has httpMethod; Function URLs and HTTP APIs (v2) nest it in requestContext. */
function getHttpMethod(event: APIGatewayProxyEvent): string | undefined {
  const v2 = event as { requestContext?: { http?: { method?: string } } };
  return event.httpMethod ?? v2.requestContext?.http?.method;
}

function parseMessage(body: string): JsonRpcMessage {
  const message: unknown = JSON.parse(body);
  if (typeof message !== 'object' || message === null || Array.isArray(message)) {
    throw new Error('Message must be a JSON-RPC object');
  }
  return message as JsonRpcMessage;
}

function errorBody(
  id: string | number | null,
  code: number,
  message: string,
  cause?: unknown,
): string {
  const data = cause instanceof Error ? cause.message : cause;
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message, data } });
}

/**
 * AWS Lambda transport implementation with support for both buffered and streaming responses.
 *
 * This transport automatically detects and uses AWS Lambda response streaming when available,
 * providing real-time Server-Sent Events (SSE) support for MCP communication.
 *
 * @example
 * ```typescript
 * const transport = new LambdaStreamingTransport({
 *   enableStreaming: true,
 *   sseKeepAliveInterval: 30000,
 *   cors: { origin: '*' }
 * });
 * const handler = transport.createHandler();
 * export { handler };
 * ```
 *
 * @implements {Transport}
 */
export class LambdaStreamingTransport implements Transport {
  /** Handler for incoming JSON-RPC messages */
  private messageHandler?: (message: JsonRpcMessage) => void;

  /** Connection status flag */
  private connected = false;

  /** Map of pending response promises for request/response correlation */
  private pendingResponses = new Map<string | number, any>();

  /** Resolver for streaming mode responses */
  private responseResolver?: (message: JsonRpcMessage) => void;

  /** Current SSE stream for real-time updates */
  private currentStream?: { write: (data: string) => void; end: () => void };

  /** Transport metrics for monitoring */
  private metrics: TransportMetrics = {
    messagesSent: 0,
    messagesReceived: 0,
    bytesReceived: 0,
    bytesSent: 0,
    errors: 0,
  };

  /** Merged configuration options */
  private readonly options: Required<LambdaTransportOptions>;

  /**
   * Creates a new Lambda streaming transport instance.
   *
   * @param options - Configuration options for the transport
   * @param options.cors - CORS configuration for HTTP responses
   * @param options.maxMessageSize - Maximum message size in bytes (default: 6MB)
   * @param options.timeout - Request timeout in milliseconds (default: 15 minutes)
   * @param options.enableMetrics - Enable metrics collection (default: true)
   * @param options.enableLogs - Enable debug logging (default: true)
   * @param options.enableStreaming - Enable response streaming when available (default: true)
   * @param options.sseKeepAliveInterval - SSE keep-alive interval in ms (default: 30s)
   */
  constructor(options: LambdaTransportOptions = {}) {
    this.options = {
      cors: {
        origin: '*',
        credentials: false,
        maxAge: 86400,
        ...options.cors,
      },
      maxMessageSize: options.maxMessageSize ?? 6 * 1024 * 1024, // 6MB (Lambda limit)
      timeout: options.timeout ?? 900000, // 15 minutes max
      enableMetrics: options.enableMetrics ?? true,
      enableLogs: options.enableLogs ?? true,
      enableStreaming: options.enableStreaming ?? true,
      sseKeepAliveInterval: options.sseKeepAliveInterval ?? 30000, // 30 seconds
    };
  }

  /**
   * Creates the Lambda handler function with automatic streaming detection.
   *
   * This method returns either a standard Lambda handler or a streaming handler
   * based on the runtime environment and configuration. When AWS Lambda response
   * streaming is available and enabled, it returns a streaming handler that supports
   * real-time SSE connections.
   *
   * @returns Lambda handler function (buffered or streaming)
   *
   * @example
   * ```typescript
   * const transport = new LambdaStreamingTransport();
   * export const handler = transport.createHandler();
   * ```
   */
  createHandler(): LambdaHandler | LambdaStreamingHandler {
    const bufferedHandler = async (
      event: APIGatewayProxyEvent,
      context: Context,
    ): Promise<APIGatewayProxyResult | StreamifyResponse> => {
      this.connected = true;
      this.metrics.connectionTime = Date.now();

      const invocationContext: LambdaInvocationContext = {
        requestId: context.awsRequestId,
        functionName: context.functionName,
        functionVersion: context.functionVersion,
        memoryLimitInMB: context.memoryLimitInMB,
        remainingTimeInMillis: context.getRemainingTimeInMillis(),
      };

      try {
        return await this.handleLambdaEvent(event, invocationContext);
      } catch (error) {
        this.metrics.errors++;

        if (this.options.enableLogs) {
          console.error('Lambda transport error:', error);
        }

        return {
          statusCode: 500,
          headers: this.getCorsHeaders(),
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32603,
              message: 'Internal error',
              data: error instanceof Error ? error.message : String(error),
            },
          }),
        };
      }
    };

    const streamingHandler: LambdaStreamingHandler = async (
      event: APIGatewayProxyEvent,
      responseStream: unknown,
      context: Context,
    ): Promise<void> => {
      this.connected = true;
      this.metrics.connectionTime = Date.now();

      const metadata = {
        statusCode: 200,
        headers: {
          ...this.getCorsHeaders(),
          'Content-Type': getHttpMethod(event) === 'GET' ? 'text/event-stream' : 'application/json',
        },
      };

      // Convert to HTTP response stream
      const awslambda = globalThis.awslambda as AwsLambdaGlobal | undefined;
      if (!awslambda?.HttpResponseStream) {
        throw new Error('AWS Lambda streaming not available');
      }

      const httpResponseStream = awslambda.HttpResponseStream.from(responseStream, metadata);

      try {
        await this.handleStreamingRequest(event, httpResponseStream, context);
      } catch (error) {
        this.metrics.errors++;
        if (this.options.enableLogs) {
          console.error('Lambda streaming error:', error);
        }
        httpResponseStream.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32603,
              message: 'Internal error',
              data: error instanceof Error ? error.message : String(error),
            },
          }),
        );
        httpResponseStream.end();
      }
    };

    // Auto-detect streaming support
    const awslambda = (globalThis as { awslambda?: AwsLambdaGlobal }).awslambda;
    if (
      typeof awslambda?.streamifyResponse === 'function' &&
      this.options.enableStreaming !== false
    ) {
      return awslambda.streamifyResponse(streamingHandler) as LambdaStreamingHandler;
    }

    // Fallback to standard Lambda handler
    return bufferedHandler;
  }

  /**
   * Handles requests in streaming mode.
   *
   * This method processes HTTP requests when Lambda is configured for response streaming.
   * It supports:
   * - OPTIONS requests for CORS preflight
   * - GET requests for SSE connections
   * - POST requests for JSON-RPC messages
   *
   * @param event - API Gateway proxy event
   * @param responseStream - HTTP response stream for writing responses
   * @param context - Lambda execution context
   */
  private async handleStreamingRequest(
    event: APIGatewayProxyEvent,
    responseStream: HttpResponseStream,
    context: Context,
  ): Promise<void> {
    const method = getHttpMethod(event);

    // Handle OPTIONS for CORS
    if (method === 'OPTIONS') {
      responseStream.write('');
      responseStream.end();
      return;
    }

    // Handle GET for SSE
    if (method === 'GET') {
      await this.handleSSEConnection(responseStream, context);
      return;
    }

    // Handle POST for JSON-RPC
    if (method === 'POST') {
      const body = event.isBase64Encoded
        ? Buffer.from(event.body || '', 'base64').toString('utf-8')
        : event.body;

      if (!body) {
        responseStream.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32600, message: 'Invalid Request' },
          }),
        );
        responseStream.end();
        return;
      }

      let message: JsonRpcMessage;
      try {
        message = parseMessage(body);
      } catch (error) {
        this.metrics.errors++;
        responseStream.write(errorBody(null, -32700, 'Parse error', error));
        responseStream.end();
        return;
      }

      this.metrics.messagesReceived++;
      this.metrics.bytesReceived += Buffer.byteLength(body, 'utf-8');

      // Notifications get no response, so do not wait for one
      if (!('id' in message)) {
        this.messageHandler?.(message);
        responseStream.end();
        return;
      }

      const timeoutMs = this.responseTimeout(context.getRemainingTimeInMillis());
      let timer: NodeJS.Timeout | undefined;

      try {
        // Process the message and get response
        const responsePromise = new Promise<JsonRpcMessage>((resolve, reject) => {
          this.responseResolver = resolve;
          timer = setTimeout(() => reject(new Error('Response timeout')), timeoutMs);
        });

        this.messageHandler?.(message);

        // send() records the metrics for this response
        responseStream.write(JSON.stringify(await responsePromise));
      } catch (error) {
        this.metrics.errors++;
        responseStream.write(errorBody(message.id, -32603, 'Internal error', error));
      } finally {
        clearTimeout(timer);
        this.responseResolver = undefined;
        responseStream.end();
      }
      return;
    }

    // Method not allowed
    responseStream.write(JSON.stringify({ error: 'Method Not Allowed' }));
    responseStream.end();
  }

  /**
   * Establishes and manages an SSE connection for real-time updates.
   *
   * This method:
   * - Sends an initial connection event
   * - Sets up keep-alive pings to maintain the connection
   * - Configures timeout handling based on Lambda limits
   * - Stores the stream for sending MCP messages
   *
   * @param responseStream - HTTP response stream for SSE
   * @param context - Lambda execution context for timeout management
   */
  private async handleSSEConnection(
    responseStream: HttpResponseStream,
    context: Context,
  ): Promise<void> {
    // Send initial connection event
    responseStream.write('event: connected\n');
    responseStream.write(
      `data: ${JSON.stringify({
        status: 'connected',
        requestId: context.awsRequestId,
      })}\n\n`,
    );

    // Store stream for sending MCP messages
    this.currentStream = {
      write: (data: string) => responseStream.write(data),
      end: () => responseStream.end(),
    };

    // Keep-alive interval
    const keepAliveInterval = setInterval(() => {
      if (this.currentStream) {
        responseStream.write(':keepalive\n\n');
      }
    }, this.options.sseKeepAliveInterval);

    // Timeout handling
    const timeout = Math.min(this.options.timeout, context.getRemainingTimeInMillis() - 5000);

    // Stay pending until the stream is finished, so the invocation is not cut short
    await new Promise<void>((resolve) => {
      setTimeout(() => {
        clearInterval(keepAliveInterval);
        responseStream.write('event: timeout\n');
        responseStream.write('data: {"status":"timeout"}\n\n');
        responseStream.end();
        this.currentStream = undefined;
        resolve();
      }, timeout);
    });
  }

  /**
   * Writes an SSE event to the current stream.
   *
   * @param event - SSE event name
   * @param data - Event data to serialize and send
   */
  private writeSSE(event: string, data: any): void {
    if (!this.currentStream) {
      return;
    }

    this.currentStream.write(`event: ${event}\n`);
    this.currentStream.write(`data: ${JSON.stringify(data)}\n\n`);
  }

  /**
   * Handles Lambda events in buffered mode.
   *
   * This method processes HTTP requests when Lambda is not using response streaming.
   * It routes requests based on HTTP method:
   * - OPTIONS: CORS preflight
   * - GET: Health check endpoint
   * - POST: JSON-RPC message processing
   *
   * @param event - API Gateway proxy event
   * @param context - Lambda invocation context
   * @returns HTTP response object
   */
  private async handleLambdaEvent(
    event: APIGatewayProxyEvent,
    context: LambdaInvocationContext,
  ): Promise<APIGatewayProxyResult | StreamifyResponse> {
    const mcpEvent: LambdaMcpEvent = {
      httpMethod: getHttpMethod(event) as 'POST' | 'GET' | 'OPTIONS',
      path: event.path,
      headers: event.headers as Record<string, string>,
      body: event.body || undefined,
      isBase64Encoded: event.isBase64Encoded,
      queryStringParameters: (event.queryStringParameters as Record<string, string>) || undefined,
    };

    // Handle CORS preflight
    if (mcpEvent.httpMethod === 'OPTIONS') {
      return {
        statusCode: 200,
        headers: this.getCorsHeaders(),
        body: '',
      };
    }

    if (mcpEvent.httpMethod === 'POST') {
      return this.handlePostRequest(mcpEvent, context);
    }

    if (mcpEvent.httpMethod === 'GET') {
      return this.handleHealthCheck(mcpEvent, context);
    }

    return {
      statusCode: 405,
      headers: this.getCorsHeaders(),
      body: JSON.stringify({ error: 'Method Not Allowed' }),
    };
  }

  /**
   * Processes POST requests containing JSON-RPC messages.
   *
   * This method:
   * - Validates and parses the request body
   * - Enforces message size limits
   * - Processes JSON-RPC requests and waits for responses
   * - Handles notifications without waiting for responses
   *
   * @param event - Lambda MCP event with request data
   * @param context - Lambda invocation context, used to bound the response wait
   * @returns HTTP response with JSON-RPC result
   */
  private async handlePostRequest(
    event: LambdaMcpEvent,
    context: LambdaInvocationContext,
  ): Promise<APIGatewayProxyResult | StreamifyResponse> {
    if (!event.body) {
      return {
        statusCode: 400,
        headers: this.getCorsHeaders(),
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Invalid Request' },
        }),
      };
    }

    try {
      const body = event.isBase64Encoded
        ? Buffer.from(event.body, 'base64').toString('utf-8')
        : event.body;

      if (Buffer.byteLength(body, 'utf-8') > this.options.maxMessageSize) {
        return {
          statusCode: 413,
          headers: this.getCorsHeaders(),
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Request too large' },
          }),
        };
      }

      this.metrics.bytesReceived += Buffer.byteLength(body, 'utf-8');

      const message = parseMessage(body);
      this.metrics.messagesReceived++;

      if (!this.messageHandler) {
        return {
          statusCode: 500,
          headers: this.getCorsHeaders(),
          body: errorBody(
            'id' in message ? message.id : null,
            -32603,
            'Internal error: No message handler',
          ),
        };
      }

      // Notifications (no id) get no response
      if (!('id' in message) || message.id === undefined) {
        this.messageHandler(message);
        return {
          statusCode: 204, // No Content
          headers: this.getCorsHeaders(),
          body: '',
        };
      }

      const responsePromise = this.waitForResponse(
        message.id,
        this.responseTimeout(context.remainingTimeInMillis),
      );
      this.messageHandler(message);

      // send() records the metrics for this response
      return {
        statusCode: 200,
        headers: { ...this.getCorsHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(await responsePromise),
      };
    } catch (error) {
      this.metrics.errors++;

      return {
        statusCode: 400,
        headers: this.getCorsHeaders(),
        body: errorBody(null, -32700, 'Parse error', error),
      };
    }
  }

  /** Time to wait for a response, leaving a second to reply before Lambda stops the function. */
  private responseTimeout(remainingMs: number): number {
    return Math.max(0, Math.min(this.options.timeout, remainingMs - 1000));
  }

  /**
   * Handles GET requests for health checks.
   *
   * Returns Lambda function status and metrics including:
   * - Function name and version
   * - Request ID
   * - Remaining execution time
   * - Transport metrics
   *
   * @param _event - Lambda MCP event (unused)
   * @param context - Lambda invocation context
   * @returns HTTP response with health status
   */
  private async handleHealthCheck(
    _event: LambdaMcpEvent,
    context: LambdaInvocationContext,
  ): Promise<APIGatewayProxyResult | StreamifyResponse> {
    return {
      statusCode: 200,
      headers: {
        ...this.getCorsHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        status: 'healthy',
        requestId: context.requestId,
        functionName: context.functionName,
        functionVersion: context.functionVersion,
        remainingTime: context.remainingTimeInMillis,
        timestamp: new Date().toISOString(),
        metrics: this.getMetrics(),
      }),
    };
  }

  /**
   * Creates a promise that waits for a response to a specific message ID.
   *
   * Used in buffered mode to correlate requests with responses.
   * Includes timeout handling to prevent indefinite waiting.
   *
   * @param messageId - The ID of the message to wait for
   * @returns Promise that resolves with the response message
   * @throws Error if messageId is null/undefined or on timeout
   */
  private waitForResponse(
    messageId: string | number | null,
    timeoutMs: number,
  ): Promise<JsonRpcMessage> {
    return new Promise((resolve, reject) => {
      if (messageId === null || messageId === undefined) {
        reject(new Error('Cannot wait for response without message ID'));
        return;
      }

      const timeout = setTimeout(() => {
        this.pendingResponses.delete(messageId);
        reject(new Error('Response timeout'));
      }, timeoutMs);

      this.pendingResponses.set(messageId, { resolve, reject, timeout });
    });
  }

  /**
   * Generates CORS headers based on configuration.
   *
   * @returns Object containing CORS headers for HTTP responses
   */
  private getCorsHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};

    if (this.options.cors.origin) {
      headers['Access-Control-Allow-Origin'] = Array.isArray(this.options.cors.origin)
        ? this.options.cors.origin.join(',')
        : this.options.cors.origin;
    }

    if (this.options.cors.credentials) {
      headers['Access-Control-Allow-Credentials'] = 'true';
    }

    if (this.options.cors.maxAge) {
      headers['Access-Control-Max-Age'] = this.options.cors.maxAge.toString();
    }

    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Requested-With';

    return headers;
  }

  /**
   * Sends a JSON-RPC message through the appropriate channel.
   *
   * This method routes messages based on the current mode:
   * - In streaming mode with responseResolver: sends to POST request handler
   * - In SSE mode with currentStream: sends via Server-Sent Events
   * - For buffered responses: resolves pending promises
   *
   * @param message - JSON-RPC message to send
   * @throws Error if not connected or message exceeds size limit
   */
  async send(message: JsonRpcMessage): Promise<void> {
    if (!this.connected) {
      throw new Error('Transport is not connected');
    }

    const serialized = JSON.stringify(message);

    if (serialized.length > this.options.maxMessageSize) {
      throw new Error(`Message too large: ${serialized.length} bytes`);
    }

    this.metrics.bytesSent += Buffer.byteLength(serialized, 'utf-8');
    this.metrics.messagesSent++;

    // If we have a response resolver (buffered mode POST request)
    if (this.responseResolver) {
      this.responseResolver(message);
      return;
    }

    // If we have a current stream (SSE connection)
    if (this.currentStream) {
      this.writeSSE('message', message);
      return;
    }

    // Resolve pending response if this is a response message
    if (('result' in message || 'error' in message) && 'id' in message && message.id !== null) {
      const pending = this.pendingResponses.get(message.id);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingResponses.delete(message.id);
        pending.resolve(message);
        return;
      }
    }

    // No active connection
    if (this.options.enableLogs) {
      console.warn('No active connection to send message');
    }
  }

  /**
   * Registers a handler for incoming JSON-RPC messages.
   *
   * @param handler - Function to call when messages are received
   */
  onMessage(handler: (message: JsonRpcMessage) => void): void {
    this.messageHandler = handler;
  }

  /**
   * Closes the transport and cleans up resources.
   *
   * This method:
   * - Sets connection status to false
   * - Clears all pending response promises
   * - Rejects pending promises with close error
   */
  async close(): Promise<void> {
    this.connected = false;

    // Clean up any pending responses
    for (const [, pending] of this.pendingResponses) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Transport closed'));
    }
    this.pendingResponses.clear();
  }

  /**
   * Checks if the transport is currently connected.
   *
   * @returns True if connected, false otherwise
   */
  isConnected(): boolean {
    return this.connected;
  }

  /**
   * Returns a copy of the current transport metrics.
   *
   * @returns Transport metrics including message counts and byte totals
   */
  getMetrics(): TransportMetrics {
    return { ...this.metrics };
  }
}
