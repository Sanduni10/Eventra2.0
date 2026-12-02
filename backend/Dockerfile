FROM node:20-alpine
WORKDIR /app
COPY package.json .
RUN npm install --omit=dev
COPY . .
ARG SERVICE
ENV SERVICE=$SERVICE
CMD node $SERVICE/index.js
