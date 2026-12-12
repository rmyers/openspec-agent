FROM node:24-alpine

ARG PACKAGES="git gh"

WORKDIR /app

# Install system packages (git, gh, and any additional packages via build arg)
RUN apk add --no-cache $PACKAGES

# Install GitHub CLI (not in Alpine default repos)
RUN apk add --no-cache --repository http://dl-cdn.alpinelinux.org/alpine/edge/community gh || \
    (wget -qO - https://packages.cli.github.com/cli/github-cli.asc | apk --no-cache add --allow-untrusted - && \
     apk add --no-cache gh)

# Copy package files
COPY package*.json ./
COPY tsconfig.json ./

# Install dependencies
RUN npm ci --only=production && npm cache clean --force

# Copy source code
COPY src ./src

# Build TypeScript
RUN npm run build

# Create non-root user
RUN addgroup -g 1001 -S nodejs && adduser -S nodejs -u 1001

# Change ownership
RUN chown -R nodejs:nodejs /app
USER nodejs

# Expose port (if needed for agent)
EXPOSE 3000

# Run the agent
CMD ["node", "dist/index.js"]
