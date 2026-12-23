FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3210 FLYFATE_DIR=/data
WORKDIR /app
RUN mkdir -p /data && chown node:node /data
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --chown=node:node server.js config.js data.js index.html app.js account.js styles.css agency.css ./
COPY --chown=node:node public/ ./public/
COPY --chown=node:node lib/ ./lib/
COPY --chown=node:node assets/ ./assets/
COPY --chown=node:node tools/storage.js tools/check-mail.js tools/readiness.js ./tools/storage.js
USER node
EXPOSE 3210
VOLUME ["/data"]
CMD ["node","server.js"]
