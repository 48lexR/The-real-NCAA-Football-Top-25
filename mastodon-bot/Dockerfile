FROM node
    LABEL org.opencontainers.image.authors="cage <cage@cagebullard.net>"
WORKDIR /var/app
ENV TZ=UTC
COPY package*.json ./
RUN npm ci --omit=dev
COPY ./ ./
CMD ["node", "./"]
