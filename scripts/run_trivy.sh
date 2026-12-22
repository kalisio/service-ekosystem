#!/usr/bin/env bash
set -euo pipefail
# set -x

THIS_FILE=$(readlink -f "${BASH_SOURCE[0]}")
THIS_DIR=$(dirname "$THIS_FILE")
ROOT_DIR=$(dirname "$THIS_DIR")

. "$THIS_DIR/kash/kash.sh"

# On Github Actions, TMP_DIR is the runner temp folder, where the workflow picks the reports up
REPORT_DIR="$TMP_DIR/trivy"
# Issues of these severities make the job fail
FAIL_SEVERITIES="CRITICAL,HIGH"

## Scan the repository
##

begin_group "Scanning repository with Trivy ..."

mkdir -p "$REPORT_DIR"
# node_modules: dependencies are read from pnpm-lock.yaml, the installed modules would only add noise
# *.dockerignore: trivy wrongly parses Dockerfile.dockerignore files as Dockerfiles
trivy_scan_fs "$ROOT_DIR" "$REPORT_DIR/trivy-fs.json" \
    --skip-dirs node_modules \
    --skip-files "**/*.dockerignore"

end_group "Scanning repository with Trivy ..."

## Generate the reports and fail on blocking issues
##

echo "-> Reports written in $REPORT_DIR"
echo "-> Summary: $(trivy_summary "$REPORT_DIR/trivy-fs.json")"
# Before the blocking check below, which stops the script: uploaded to the Github Security tab by the workflow
trivy_sarif_report "$REPORT_DIR/trivy-fs.json" "$REPORT_DIR/trivy-fs.sarif" trivy-fs
trivy_report "$REPORT_DIR/trivy-fs.json" "$REPORT_DIR/trivy-fs.html" "$FAIL_SEVERITIES"
