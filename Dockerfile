FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY server.js chat.html ./
COPY docs/ ./docs/
EXPOSE 3456
CMD ["node", "server.js", "--port", "3456"]
