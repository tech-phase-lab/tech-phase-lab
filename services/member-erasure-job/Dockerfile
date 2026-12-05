FROM node:24.22.1-bookworm-slim
WORKDIR /app
# Only `pg` is needed: reuse the resolute-api lockfile.
COPY services/resolute-api/package.json services/resolute-api/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY scripts/member-erasure-job.mjs ./scripts/member-erasure-job.mjs
USER node
ENV NODE_ENV=production
# Daily Railway cron (docs/DATA-RETENTION-2026-11-20.md §8.3). Off unless MEMBER_ERASURE_ENABLED / RESEARCH_RETENTION_PURGE_ENABLED is true.
RUN node scripts/member-erasure-job.mjs
CMD ["timeout", "--signal=TERM", "--kill-after=10s", "300s", "node", "scripts/member-erasure-job.mjs"]
