FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY frontend ./frontend
COPY vite.config.ts tsconfig.frontend.json ./
RUN npm run build

FROM node:24-alpine AS runtime
ARG RELEASE_ID=development
LABEL org.opencontainers.image.revision=$RELEASE_ID
ENV RELEASE_ID=$RELEASE_ID
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/data/calendars /app/data/zentao-bugs-events /app/data/dingtalk-mcp /app/data/releases /app/data/iris-update && chown -R node:node /app/data
USER node
CMD ["node", "dist/index.js"]
