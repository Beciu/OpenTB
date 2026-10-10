# The start-up updater (docker-compose.autoupdate.yml): the Docker CLI with
# Compose, plus git. It runs as the user that owns the OpenTB folder, in the
# host's docker group (see OPENTB_UID / DOCKER_GID in .env).
FROM docker:cli
RUN apk add --no-cache git
