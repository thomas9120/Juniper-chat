FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY server.js chat.html docs/ ./
EXPOSE 3456
CMD ["node", "server.js", "--port", "3456"]
