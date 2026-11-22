FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY frontend ./frontend
COPY build ./build
COPY vite.config.ts tsconfig.frontend.json ./
RUN npm run build

FROM node:24-alpine AS runtime
ARG RELAYHUB_RELEASE_ID=development
LABEL org.opencontainers.image.revision=$RELAYHUB_RELEASE_ID
ENV RELAYHUB_RELEASE_ID=$RELAYHUB_RELEASE_ID
ENV NODE_ENV=production
WORKDIR /app
RUN apk add --no-cache chromium font-noto-cjk
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/data/calendars /app/data/zentao-bugs-events /app/data/dingtalk-mcp /app/data/releases && chown -R node:node /app/data
USER node
CMD ["node", "dist/index.js"]
