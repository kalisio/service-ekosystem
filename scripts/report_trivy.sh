#!/usr/bin/env bash
set -euo pipefail
# set -x

# Send the result of run_trivy.sh to slack.
# Run as a separate step, once the reports are uploaded, so that the message can link to them.
# Expected environment variables:
#  - TRIVY_OUTCOME: outcome of the scan step (success, failure ...)
#  - REPORTS_URL: optional link to the uploaded reports

THIS_FILE=$(readlink -f "${BASH_SOURCE[0]}")
THIS_DIR=$(dirname "$THIS_FILE")
ROOT_DIR=$(dirname "$THIS_DIR")
WORKSPACE_DIR="$(dirname "$ROOT_DIR")"

. "$THIS_DIR/kash/kash.sh"

# Same folder as in run_trivy.sh
REPORT_DIR="$TMP_DIR/trivy"

RET_CODE=1
if [ "${TRIVY_OUTCOME:-}" = "success" ]; then
    RET_CODE=0
fi

load_env_files "$WORKSPACE_DIR/development/common/SLACK_WEBHOOK_SERVICES.enc.env"
slack_trivy_report "$SLACK_WEBHOOK_SERVICES" "$REPORT_DIR/trivy-fs.json" "$RET_CODE" "${REPORTS_URL:-}"
