/**
 * Simple Lambda MCP Handler
 * 
 * This is a simpler version that works with standard Lambda responses
 * without requiring the streaming complexity. Good for basic MCP usage.
 */

import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';
import { LambdaMcpHandler, McpToolProvider, McpResourceProvider, McpPromptProvider, PromptUtils } from 'serverless-mcp';

// Create and export the handler
export const handler = LambdaMcpHandler.create(
  {
    name: 'simple-mcp-server',
    version: '1.0.0',
    transport: {
      cors: {
        origin: '*',
        credentials: false,
      },
      maxMessageSize: 5 * 1024 * 1024, // 5MB
      enableMetrics: true,
      enableLogs: true,
    },
  },
  (server) => {
    // Register tools
    const toolProvider = new McpToolProvider();

    // Simple echo tool
    toolProvider.registerTool({
      name: 'echo',
      description: 'Echo back a message',
      inputSchema: {
        type: 'object',
        properties: {
          message: { type: 'string', description: 'Message to echo' },
        },
        required: ['message'],
      },
      handler: async (args: any) => ({
        echo: args.message,
        timestamp: new Date().toISOString(),
      }),
    });

    // Math calculator tool
    toolProvider.registerTool({
      name: 'calculate',
      description: 'Perform basic math operations',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: ['add', 'subtract', 'multiply', 'divide'],
            description: 'Math operation',
          },
          a: { type: 'number', description: 'First number' },
          b: { type: 'number', description: 'Second number' },
        },
        required: ['operation', 'a', 'b'],
      },
      handler: async (args: any) => {
        const { operation, a, b } = args;
        let result: number;

        switch (operation) {
          case 'add':
            result = a + b;
            break;
          case 'subtract':
            result = a - b;
            break;
          case 'multiply':
            result = a * b;
            break;
          case 'divide':
            if (b === 0) throw new Error('Division by zero');
            result = a / b;
            break;
          default:
            throw new Error(`Unknown operation: ${operation}`);
        }

        return { operation, a, b, result };
      },
    });

    // AWS Lambda info tool
    toolProvider.registerTool({
      name: 'lambda-info',
      description: 'Get Lambda function information',
      inputSchema: {
        type: 'object',
        properties: {},
        required: [],
      },
      handler: async () => ({
        functionName: process.env.AWS_LAMBDA_FUNCTION_NAME || 'unknown',
        functionVersion: process.env.AWS_LAMBDA_FUNCTION_VERSION || 'unknown',
        region: process.env.AWS_REGION || 'unknown',
        memorySize: process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE || 'unknown',
        logGroup: process.env.AWS_LAMBDA_LOG_GROUP_NAME || 'unknown',
        runtime: process.env.AWS_EXECUTION_ENV || 'unknown',
        nodeVersion: process.version,
        timestamp: new Date().toISOString(),
      }),
    });

    server.setToolProvider(toolProvider);

    // Register resources
    const resourceProvider = new McpResourceProvider();

    resourceProvider.registerResource({
      uri: 'lambda://status',
      name: 'Lambda Status',
      description: 'Current Lambda function status and metrics',
      mimeType: 'application/json',
      handler: () => ({
        uri: 'lambda://status',
        mimeType: 'application/json',
        text: JSON.stringify(
          {
            status: 'healthy',
            uptime: process.uptime(),
            memory: process.memoryUsage(),
            platform: process.platform,
            arch: process.arch,
            versions: process.versions,
            env: {
              functionName: process.env.AWS_LAMBDA_FUNCTION_NAME,
              region: process.env.AWS_REGION,
              accountId: process.env.AWS_ACCOUNT_ID,
            },
            timestamp: new Date().toISOString(),
          },
          null,
          2,
        ),
      }),
    });

    server.setResourceProvider(resourceProvider);

    // Register prompts
    const promptProvider = new McpPromptProvider();

    promptProvider.registerPrompt({
      name: 'test-tools',
      description: 'Test all available tools',
      arguments: [],
      handler: async () => [
        PromptUtils.createUserMessage(
          'Please test all available tools: echo "Hello", calculate 10 + 5, and get lambda info.',
        ),
        PromptUtils.createAssistantMessage(
          "I'll test all the available tools for you.",
        ),
      ],
    });

    server.setPromptProvider(promptProvider);
  },
);