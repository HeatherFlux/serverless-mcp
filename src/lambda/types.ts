import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';

/**
 * Response format for AWS Lambda functions.
 * Used as an alternative to APIGatewayProxyResult.
 */
export interface StreamifyResponse {
  /** HTTP status code */
  statusCode: number;
  /** HTTP response headers */
  headers?: Record<string, string>;
  /** Response body */
  body?: string;
  /** Whether the body is base64 encoded */
  isBase64Encoded?: boolean;
}

/**
 * AWS Lambda HTTP Response Stream interface.
 *
 * This interface represents the response stream object provided by AWS Lambda
 * when using response streaming. It allows writing chunks of data and SSE events
 * directly to the HTTP response.
 */
export interface HttpResponseStream {
  /** Write a chunk of data to the response stream */
  write(chunk: string | Buffer): void;
  /** End the response stream */
  end(): void;
  /** Set the Content-Type header for the response */
  setContentType(contentType: string): void;
}

/**
 * Standard AWS Lambda handler function type.
 *
 * This type represents the traditional buffered Lambda handler that returns
 * a complete response object after processing.
 */
export type LambdaHandler = (
  event: APIGatewayProxyEvent,
  context: Context,
) => Promise<APIGatewayProxyResult | StreamifyResponse>;

/**
 * AWS Lambda streaming handler function type.
 *
 * This type represents a Lambda handler that supports response streaming.
 * Instead of returning a response object, it writes directly to a response stream.
 *
 * @param event - API Gateway proxy event
 * @param responseStream - Stream for writing response data
 * @param context - Lambda execution context
 */
export type LambdaStreamingHandler = (
  event: APIGatewayProxyEvent,
  responseStream: unknown,
  context: Context,
) => Promise<void>;

/**
 * Global AWS Lambda runtime interface.
 *
 * This interface represents the global `awslambda` object available in the
 * Lambda runtime when response streaming is enabled. It provides methods
 * for creating streaming handlers and HTTP response streams.
 */
export interface AwsLambdaGlobal {
  /** Wraps a handler to enable response streaming */
  streamifyResponse?: (handler: LambdaStreamingHandler) => LambdaStreamingHandler;
  /** HTTP response stream factory */
  HttpResponseStream?: {
    /**
     * Creates an HTTP response stream from a raw response stream.
     *
     * @param responseStream - Raw response stream from Lambda
     * @param metadata - Response metadata including status code and headers
     * @returns HTTP response stream instance
     */
    from(
      responseStream: unknown,
      metadata: { statusCode: number; headers?: Record<string, string> },
    ): HttpResponseStream;
  };
}

/**
 * Configuration options for Lambda transport.
 */
export interface LambdaTransportOptions {
  /** CORS configuration for HTTP responses */
  cors?: {
    /** Allowed origins (default: '*') */
    origin?: string | string[];
    /** Allow credentials (default: false) */
    credentials?: boolean;
    /** Max age for preflight cache in seconds (default: 86400) */
    maxAge?: number;
  };
  /** Maximum message size in bytes (default: 6MB for Lambda limit) */
  maxMessageSize?: number;
  /** Request timeout in milliseconds (default: 900000 / 15 minutes) */
  timeout?: number;
  /** Enable metrics collection (default: true) */
  enableMetrics?: boolean;
  /** Enable debug logging (default: true) */
  enableLogs?: boolean;
  /** Enable response streaming when available (default: true) */
  enableStreaming?: boolean;
  /** SSE keep-alive ping interval in milliseconds (default: 30000 / 30 seconds) */
  sseKeepAliveInterval?: number;
}

/**
 * Lambda invocation context information.
 *
 * Contains metadata about the current Lambda function invocation,
 * including resource limits and identifiers.
 */
export interface LambdaInvocationContext {
  /** AWS request ID for the invocation */
  requestId: string;
  /** Name of the Lambda function */
  functionName: string;
  /** Version or alias of the function */
  functionVersion: string;
  /** Memory limit configured for the function in MB */
  memoryLimitInMB: string;
  /** Remaining execution time in milliseconds */
  remainingTimeInMillis: number;
}

/**
 * Simplified Lambda event for MCP processing.
 *
 * This interface represents a normalized version of API Gateway events,
 * containing only the fields necessary for MCP request handling.
 */
export interface LambdaMcpEvent {
  /** HTTP method of the request */
  httpMethod: 'POST' | 'GET' | 'OPTIONS';
  /** Request path */
  path: string;
  /** HTTP request headers */
  headers: Record<string, string>;
  /** Request body (may be base64 encoded) */
  body?: string;
  /** Whether the body is base64 encoded */
  isBase64Encoded?: boolean;
  /** Query string parameters */
  queryStringParameters?: Record<string, string>;
}
