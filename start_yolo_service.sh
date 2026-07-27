#!/usr/bin/env bash
set -euo pipefail

cd /data/mcf/llm_trajectory
exec conda run --no-capture-output -n yolo \
  uvicorn yolo_service.server:app --host 127.0.0.1 --port 8001
