FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends fontconfig fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
COPY server/package.json server/package-lock.json ./server/
RUN npm ci --prefix server --omit=dev --no-audit --no-fund
COPY server/organizer-erasure.mjs server/organizer-erasure-cli.mjs server/personal-data-erasure.mjs server/erasure-cli.mjs server/personal-data-retention.mjs server/retention-cli.mjs server/personal-data-consents.mjs server/index.mjs server/client-address.mjs server/mailer.mjs server/logger.mjs server/start.mjs server/hall-layout.mjs server/mailbox.mjs server/organizer-accounts.mjs server/organizer-http.mjs server/admin-cli.mjs ./server/
COPY dist/assets/event-status.js dist/assets/event-content-policy.js dist/assets/reservations-csv.js dist/assets/seat-section-name.js ./dist/assets/
COPY dist/consent.html dist/consent-support.html dist/organizer-consent.html ./dist/
COPY dist/assets/*.woff2 ./server/ticket-fonts/
CMD ["sh", "-c", "umask 077; exec node server/start.mjs"]
