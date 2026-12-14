FROM registry.access.redhat.com/ubi9/python-312:latest
WORKDIR /opt/app
COPY index.html app.js catalog.js server.py watchlist.json \
     navigation.js navigation-state.js dashboard.css overview.css ./
COPY assets ./assets
COPY vendor ./vendor
EXPOSE 8080
USER 1001
CMD ["python3", "server.py", "8080"]