#!/usr/bin/env node

/**
 * Test client for Lambda MCP Server (no SSE, pure HTTP)
 * 
 * Usage:
 *   npm run test:client -- <lambda-function-url>
 *   npm run test:local  (for local SAM testing)
 */

interface McpRequest {
  jsonrpc: '2.0';
  method: string;
  params?: any;
  id: number | string;
}

interface McpResponse {
  jsonrpc: '2.0';
  result?: any;
  error?: {
    code: number;
    message: string;
    data?: any;
  };
  id: number | string;
}

class LambdaMcpClient {
  private url: string;
  private requestId = 0;

  constructor(url: string) {
    this.url = url.endsWith('/') ? url.slice(0, -1) : url;
    console.log(`🔗 Connecting to Lambda MCP Server: ${this.url}`);
  }

  /**
   * Test health endpoint
   */
  async testHealth(): Promise<void> {
    console.log('\n🏥 Testing health endpoint...');
    
    try {
      const response = await fetch(this.url, {
        method: 'GET',
        headers: {
          'Accept': 'application/json',
        },
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();
      console.log('✅ Health check response:', JSON.stringify(data, null, 2));
    } catch (error) {
      console.error('❌ Health check failed:', error);
      throw error;
    }
  }

  /**
   * Send an MCP request via POST
   */
  async sendRequest(method: string, params?: any): Promise<McpResponse> {
    const request: McpRequest = {
      jsonrpc: '2.0',
      method,
      params,
      id: ++this.requestId,
    };

    console.log(`📤 Sending ${method} request:`, JSON.stringify(params || {}, null, 2));

    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify(request),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const result: McpResponse = await response.json();
      console.log('📥 Response received:', JSON.stringify(result, null, 2));
      
      return result;
    } catch (error) {
      console.error('❌ Request failed:', error);
      throw error;
    }
  }

  /**
   * Test the initialize method
   */
  async testInitialize(): Promise<void> {
    console.log('\n🔧 Testing initialize...');
    const response = await this.sendRequest('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {
        roots: { listChanged: true },
        sampling: {},
      },
      clientInfo: {
        name: 'lambda-test-client',
        version: '1.0.0',
      },
    });
    
    if (response.error) {
      throw new Error(`Initialize failed: ${response.error.message}`);
    }

    console.log('✅ Initialize successful');
  }

  /**
   * Test listing tools
   */
  async testListTools(): Promise<void> {
    console.log('\n🔧 Testing tools/list...');
    const response = await this.sendRequest('tools/list');
    
    if (response.error) {
      throw new Error(`List tools failed: ${response.error.message}`);
    }

    console.log('✅ Available tools:', response.result?.tools?.length || 0);
  }

  /**
   * Test calling a tool
   */
  async testCallTool(name: string, args: any): Promise<void> {
    console.log(`\n🔧 Testing tools/call for "${name}"...`);
    const response = await this.sendRequest('tools/call', {
      name,
      arguments: args,
    });

    if (response.error) {
      throw new Error(`Tool call failed: ${response.error.message}`);
    }

    console.log('✅ Tool response received');
  }

  /**
   * Test listing resources
   */
  async testListResources(): Promise<void> {
    console.log('\n📚 Testing resources/list...');
    const response = await this.sendRequest('resources/list');
    
    if (response.error) {
      throw new Error(`List resources failed: ${response.error.message}`);
    }

    console.log('✅ Available resources:', response.result?.resources?.length || 0);
  }

  /**
   * Test reading a resource
   */
  async testReadResource(uri: string): Promise<void> {
    console.log(`\n📚 Testing resources/read for "${uri}"...`);
    const response = await this.sendRequest('resources/read', { uri });
    
    if (response.error) {
      throw new Error(`Read resource failed: ${response.error.message}`);
    }

    console.log('✅ Resource content received');
  }

  /**
   * Test listing prompts
   */
  async testListPrompts(): Promise<void> {
    console.log('\n💬 Testing prompts/list...');
    const response = await this.sendRequest('prompts/list');
    
    if (response.error) {
      throw new Error(`List prompts failed: ${response.error.message}`);
    }

    console.log('✅ Available prompts:', response.result?.prompts?.length || 0);
  }

  /**
   * Run all tests
   */
  async runAllTests(): Promise<void> {
    try {
      console.log('\n═══════════════════════════════════════');
      console.log('  Lambda MCP Server Test Suite');
      console.log('═══════════════════════════════════════\n');

      // Test basic connectivity
      await this.testHealth();

      // Test MCP protocol methods
      await this.testInitialize();
      await this.testListTools();
      await this.testCallTool('echo', { message: 'Hello from Lambda!' });
      await this.testCallTool('calculate', { operation: 'add', a: 5, b: 3 });
      await this.testCallTool('aws-info', {});
      await this.testListResources();
      await this.testReadResource('lambda://function-info');
      await this.testListPrompts();

      console.log('\n🎉 All tests completed successfully!');
      
    } catch (error) {
      console.error('\n❌ Test suite failed:', error);
      process.exit(1);
    }
  }

  /**
   * Run performance test
   */
  async runPerformanceTest(): Promise<void> {
    console.log('\n⚡ Running performance test...');
    
    const requests = 10;
    const start = Date.now();
    
    const promises = Array.from({ length: requests }, (_, i) =>
      this.sendRequest('echo', { message: `Test message ${i + 1}` })
    );
    
    try {
      await Promise.all(promises);
      const duration = Date.now() - start;
      const rps = (requests / duration) * 1000;
      
      console.log(`✅ Performance test completed:`);
      console.log(`   Requests: ${requests}`);
      console.log(`   Duration: ${duration}ms`);
      console.log(`   RPS: ${rps.toFixed(2)}`);
    } catch (error) {
      console.error('❌ Performance test failed:', error);
    }
  }
}

// Main execution
async function main() {
  const url = process.argv[2] || process.env.LAMBDA_FUNCTION_URL || 'http://localhost:3001';
  
  if (!url) {
    console.error('Usage: test-client.ts <lambda-function-url>');
    console.error('Or set LAMBDA_FUNCTION_URL environment variable');
    process.exit(1);
  }

  const client = new LambdaMcpClient(url);
  
  // Check for performance test flag
  if (process.argv.includes('--perf')) {
    await client.runPerformanceTest();
  } else {
    await client.runAllTests();
  }
}

// Run if executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error('❌ Fatal error:', error);
    process.exit(1);
  });
}

export { LambdaMcpClient };