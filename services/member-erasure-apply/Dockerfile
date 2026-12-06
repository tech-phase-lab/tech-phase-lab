FROM node:24.22.1-bookworm-slim
WORKDIR /app
# Only `pg` is needed: reuse the resolute-api lockfile.
COPY services/resolute-api/package.json services/resolute-api/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY scripts/member-erasure-apply.mjs ./scripts/member-erasure-apply.mjs
COPY db/tech-phase/009_member_erasure.sql db/tech-phase/013_member_erasure_protected.sql db/tech-phase/017_member_erasure_unapproved_checkout.sql ./db/tech-phase/
COPY db/resolute/026_member_erasure.sql db/resolute/033_member_erasure_protected.sql ./db/resolute/
USER node
ENV NODE_ENV=production
# Inert unless MEMBER_ERASURE_APPLY=check|billing|resolute is set on the (temporary) service; otherwise it prints DISABLED and exits 0.
RUN node scripts/member-erasure-apply.mjs
CMD ["timeout", "--signal=TERM", "--kill-after=10s", "180s", "node", "scripts/member-erasure-apply.mjs"]
