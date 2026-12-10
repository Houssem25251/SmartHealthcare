# Built from the project root, because it also serves the web client
FROM node:24-alpine
WORKDIR /app/gateway
COPY gateway/package*.json ./
RUN npm ci --omit=dev
COPY gateway/ ./
COPY client/ ../client/
COPY services/grpc-telemetry/telemetry.proto ../services/grpc-telemetry/
USER node
EXPOSE 8080
CMD ["node", "server.js"]
