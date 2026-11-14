# Multi-stage; vendors all deps so the image builds/runs with no internet at runtime.
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
RUN npm install
COPY . .
RUN npm -w @wb/shared run build && npm -w @wb/server run build
FROM node:20-alpine
WORKDIR /app
COPY --from=build /app /app
EXPOSE 8080
CMD ["node", "packages/server/dist/index.js"]
