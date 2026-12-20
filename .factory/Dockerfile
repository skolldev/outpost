# Everything Outpost's checks need. The factory adds it to the sandbox its agents work in.
FROM factory/nested-containers

USER root

COPY --from=eclipse-temurin:25-jdk /opt/java/openjdk /opt/java/openjdk
ENV JAVA_HOME=/opt/java/openjdk PATH=/opt/java/openjdk/bin:$PATH

# The server's check lints its scripts only where shellcheck is installed. The demo
# data for a PR's video comes from a Python script.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 shellcheck \
  && rm -rf /var/lib/apt/lists/*

RUN npm install --global pnpm@11.9.0
# Keeps pnpm's store out of the checkout.
ENV npm_config_store_dir=/home/agent/.pnpm-store pnpm_config_store_dir=/home/agent/.pnpm-store

# The database image the server's tests start, so a run doesn't download it.
RUN mkdir -p /opt/images \
  && skopeo copy docker://docker.io/library/postgres:17-alpine \
    docker-archive:/opt/images/postgres.tar:docker.io/library/postgres:17-alpine

USER 1000:1000
