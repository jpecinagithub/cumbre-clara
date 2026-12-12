FROM node:24-alpine
WORKDIR /app
COPY package.json server.mjs ./
COPY lib ./lib
COPY public ./public
COPY data/peaks-es.json ./data/peaks-es.json
RUN mkdir -p data/tiles && chown -R node:node /app
USER node
ENV HOST=0.0.0.0 PORT=3920 NODE_ENV=production
EXPOSE 3920
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3920/api/health || exit 1
CMD ["node", "server.mjs"]
