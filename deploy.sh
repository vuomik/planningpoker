#!/usr/bin/env bash

# Exit immediately if a command exits with a non-zero status
set -e

# Load environment variables from .env.local
ENV_FILE=".env.local"
if [ -f "$ENV_FILE" ]; then
  echo "Loading configurations from $ENV_FILE..."
  # Source .env.local while ignoring comments
  export $(grep -v '^#' "$ENV_FILE" | xargs)
else
  echo "Error: $ENV_FILE file not found in current directory!"
  exit 1
fi

# Validate required variables
REQUIRED_VARS=(AWS_BUCKET_NAME AWS_REGION AWS_DOMAIN_NAME AWS_HOSTED_ZONE_ID)
for var in "${REQUIRED_VARS[@]}"; do
  if [ -z "${!var}" ]; then
    echo "Error: Environment variable $var is not set in $ENV_FILE!"
    exit 1
  fi
done

# Ensure region is us-east-1 due to CloudFront certificate requirement
if [ "$AWS_REGION" != "us-east-1" ]; then
  echo "Warning: AWS_REGION is set to '$AWS_REGION'. ACM Certificates for CloudFront MUST be in 'us-east-1'."
  echo "It is highly recommended to change AWS_REGION to 'us-east-1' in $ENV_FILE."
  read -p "Do you want to continue anyway? (y/N) " confirm_region
  if [[ ! $confirm_region =~ ^[Yy]$ ]]; then
    exit 1
  fi
fi

# Determine if local ~/.aws config exists to mount
AWS_MOUNT_OPTS=""
if [ -d "$HOME/.aws" ]; then
  AWS_MOUNT_OPTS="-v $HOME/.aws:/root/.aws"
fi

# Helper function to run AWS CLI commands inside Docker
aws_docker() {
  docker run --rm \
    $AWS_MOUNT_OPTS \
    -v "$(pwd)":/aws \
    -e AWS_ACCESS_KEY_ID \
    -e AWS_SECRET_ACCESS_KEY \
    -e AWS_SESSION_TOKEN \
    -e AWS_DEFAULT_REGION \
    -e AWS_PROFILE \
    amazon/aws-cli "$@"
}

# Step 1: Optionally deploy or update CloudFormation infrastructure
read -p "Do you want to deploy/update the AWS CloudFormation stack? (y/N) " deploy_cf
if [[ $deploy_cf =~ ^[Yy]$ ]]; then
  echo "--------------------------------------------------"
  echo "Deploying AWS CloudFormation stack via Docker..."
  echo "Stack Name: planning-poker-stack"
  echo "Bucket Name: $AWS_BUCKET_NAME"
  echo "Domain Name: $AWS_DOMAIN_NAME"
  echo "Hosted Zone ID: $AWS_HOSTED_ZONE_ID"
  echo "Region: $AWS_REGION"
  echo "--------------------------------------------------"

  aws_docker cloudformation deploy \
    --template-file template.yaml \
    --stack-name planning-poker-stack \
    --parameter-overrides \
      BucketName="$AWS_BUCKET_NAME" \
      DomainName="$AWS_DOMAIN_NAME" \
      HostedZoneId="$AWS_HOSTED_ZONE_ID" \
    --region "$AWS_REGION"

  echo "CloudFormation deployment complete!"
fi

# Step 2: Build the static Next.js application using Docker container
echo "--------------------------------------------------"
echo "Building static Next.js application inside Docker..."
echo "--------------------------------------------------"

# Run build via temporary Node container
docker run --rm \
  -v "$(pwd)":/app \
  -w /app \
  node:20-alpine \
  sh -c "npm ci && npm run build"

echo "Static export built successfully (files in out/ directory)!"

# Step 3: Sync static assets to S3 via Docker
echo "--------------------------------------------------"
echo "Syncing static assets to S3 bucket via Docker: s3://$AWS_BUCKET_NAME"
echo "--------------------------------------------------"
aws_docker s3 sync out/ s3://"$AWS_BUCKET_NAME" --delete

echo "S3 sync complete!"

# Step 4: Invalidate CloudFront Cache if distribution ID is provided
if [ -n "$AWS_CLOUDFRONT_DISTRIBUTION_ID" ]; then
  echo "--------------------------------------------------"
  echo "Invalidating CloudFront cache via Docker: $AWS_CLOUDFRONT_DISTRIBUTION_ID"
  echo "--------------------------------------------------"
  aws_docker cloudfront create-invalidation \
    --distribution-id "$AWS_CLOUDFRONT_DISTRIBUTION_ID" \
    --paths "/*"
  echo "CloudFront cache invalidation request created!"
else
  echo "--------------------------------------------------"
  echo "AWS_CLOUDFRONT_DISTRIBUTION_ID not set in $ENV_FILE. Skipping invalidation."
  echo "--------------------------------------------------"
fi

echo "Deployment complete!"
