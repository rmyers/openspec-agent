FROM node:24-alpine

# openspec-status-dashboard: read-only status view for the openspec-agent.
# Own container, own dependencies (express only), no build step, and no
# agent code: it reads the shared sessions volume read-only.

RUN addgroup -g 1001 -S nodejs && adduser -S nodejs -u 1001

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server.js ./
COPY public ./public

# Create the mount point in the image so a fresh named volume inherits the
# nodejs ownership (Docker creates mount points it doesn't find as root).
RUN mkdir -p /app/.pi/sessions && chown -R nodejs:nodejs /app
USER nodejs
ENV HOME=/home/nodejs

EXPOSE 3001

CMD ["node", "server.js"]
