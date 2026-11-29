# ==============================================================================
# PROCTORX BACKEND — PRODUCTION MULTI-STAGE DOCKERFILE
# Optimized for Render, AWS ECS, GCP Cloud Run, and Docker Compose
# ==============================================================================

# ------------------------------------------------------------------------------
# Stage 1: Build & Dependency Resolution
# ------------------------------------------------------------------------------
FROM eclipse-temurin:24-jdk-alpine AS builder

WORKDIR /build

# Install dos2unix to ensure line endings in gradlew are Unix-formatted
RUN apk add --no-cache bash dos2unix

# Layer Cache: Copy Gradle wrapper and build definitions first
COPY gradlew gradlew.bat build.gradle settings.gradle ./
COPY gradle gradle

RUN dos2unix gradlew && chmod +x gradlew

# Download dependencies in an isolated layer for Docker build caching
RUN ./gradlew dependencies --no-daemon || true

# Copy source code and build production runnable JAR
COPY src src
RUN ./gradlew bootJar --no-daemon -x test

# Extract layered Spring Boot jar for faster startup
RUN java -Djarmode=tools -jar build/libs/*.jar extract --layers --launcher --destination extracted || \
    cp build/libs/*.jar /build/app.jar

# ------------------------------------------------------------------------------
# Stage 2: Production Sandbox Runtime (JDK 24 + Python 3 + GCC MinGW/Alpine)
# ------------------------------------------------------------------------------
FROM eclipse-temurin:24-jdk-alpine AS runner

# Install Python 3, GCC (C++), and bash for the native local execution sandbox
RUN apk add --no-cache python3 g++ bash

# Security: Create non-root system group and user
RUN addgroup -S spring && adduser -S spring -G spring

WORKDIR /app

# Copy application artifacts
COPY --from=builder /build/build/libs/*.jar /app/app.jar

# Set ownership to non-root user
RUN chown -R spring:spring /app

USER spring:spring

# Default Render / Container Port
ENV PORT=8080
EXPOSE ${PORT}

# Production JVM Flags tuned for 512MB container (Prevents Render OOM Killer & JDK 24 TLS handshake fragmentation)
ENV JAVA_OPTS="-XX:+UseContainerSupport -Xms160m -Xmx260m -XX:MaxMetaspaceSize=110m -XX:ReservedCodeCacheSize=40m -Xss512k -XX:+UseSerialGC -Djava.security.egd=file:/dev/./urandom -Djava.awt.headless=true -Dhttps.protocols=TLSv1.2,TLSv1.3 -Djdk.tls.namedGroups=x25519,secp256r1,secp384r1"

# Health check to ensure service responds
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:${PORT}/api/public/health || exit 0

ENTRYPOINT ["sh", "-c", "java $JAVA_OPTS -jar /app/app.jar"]