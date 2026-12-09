FROM node:24.22.1-bookworm-slim
WORKDIR /app
COPY services/resolute-api/package.json services/resolute-api/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY services/resolute-api/*.mjs ./services/resolute-api/
COPY services/resolute-api/payments/ ./services/resolute-api/payments/
COPY lib/resolute/*.ts lib/resolute/thermometer-rosters.json ./lib/resolute/
COPY lib/membership/entitlements.ts ./lib/membership/entitlements.ts
COPY lib/legal/ ./lib/legal/
COPY lib/research/ ./lib/research/
COPY scripts/research/mu_fq4_recovery.json scripts/research/sources.json scripts/research/fiscal_year_ends.json ./scripts/research/
USER node
ENV NODE_ENV=production PORT=3000
# Load the complete worker dependency graph without credentials, I/O or model calls.
RUN RESOLUTE_RIZEL_DAILY_REVIEW_ENABLED=false node services/resolute-api/rizel-daily-review-cli.mjs
RUN RESOLUTE_TODAY_PLAN_JOB_ENABLED=false node services/resolute-api/today-plan-job.mjs
EXPOSE 3000
CMD ["node", "services/resolute-api/index.mjs"]
