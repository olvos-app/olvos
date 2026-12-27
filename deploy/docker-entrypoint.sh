#!/bin/sh
# SPDX-FileCopyrightText: 2026 The Olvos Authors
# SPDX-License-Identifier: AGPL-3.0-only
# Hosting platforms mount persistent disks owned by root. Make DATA_DIR writable for the `node` user,
# then drop root privileges before starting Olvos.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p "${DATA_DIR:-/data}"
  chown -R node:node "${DATA_DIR:-/data}"
  exec su-exec node "$@"
fi
exec "$@"
