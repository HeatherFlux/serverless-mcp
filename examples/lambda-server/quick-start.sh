#!/bin/bash

# Quick Start Script for Lambda MCP Server
# This script helps you quickly deploy and test the Lambda MCP server

set -e

echo "🚀 Lambda MCP Server Quick Start"
echo "================================"
echo ""

# Check prerequisites
check_command() {
    if ! command -v $1 &> /dev/null; then
        echo "❌ $1 is not installed. Please install it first."
        echo "   Installation: $2"
        exit 1
    fi
    echo "✅ $1 is installed"
}

echo "Checking prerequisites..."
check_command "aws" "https://aws.amazon.com/cli/"
check_command "sam" "brew install aws-sam-cli or pip install aws-sam-cli"
check_command "node" "https://nodejs.org/"
check_command "pnpm" "npm install -g pnpm"

# Check AWS credentials
echo ""
echo "Checking AWS credentials..."
if aws sts get-caller-identity &> /dev/null; then
    ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
    REGION=$(aws configure get region || echo "us-east-1")
    echo "✅ AWS credentials configured"
    echo "   Account: $ACCOUNT_ID"
    echo "   Region: $REGION"
else
    echo "❌ AWS credentials not configured"
    echo "   Run: aws configure"
    exit 1
fi

echo ""
echo "================================"
echo ""

# Menu
PS3="Please select an option: "
options=(
    "Build Lambda function"
    "Deploy to AWS (guided)"
    "Deploy to AWS (quick)"
    "Test locally with SAM"
    "Test deployed function"
    "View CloudWatch logs"
    "Delete stack"
    "Run all (build, deploy, test)"
    "Exit"
)

select opt in "${options[@]}"
do
    case $opt in
        "Build Lambda function")
            echo "📦 Building Lambda function..."
            pnpm install
            pnpm run build:handler
            echo "✅ Build complete!"
            ;;
            
        "Deploy to AWS (guided)")
            echo "🚀 Deploying to AWS (guided mode)..."
            pnpm run deploy
            echo "✅ Deployment complete!"
            ;;
            
        "Deploy to AWS (quick)")
            echo "🚀 Deploying to AWS (quick mode)..."
            pnpm run deploy:quick
            echo "✅ Deployment complete!"
            ;;
            
        "Test locally with SAM")
            echo "🏠 Starting local Lambda runtime..."
            echo "In another terminal, run: pnpm run test:local"
            pnpm run local
            ;;
            
        "Test deployed function")
            echo "🧪 Testing deployed function..."
            # Get function URL from stack
            FUNCTION_URL=$(aws cloudformation describe-stacks \
                --stack-name serverless-mcp-stack \
                --query 'Stacks[0].Outputs[?OutputKey==`FunctionUrl`].OutputValue' \
                --output text 2>/dev/null)
            
            if [ -z "$FUNCTION_URL" ]; then
                echo "❌ Function not deployed or URL not found"
                echo "   Deploy first with option 2 or 3"
            else
                echo "Function URL: $FUNCTION_URL"
                pnpm run test:client -- "$FUNCTION_URL"
            fi
            ;;
            
        "View CloudWatch logs")
            echo "📋 Streaming CloudWatch logs..."
            pnpm run logs
            ;;
            
        "Delete stack")
            read -p "⚠️  Are you sure you want to delete the stack? (y/N) " -n 1 -r
            echo
            if [[ $REPLY =~ ^[Yy]$ ]]; then
                echo "🗑️  Deleting stack..."
                aws cloudformation delete-stack --stack-name serverless-mcp-stack
                echo "✅ Stack deletion initiated"
            fi
            ;;
            
        "Run all (build, deploy, test)")
            echo "🎯 Running full deployment and test..."
            
            # Build
            echo "1️⃣ Building..."
            pnpm install
            pnpm run build:handler
            
            # Deploy
            echo "2️⃣ Deploying..."
            if [ -f "samconfig.toml" ]; then
                pnpm run deploy:quick
            else
                pnpm run deploy
            fi
            
            # Wait for deployment
            echo "3️⃣ Waiting for deployment to complete..."
            aws cloudformation wait stack-create-complete \
                --stack-name serverless-mcp-stack 2>/dev/null || \
            aws cloudformation wait stack-update-complete \
                --stack-name serverless-mcp-stack 2>/dev/null
            
            # Test
            echo "4️⃣ Testing..."
            FUNCTION_URL=$(aws cloudformation describe-stacks \
                --stack-name serverless-mcp-stack \
                --query 'Stacks[0].Outputs[?OutputKey==`FunctionUrl`].OutputValue' \
                --output text)
            
            echo "Function URL: $FUNCTION_URL"
            pnpm run test:client -- "$FUNCTION_URL"
            
            echo "✅ All done!"
            ;;
            
        "Exit")
            echo "👋 Goodbye!"
            break
            ;;
            
        *) echo "Invalid option $REPLY";;
    esac
    
    echo ""
    echo "Press Enter to continue..."
    read
done