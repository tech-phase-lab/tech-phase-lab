FROM node:24.22.1-bookworm-slim
WORKDIR /app
# Only `pg` is needed: reuse the resolute-api lockfile.
COPY services/resolute-api/package.json services/resolute-api/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY scripts/resolute-shock-remove-1214.mjs ./scripts/resolute-shock-remove-1214.mjs
USER node
ENV NODE_ENV=production
# Inert unless RESOLUTE_SHOCK_REMOVE_1214=dry-run|apply is set on the (temporary) service; otherwise it prints DISABLED and exits 0.
RUN node scripts/resolute-shock-remove-1214.mjs
CMD ["timeout", "--signal=TERM", "--kill-after=10s", "120s", "node", "scripts/resolute-shock-remove-1214.mjs"]
