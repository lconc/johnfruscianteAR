FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# --ignore-scripts: mind-ar pulls in the native "canvas" package, which is only needed
# to compile targets in Node. We compile in the browser, so skip building it.
RUN npm ci --omit=dev --ignore-scripts
COPY server.js ./
COPY public ./public
# Mount a persistent volume here so uploaded pages and media survive restarts.
ENV DATA_DIR=/data
EXPOSE 3000
CMD ["node", "server.js"]
