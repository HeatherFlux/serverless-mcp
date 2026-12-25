/**
 * Example: AWS Lambda Function URL with Response Streaming
 *
 * This example shows how to deploy serverless-mcp with AWS Lambda Function URLs
 * configured for RESPONSE_STREAM mode to support real-time MCP communication.
 */

import { LambdaMcpHandler } from '../src/lambda/handler.js';
import { McpToolProvider } from '../src/tools/provider.js';

// Create the Lambda handler with streaming support
export const handler = LambdaMcpHandler.create(
  {
    name: 'streaming-mcp-server',
    version: '1.0.0',
    transport: {
      // Streaming is enabled by default when available
      enableStreaming: true,

      // Configure SSE keep-alive interval (default: 30s)
      sseKeepAliveInterval: 30000,

      // CORS configuration for browser clients
      cors: {
        origin: '*',
        credentials: false,
      },
    },
  },
  (server) => {
    // Register a sample tool
    const toolProvider = new McpToolProvider();

    toolProvider.registerTool({
      name: 'echo',
      description: 'Echo back the provided message',
      inputSchema: {
        type: 'object',
        properties: {
          message: { type: 'string', description: 'Message to echo' },
        },
        required: ['message'],
      },
      handler: async ({ message }) => {
        return { echo: message };
      },
    });

    // Long-running tool that benefits from streaming
    toolProvider.registerTool({
      name: 'count',
      description: 'Count to a specified number with delays',
      inputSchema: {
        type: 'object',
        properties: {
          to: { type: 'number', description: 'Number to count to' },
          delay: { type: 'number', description: 'Delay in ms between counts' },
        },
        required: ['to'],
      },
      handler: async (args) => {
        const { to, delay = 1000 } = args as { to: number; delay?: number };
        const results: number[] = [];
        for (let i = 1; i <= to; i++) {
          results.push(i);
          await new Promise(resolve => setTimeout(resolve, delay));
        }
        return { counts: results, total: to };
      },
    });

    server.setToolProvider(toolProvider);
  }
);

/**
 * Deployment Instructions:
 *
 * 1. Build and package your Lambda function:
 *    npm run build
 *    zip -r function.zip dist/ node_modules/ package.json
 *
 * 2. Create Lambda function with streaming support:
 *    aws lambda create-function \
 *      --function-name streaming-mcp-server \
 *      --runtime nodejs22.x \
 *      --handler dist/examples/lambda-streaming-example.handler \
 *      --role arn:aws:iam::YOUR_ACCOUNT:role/lambda-role \
 *      --zip-file fileb://function.zip \
 *      --timeout 900
 *
 * 3. Create Function URL with RESPONSE_STREAM mode:
 *    aws lambda create-function-url-config \
 *      --function-name streaming-mcp-server \
 *      --invoke-mode RESPONSE_STREAM \
 *      --auth-type NONE
 *
 *    A public URL needs both permissions below, or every request gets a 403.
 *    They let anyone on the internet call the function.
 *    aws lambda add-permission --function-name streaming-mcp-server \
 *      --statement-id url --action lambda:InvokeFunctionUrl \
 *      --principal '*' --function-url-auth-type NONE
 *    aws lambda add-permission --function-name streaming-mcp-server \
 *      --statement-id invoke --action lambda:InvokeFunction \
 *      --principal '*' --invoked-via-function-url
 *
 * 4. Test the deployment:
 *    # Test JSON-RPC
 *    curl -X POST https://YOUR_URL.lambda-url.region.on.aws/mcp \
 *      -H "Content-Type: application/json" \
 *      -d '{"jsonrpc":"2.0","method":"tools/list","params":{},"id":1}'
 *
 *    # Test SSE streaming
 *    curl -N -H "Accept: text/event-stream" \
 *      https://YOUR_URL.lambda-url.region.on.aws/mcp
 *
 * Expected Benefits:
 * - ✅ No more 405 errors with RESPONSE_STREAM mode
 * - ✅ Real-time SSE connections for MCP updates
 * - ✅ Support for long-running operations (like the count tool)
 * - ✅ Reduced latency (TTFB <100ms vs seconds)
 * - ✅ Support for responses up to 20MB (vs 6MB buffered)
 */