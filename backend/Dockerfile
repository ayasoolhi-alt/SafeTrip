FROM node:22-bookworm-slim

WORKDIR /app

COPY backend/package*.json ./backend/
RUN if [ -f backend/package-lock.json ]; then \
      npm ci --omit=dev --prefix backend; \
    else \
      npm install --omit=dev --prefix backend; \
    fi && chown -R node:node /app

COPY --chown=node:node backend/src ./backend/src
COPY --chown=node:node frontend ./frontend

WORKDIR /app/backend
USER node

ENV NODE_ENV=production \
    PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "src/server.js"]
