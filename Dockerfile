FROM node:24-alpine

# openssh-client provides ssh-keygen, git's SSH signing program (gpg.format=ssh).
ARG PACKAGES="git github-cli openssh-client"

WORKDIR /app

# Install system packages (git, gh, and any additional via build arg)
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

# Create non-root user and its home directory
RUN addgroup -g 1001 -S nodejs && adduser -S nodejs -u 1001
RUN mkdir -p /home/nodejs && chown -R nodejs:nodejs /home/nodejs

# Copy entrypoint script
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# Change ownership
# Create the session directory in the image so a fresh named volume inherits
# nodejs ownership (Docker creates mount points it doesn't find as root).
# The agent-socket directory is shared with the proxy container (same uid).
RUN mkdir -p /app/repo /app/.pi/sessions /run/sign-sock && chown -R nodejs:nodejs /app /run/sign-sock
USER nodejs
WORKDIR /app
ENV HOME=/home/nodejs
# openspec is a runtime dependency; expose its bin to the agent and Pi sessions
ENV PATH="/app/node_modules/.bin:$PATH"

# Expose port (if needed for agent)
EXPOSE 3000

# Prepare git identity/repo routing, then run the agent
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist/index.js"]
