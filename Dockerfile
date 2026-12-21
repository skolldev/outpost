# Outpost as a single image: the Angular bundle is compiled into the Spring Boot
# jar, which serves it (dev.outpost.config.WebConfig). The UI and the server are
# not independently deployable — ui/src/app/core/models.ts mirrors the server's
# DTOs field for field, so a version skew between them is a broken app rather
# than a degraded one. One artifact makes that coupling structural.
#
# Build context is the repo root. The Outpost Version comes from
# server/scripts/outpost-version.sh; without it the image reports X.Y.Z+dev:
#   docker build --build-arg OUTPOST_VERSION="$(server/scripts/outpost-version.sh)" -t outpost .
#
# The jar doesn't depend on the CPU, so the Node and Gradle stages run once on
# the build machine's own platform. Only the runtime stage is per architecture,
# and it has no RUN step, so a multi-arch build needs no emulation.
#
# The app is served at the host root only. Sub-path deployments are not
# supported — put the reverse proxy at a subdomain instead.

# ── Stage 1: Angular bundle ─────────────────────────────────────────
FROM --platform=$BUILDPLATFORM node:24-alpine AS ui
WORKDIR /ui
RUN corepack enable
COPY ui/package.json ui/pnpm-lock.yaml ui/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY ui/ ./
RUN pnpm exec ng build

# ── Stage 2: Spring Boot jar, bundle included ───────────────────────
FROM --platform=$BUILDPLATFORM eclipse-temurin:25-jdk AS server
WORKDIR /workspace
# The build definition goes in first, without the sources: Gradle itself and
# every dependency then download into a layer that a source change leaves
# cached.
COPY server/gradlew server/settings.gradle server/build.gradle ./
COPY server/gradle/ gradle/
COPY server/buildSrc/ buildSrc/
RUN ./gradlew resolveDependencies --no-daemon
COPY server/ ./
# Staged before bootJar so the bundle lands in BOOT-INF/classes/static, where
# WebConfig's classpath:/static/ handlers find it.
COPY --from=ui /ui/dist/outpost-ui/browser/ src/main/resources/static/
ARG OUTPOST_VERSION
RUN ./gradlew bootJar --no-daemon ${OUTPOST_VERSION:+-PoutpostVersion=$OUTPOST_VERSION}

# ── Stage 3: runtime ────────────────────────────────────────────────
FROM gcr.io/distroless/java25-debian13:nonroot
LABEL org.opencontainers.image.source=https://github.com/skolldev/outpost
WORKDIR /app
COPY --from=server /workspace/build/libs/outpost.jar app.jar
EXPOSE 8080
# Without this flag the process outlives an OutOfMemoryError: whichever threads
# hit it are gone, so the container still counts as running but no longer
# answers or stores anything. Exiting hands it to the restart policy. The flag
# is here rather than in JAVA_TOOL_OPTIONS, which stays free for operators.
ENTRYPOINT ["java", "-XX:+ExitOnOutOfMemoryError", "-jar", "app.jar"]
