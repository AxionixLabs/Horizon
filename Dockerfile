FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:24-alpine AS runtime
RUN apk add --no-cache libarchive-tools tesseract-ocr tesseract-ocr-data-chi_sim tesseract-ocr-data-eng
ARG RELAYHUB_RELEASE_ID=development
LABEL org.opencontainers.image.revision=$RELAYHUB_RELEASE_ID
ENV RELAYHUB_RELEASE_ID=$RELAYHUB_RELEASE_ID
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/data/calendars /app/data/zentao-bugs-events /app/data/dingtalk-mcp && chown -R node:node /app/data
USER node
CMD ["node", "dist/index.js"]
