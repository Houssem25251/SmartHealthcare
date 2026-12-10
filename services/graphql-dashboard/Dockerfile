# Built from the project root, because it also needs telemetry.proto
FROM node:24-alpine
WORKDIR /app/services/graphql-dashboard
COPY services/graphql-dashboard/package*.json ./
RUN npm ci --omit=dev
COPY services/graphql-dashboard/ ./
COPY services/grpc-telemetry/telemetry.proto ../grpc-telemetry/
RUN mkdir /data && chown node /data
USER node
EXPOSE 3003
CMD ["node", "server.js"]
