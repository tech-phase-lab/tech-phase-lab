FROM node:24.22.1-bookworm-slim
WORKDIR /app
# Only `pg` is needed: reuse the resolute-api lockfile.
COPY services/resolute-api/package.json services/resolute-api/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY scripts/resolute/live-db-setup.mjs ./scripts/resolute/live-db-setup.mjs
COPY services/resolute-api/payments/live-config-check.mjs ./services/resolute-api/payments/live-config-check.mjs
# Dec 9: the one-time migrations for bank transfer (036) and guest card buyers (037), run only by an explicit start command.
# Dec 11: the one-time migration for the owner's RIZEL line and on/off switch (040), likewise only by an explicit start command.
# Dec 11: the one-time migration for the RESOLUTE buyer list view (039), likewise only by an explicit start command.
# Dec 13: the one-time migration for RESOLUTE card automatic renewal (041), likewise only by an explicit start command.
COPY scripts/resolute/apply-bank-orders.mjs scripts/resolute/apply-guest-card-buyers.mjs scripts/resolute/apply-owner-rizel-line.mjs \
     scripts/resolute/apply-buyer-list.mjs scripts/resolute/apply-card-renewal.mjs ./scripts/resolute/
COPY db/resolute/015_payments_live_role.sql db/resolute/016_live_entitlement_readers.sql db/resolute/021_guest_payments.sql \
     db/resolute/022_guest_receipt_queue.sql db/resolute/023_guest_receipt_sender.sql db/resolute/025_auto_renewal.sql \
     db/resolute/034_member_receipt_queue.sql db/resolute/036_bank_orders.sql db/resolute/037_guest_card_buyers.sql \
     db/resolute/039_buyer_list_reader.sql db/resolute/040_owner_rizel_line.sql db/resolute/041_card_renewal.sql ./db/resolute/
USER node
ENV NODE_ENV=production
# Inert unless RESOLUTE_LIVE_DB_SETUP=check|apply is set on the (temporary) service; otherwise it prints DISABLED and exits 0.
RUN node scripts/resolute/live-db-setup.mjs
CMD ["timeout", "--signal=TERM", "--kill-after=10s", "180s", "node", "scripts/resolute/live-db-setup.mjs"]
