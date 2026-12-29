FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
COPY test ./test
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "src/main.ts"]
