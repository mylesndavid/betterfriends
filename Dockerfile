FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --production
COPY src/ src/
RUN mkdir -p data
EXPOSE 4444
CMD ["node", "src/index.js"]
