FROM node:18-alpine

# Install missing shared libraries for Chromium
RUN apk add --no-cache \
      chromium \
      nss \
      freetype \
      harfbuzz \
      ca-certificates \
      ttf-freefont \
      nodejs \
      yarn

# Tell Puppeteer to skip installing Chrome mapping because we use the installed package.
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

WORKDIR /app

# Install dependencies first
COPY package*.json ./
RUN npm install

# Copy application files
COPY . .

# Expose port (Render/Koyeb sets this as process.env.PORT)
EXPOSE 3000

CMD ["npm", "start"]
