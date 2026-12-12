FROM node:24-alpine

ARG PACKAGES="git github-cli"

WORKDIR /app

# Install system packages (git, gh, and any additional packages via build arg)
RUN apk add --no-cache $PACKAGES

# Copy package files
COPY package*.json ./
COPY tsconfig.json ./

# Install dependencies (including devDependencies needed for the build)
RUN npm ci

# Copy source code
COPY src ./src

# Build TypeScript, then remove devDependencies to keep the image slim
RUN npm run build && npm prune --omit=dev && npm cache clean --force

# Create non-root user
RUN addgroup -g 1001 -S nodejs && adduser -S nodejs -u 1001

# Change ownership
RUN chown -R nodejs:nodejs /app
USER nodejs

# Expose port (if needed for agent)
EXPOSE 3000

# Run the agent
CMD ["node", "dist/index.js"]
