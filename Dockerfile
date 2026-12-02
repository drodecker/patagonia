FROM nginx:alpine

# envsubst lives in gettext
RUN apk add --no-cache gettext

COPY index.html styles.css app.js core.js itinerary.csv itinerary.json flights.csv flights.json proposals.json config.js.template /usr/share/nginx/html/

# Two server configs; the entrypoint picks one (NocoDB proxy only when NOCODB_* env is set)
COPY nginx.conf nginx-nocodb.conf.template nginx-nocodb-location.conf.template /etc/nginx/patagonia/
COPY docker-entrypoint.sh /docker-entrypoint-patagonia.sh
RUN chmod +x /docker-entrypoint-patagonia.sh

EXPOSE 80

ENTRYPOINT ["/docker-entrypoint-patagonia.sh"]
CMD ["nginx", "-g", "daemon off;"]
