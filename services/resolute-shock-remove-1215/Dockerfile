FROM node:24.22.1-bookworm-slim
WORKDIR /app
# Only `pg` is needed: reuse the resolute-api lockfile.
COPY services/resolute-api/package.json services/resolute-api/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY scripts/resolute-shock-remove-1215.mjs ./scripts/resolute-shock-remove-1215.mjs
USER node
ENV NODE_ENV=production
# Inert unless RESOLUTE_SHOCK_REMOVE_1215=dry-run|apply (or DRY_RUN=1) is set on the (temporary) service; otherwise it prints DISABLED
# and exits 0.
RUN node scripts/resolute-shock-remove-1215.mjs
CMD ["timeout", "--signal=TERM", "--kill-after=10s", "120s", "node", "scripts/resolute-shock-remove-1215.mjs"]
