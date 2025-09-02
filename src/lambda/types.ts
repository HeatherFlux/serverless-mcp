import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';

// AWS Lambda response streaming types
export interface StreamifyResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body?: string;
  isBase64Encoded?: boolean;
}

export type LambdaHandler = (
  event: APIGatewayProxyEvent,
  context: Context,
) => Promise<APIGatewayProxyResult | StreamifyResponse>;

export interface LambdaTransportOptions {
  cors?: {
    origin?: string | string[];
    credentials?: boolean;
    maxAge?: number;
  };
  maxMessageSize?: number;
  timeout?: number;
  enableMetrics?: boolean;
  enableLogs?: boolean;
}

export interface LambdaInvocationContext {
  requestId: string;
  functionName: string;
  functionVersion: string;
  memoryLimitInMB: string;
  remainingTimeInMillis: number;
}

export interface LambdaMcpEvent {
  httpMethod: 'POST' | 'GET' | 'OPTIONS';
  path: string;
  headers: Record<string, string>;
  body?: string;
  isBase64Encoded?: boolean;
  queryStringParameters?: Record<string, string>;
}
