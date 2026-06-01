# Planning Poker (Static SPA)

A real-time, peer-to-peer Planning Poker application built with Next.js and PubNub. This project runs as a purely static Single Page Application (SPA), requiring no backend server.

---

## 🔑 Environment Configuration

Create or update `.env.local` in the project root:
```env
# PubNub Keys (Required for real-time syncing)
# Note: If these are left as placeholders, the app automatically falls back to active sandbox demo keys.
NEXT_PUBLIC_PUBNUB_PUBLISH_KEY=pub-c-your-publish-key
NEXT_PUBLIC_PUBNUB_SUBSCRIBE_KEY=sub-c-your-subscribe-key

# AWS Deployment Configuration
AWS_BUCKET_NAME=your-s3-bucket-name
AWS_REGION=us-east-1
AWS_DOMAIN_NAME=poker.yourdomain.com
AWS_HOSTED_ZONE_ID=Z1234567890

# Optional: Add this once the CloudFormation stack creates the distribution
AWS_CLOUDFRONT_DISTRIBUTION_ID=E1234567890
```

---

## 🛠️ Local Development

To run the Next.js development server (with live-reload) inside a Docker Node container:

```bash
docker compose up planning-poker-dev --build
```

Once started, open **[http://localhost:3001](http://localhost:3001)** in your browser.

---

## 📦 Testing the Production Static Build (Nginx)

To compile the application into a static export and serve it using an **Nginx** web server:

```bash
docker compose up planning-poker-nginx --build -d
```

- Access the static build at **[http://localhost:8001](http://localhost:8001)**.
- To view Nginx logs: `docker compose logs -f planning-poker-nginx`
- To stop the server: `docker compose down`

---

## ☁️ AWS Credentials Configuration

The deployment script (`deploy.sh`) uses the AWS CLI to deploy the CloudFormation stack and sync assets. It reads credentials from standard AWS locations. Configure your credentials using one of the following methods:

### Method 1: AWS CLI Configuration (Recommended)
Run the following command on your host machine to store your credentials in `~/.aws/credentials`:
```bash
aws configure
```

### Method 2: Temporary Environment Variables
Export your credentials in your current terminal session before running the deployment script:
```bash
export AWS_ACCESS_KEY_ID="your_access_key"
export AWS_SECRET_ACCESS_KEY="your_secret_key"
export AWS_DEFAULT_REGION="us-east-1"
```

### Method 3: Named Profiles
If you have multiple profiles in your AWS credential file, you can specify which profile to use:
```bash
export AWS_PROFILE="your-profile-name"
```

---

## 🚀 Deployment to AWS

To deploy the static application and Route 53-mapped CloudFront + S3 infrastructure to AWS:

1. Ensure your AWS credentials are configured in your terminal (using one of the methods above).
2. Run the deployment script:
   ```bash
   ./deploy.sh
   ```
3. The script will guide you through:
   - Creating/updating the AWS CloudFormation stack (which registers your SSL certificate, configures CloudFront, and points your Route 53 domain).
   - Building the static site using a Node.js Docker container.
   - Syncing the generated static files directly to your S3 bucket.
   - Invalidating the CloudFront cache to deploy the updates immediately.
