FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund

FROM node:20-alpine AS builder
WORKDIR /app
RUN apk add --no-cache openssl
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
RUN apk add --no-cache poppler-utils openssl
# Fonts for pdftoppm: PDFs that use standard (non-embedded) fonts such as Helvetica render blank without one.
RUN apk add --no-cache font-liberation fontconfig
RUN apk add --no-cache poppler-utils
# Python + pypdf read the PDF's own text when the page picture is blank (src/lib/pdf-text.ts).
RUN apk add --no-cache python3 py3-pypdf
ENV NODE_ENV=production
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
EXPOSE 3000
CMD ["node", "server.js"]
