# A48: the API for the local demo (docker compose up). Render builds the app its own way.
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
COPY models/ranker_v1.json ./models/ranker_v1.json
RUN node -e "for (const f of ['./src/resources.json','./models/ranker_v1.json']) require(f)"
COPY openapi.yaml ./
USER node
EXPOSE 4000
# a new random login secret at every start, so none is stored in the repository (logging in again is enough)
CMD ["sh", "-c", "export JWT_SECRET=${JWT_SECRET:-$(node -e \"process.stdout.write(require('crypto').randomBytes(48).toString('hex'))\")}; exec node src/index.js"]
