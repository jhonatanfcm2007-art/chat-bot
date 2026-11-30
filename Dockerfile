FROM node:22-slim

WORKDIR /app

# Copiar manifiestos de dependencias
COPY package*.json ./
RUN npm install

# Copiar el código fuente completo
COPY . .

# Compilar assets del frontend Vite
RUN npm run build

EXPOSE 3000

ENV PORT=3000
ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=5120"

CMD ["node", "--max-old-space-size=5120", "server/index.js"]
