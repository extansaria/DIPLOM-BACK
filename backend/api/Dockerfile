FROM node:18-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY backend/api ./backend/api

EXPOSE 3001

CMD ["node", "backend/api/server.js"]
