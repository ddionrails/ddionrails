FROM alpine:3.25.0

RUN apk add --no-cache 'postfix=~3'

RUN echo "mynetworks_style = subnet" >> /etc/postfix/main.cf

ENTRYPOINT [ "postfix", "start-fg" ]
