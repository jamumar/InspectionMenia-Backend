FROM node:20-alpine AS builder

WORKDIR /app

# Install native dependencies required to compile better-sqlite3
RUN apk add --no-cache python3 make g++ sqlite

COPY package*.json ./
RUN npm ci

COPY . .

# Production stage
FROM node:20-alpine

WORKDIR /app

RUN apk add --no-cache sqlite-libs

COPY --from=builder /app /app

RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV PORT=5000
ENV HOST=0.0.0.0
ENV DATA_DIR=/app/data

EXPOSE 5000

CMD ["node", "server.js"]

