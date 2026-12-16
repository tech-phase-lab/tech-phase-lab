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
COPY scripts/resolute-shock-precorrect.mjs ./scripts/resolute-shock-precorrect.mjs
COPY data/resolute-shock-precorrect.json ./data/resolute-shock-precorrect.json
USER node
ENV NODE_ENV=production
# Runs the correction in data/resolute-shock-precorrect.json (mode dry-run|apply, today's day only) or RESOLUTE_SHOCK_PRECORRECT=dry-run|apply
# (or DRY_RUN=1) set on the service; otherwise it prints
# DISABLED and exits 0. This build step loads the whole import graph without credentials.
RUN RESOLUTE_SHOCK_PRECORRECT_FILE=none node scripts/resolute-shock-precorrect.mjs
CMD ["timeout", "--signal=TERM", "--kill-after=10s", "120s", "node", "scripts/resolute-shock-precorrect.mjs"]
