FROM node:20-alpine AS build
WORKDIR /app
COPY . .
RUN npm install && npm -w @wb/shared run build && npm -w @wb/client run build
FROM nginx:alpine
COPY packages/client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/packages/client/dist /usr/share/nginx/html
EXPOSE 80
