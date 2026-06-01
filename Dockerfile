# Stage 1: Build the static Next.js application
FROM node:20-alpine AS builder

WORKDIR /app

# Copy dependency definitions and install
COPY package.json package-lock.json* ./
RUN npm ci

# Copy source code and build the static export
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Stage 2: Serve static content with Nginx
FROM nginx:alpine

# Copy the static export directory from build stage
COPY --from=builder /app/out /usr/share/nginx/html

# Apply our custom Nginx configuration
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
