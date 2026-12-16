FROM node:24.22.1-bookworm-slim
WORKDIR /app
COPY services/resolute-api/package.json services/resolute-api/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY scripts/resolute-order-check-1216.mjs ./scripts/resolute-order-check-1216.mjs
USER node
ENV NODE_ENV=production
RUN node scripts/resolute-order-check-1216.mjs
CMD ["timeout", "--signal=TERM", "--kill-after=10s", "60s", "node", "scripts/resolute-order-check-1216.mjs"]
