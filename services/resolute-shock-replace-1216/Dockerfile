FROM node:24.22.1-bookworm-slim
WORKDIR /app
# The resolute-api lockfile and source graph: the job reuses the service's own rule checks (headline, summary, RIZEL line).
COPY services/resolute-api/package.json services/resolute-api/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY services/resolute-api/*.mjs ./services/resolute-api/
COPY services/resolute-api/payments/ ./services/resolute-api/payments/
COPY lib/resolute/*.ts lib/resolute/thermometer-rosters.json ./lib/resolute/
COPY lib/membership/entitlements.ts ./lib/membership/entitlements.ts
COPY lib/legal/ ./lib/legal/
COPY lib/research/ ./lib/research/
COPY scripts/research/mu_fq4_recovery.json scripts/research/sources.json ./scripts/research/
COPY scripts/resolute-shock-replace-1216.mjs ./scripts/resolute-shock-replace-1216.mjs
USER node
ENV NODE_ENV=production
# Inert unless RESOLUTE_SHOCK_REPLACE_1216=dry-run|apply (or DRY_RUN=1) is set on the (temporary) service; otherwise it prints
# DISABLED and exits 0. This build step loads the whole import graph without credentials.
RUN node scripts/resolute-shock-replace-1216.mjs
CMD ["timeout", "--signal=TERM", "--kill-after=10s", "120s", "node", "scripts/resolute-shock-replace-1216.mjs"]
