import { McpServer } from '../core/server.js';
import { LambdaStreamingTransport } from './transport.js';
import type { LambdaHandler, LambdaStreamingHandler, LambdaTransportOptions } from './types.js';

/**
 * Configuration options for Lambda MCP server.
 */
export interface LambdaMcpServerOptions {
  /** Name of the MCP server */
  name: string;
  /** Version of the MCP server */
  version: string;
  /** Transport configuration options */
  transport?: LambdaTransportOptions;
  /** Enable metrics collection */
  enableMetrics?: boolean;
  /** Enable debug logging */
  enableLogs?: boolean;
}

/**
 * Lambda MCP handler that integrates McpServer with Lambda transport.
 *
 * This class provides a convenient way to create and configure an MCP server
 * for AWS Lambda deployments with support for both buffered and streaming responses.
 *
 * @example
 * ```typescript
 * const handler = LambdaMcpHandler.create(
 *   { name: 'my-server', version: '1.0.0' },
 *   (server) => {
 *     server.setToolProvider(toolProvider);
 *     server.setResourceProvider(resourceProvider);
 *   }
 * );
 * export { handler };
 * ```
 */
export class LambdaMcpHandler {
  /** MCP server instance */
  private server: McpServer;
  /** Lambda transport instance */
  private transport: LambdaStreamingTransport;

  /**
   * Creates a new Lambda MCP handler.
   *
   * @param options - Configuration options for the server
   */
  constructor(options: LambdaMcpServerOptions) {
    this.transport = new LambdaStreamingTransport(options.transport);
    this.server = new McpServer(this.transport, {
      name: options.name,
      version: options.version,
    });
  }

  /**
   * Gets the Lambda handler function.
   *
   * The returned handler can be either a standard Lambda handler or a
   * streaming handler depending on the runtime environment and configuration.
   *
   * @returns Lambda handler function (buffered or streaming)
   */
  getHandler(): LambdaHandler | LambdaStreamingHandler {
    return this.transport.createHandler();
  }

  /**
   * Configures the MCP server with providers.
   *
   * This method allows you to register tool providers, resource providers,
   * prompt providers, and other components with the MCP server.
   *
   * @param setup - Function that receives the server instance for configuration
   * @returns This handler instance for chaining
   *
   * @example
   * ```typescript
   * handler.configure((server) => {
   *   server.setToolProvider(toolProvider);
   *   server.setResourceProvider(resourceProvider);
   * });
   * ```
   */
  configure(setup: (server: McpServer) => void): this {
    setup(this.server);
    return this;
  }

  /**
   * Gets the MCP server instance for direct access.
   *
   * @returns The MCP server instance
   */
  getServer(): McpServer {
    return this.server;
  }

  /**
   * Gets transport metrics.
   *
   * @returns Transport metrics including message counts and byte totals
   */
  getMetrics() {
    return this.transport.getMetrics();
  }

  /**
   * Creates a Lambda handler with automatic setup.
   *
   * This static factory method provides a convenient way to create and configure
   * a Lambda handler in a single step.
   *
   * @param options - Configuration options for the server
   * @param setup - Optional function to configure the server with providers
   * @returns Lambda handler function ready for export
   *
   * @example
   * ```typescript
   * export const handler = LambdaMcpHandler.create(
   *   {
   *     name: 'my-mcp-server',
   *     version: '1.0.0',
   *     transport: {
   *       enableStreaming: true,
   *       cors: { origin: '*' }
   *     }
   *   },
   *   (server) => {
   *     // Configure providers
   *     server.setToolProvider(toolProvider);
   *   }
   * );
   * ```
   */
  static create(
    options: LambdaMcpServerOptions,
    setup?: (server: McpServer) => void,
  ): LambdaHandler | LambdaStreamingHandler {
    const handler = new LambdaMcpHandler(options);

    if (setup) {
      handler.configure(setup);
    }

    return handler.getHandler();
  }
}
