FROM node:24.22.1-bookworm-slim
WORKDIR /app
# Only `pg` is needed: reuse the resolute-api lockfile.
COPY services/resolute-api/package.json services/resolute-api/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY scripts/tech-phase/apply-robot-payment.mjs ./scripts/tech-phase/apply-robot-payment.mjs
COPY db/tech-phase/014_robot_payment.sql ./db/tech-phase/014_robot_payment.sql
# PRO signup email queue (015): same image, start command `node scripts/tech-phase/apply-signup-mail.mjs` with TECH_PHASE_APPLY_SIGNUP_MAIL.
COPY scripts/tech-phase/apply-signup-mail.mjs ./scripts/tech-phase/apply-signup-mail.mjs
COPY db/tech-phase/015_signup_mail.sql db/tech-phase/016_card_payment_mails.sql ./db/tech-phase/
# PRO yearly by bank transfer (018) and its renewal reminders (019), owner Dec 11: same image, start command `node scripts/tech-phase/apply-pro-bank-orders.mjs` with TECH_PHASE_APPLY_PRO_BANK.
COPY scripts/tech-phase/apply-pro-bank-orders.mjs ./scripts/tech-phase/apply-pro-bank-orders.mjs
COPY db/tech-phase/018_pro_bank_orders.sql db/tech-phase/019_pro_renewal_mails.sql ./db/tech-phase/
# PRO without logging in (020), owner Dec 12: same image, start command `node scripts/tech-phase/apply-pro-guest-buyers.mjs` with TECH_PHASE_APPLY_PRO_GUEST.
COPY scripts/tech-phase/apply-pro-guest-buyers.mjs ./scripts/tech-phase/apply-pro-guest-buyers.mjs
COPY db/tech-phase/020_pro_guest_buyers.sql ./db/tech-phase/
USER node
ENV NODE_ENV=production
# Inert unless TECH_PHASE_APPLY_ROBOT_PAYMENT=live|sandbox is set on the (temporary) service; otherwise it prints DISABLED and exits 0.
RUN node scripts/tech-phase/apply-robot-payment.mjs && node scripts/tech-phase/apply-signup-mail.mjs && node scripts/tech-phase/apply-pro-bank-orders.mjs && node scripts/tech-phase/apply-pro-guest-buyers.mjs
CMD ["timeout", "--signal=TERM", "--kill-after=10s", "120s", "node", "scripts/tech-phase/apply-robot-payment.mjs"]
