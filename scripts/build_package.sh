#!/usr/bin/env bash
set -euo pipefail
# set -x

THIS_FILE=$(readlink -f "${BASH_SOURCE[0]}")
THIS_DIR=$(dirname "$THIS_FILE")
ROOT_DIR=$(dirname "$THIS_DIR")
WORKSPACE_DIR="$(dirname "$ROOT_DIR")"

. "$THIS_DIR/kash/kash.sh"

slack_report() {
    slack_ci_report "$ROOT_DIR" "$CI_STEP_NAME" "$KASH_EXIT_CODE" "$SLACK_WEBHOOK_SERVICES"
}

## Monorepo configuration
##

PACKAGE_PREFIX="service-"
DOCKER_NAMESPACE="kalisio"
DEV_TAG="dev"
MAIN_BRANCH="master"
EXTRA_FULL_REBUILD_PATHS=()

## Parse options
##

DEFAULT_NODE_VER=24
DEFAULT_DEBIAN_VER=bookworm
NODE_VER=$DEFAULT_NODE_VER
DEBIAN_VER=$DEFAULT_DEBIAN_VER
PUBLISH=false
CI_STEP_NAME="Build package"
while getopts "d:n:pr:" option; do
    case $option in
        d) # defines debian version
            DEBIAN_VER=$OPTARG
            ;;
        n) # defines node version
            NODE_VER=$OPTARG
            ;;
        p) # publish images to the registry
            PUBLISH=true
            ;;
        r) # report outcome to slack
            CI_STEP_NAME=$OPTARG
            load_env_files "$WORKSPACE_DIR/development/common/SLACK_WEBHOOK_SERVICES.enc.env"
            add_function_to_trap slack_report
            ;;
        *)
            ;;
    esac
done

## Determine what to build (pnpm filter) and how to tag it (short tag)
##

begin_group "Determining what to build ..."

FILTER_AND_TAG=$(resolve_build_filter_and_tag \
    "$ROOT_DIR" "$PACKAGE_PREFIX" "$DEV_TAG" "${INPUT_PACKAGES:-}" \
    "$(get_git_tag "$ROOT_DIR")" "$(get_git_branch "$ROOT_DIR")" "$MAIN_BRANCH" \
    "${EXTRA_FULL_REBUILD_PATHS[@]}")
FILTER=${FILTER_AND_TAG%%$'\n'*}
SHORT_TAG=${FILTER_AND_TAG##*$'\n'}
IMAGE_TAG="$SHORT_TAG-node$NODE_VER-$DEBIAN_VER"

echo "-> Filter: $FILTER"
echo "-> Image tag: $IMAGE_TAG"

end_group "Determining what to build ..."

## Build the images
##

begin_group "Building images ..."

use_node "$NODE_VER"
ensure_pnpm

load_env_files "$WORKSPACE_DIR/development/common/kalisio_dockerhub.enc.env"

export KALISIO_DOCKERHUB_URL
export IMAGE_TAG
export NODE_VERSION="$NODE_VER"
export DEBIAN_VERSION="$DEBIAN_VER"

# As in apps, the kli file is copied in the workspace where the containers built from it
# use it to install & link modules. Only on the main branch, as in setup_workspace.sh:
# release tags and other branches install dependencies from the catalog.
rm -f "$WORKSPACE_DIR/kli.js"
if [ -z "$(get_git_tag "$ROOT_DIR")" ] && [ "$(get_git_branch "$ROOT_DIR")" = "$MAIN_BRANCH" ]; then
    KLI_FILE="$WORKSPACE_DIR/development/workspaces/services/service-ekosystem/dev/service-ekosystem.js"
    cp "$KLI_FILE" "$WORKSPACE_DIR/kli.js"
    echo "Will use kli file $KLI_FILE to install and link modules ..."
fi

pnpm $FILTER --workspace-concurrency=1 run "/^build/"

rm -f "$WORKSPACE_DIR/kli.js"

end_group "Building images ..."

## Scan the images that were actually built with Trivy
## Report only: findings or a trivy failure never fail the build, the reports are uploaded by the workflow
##

# On Github Actions, TMP_DIR is the runner temp folder, where the workflow picks the reports up
TRIVY_REPORT_DIR="$TMP_DIR/trivy"
mkdir -p "$TRIVY_REPORT_DIR"
for D in "$ROOT_DIR"/packages/"$PACKAGE_PREFIX"*/; do
    PKG=$(basename "$D")
    IMAGE="$KALISIO_DOCKERHUB_URL/$DOCKER_NAMESPACE/${PKG#"$PACKAGE_PREFIX"}:$IMAGE_TAG"
    # Same rule as publish_images: only the images this run built
    docker image inspect "$IMAGE" > /dev/null 2>&1 || continue

    begin_group "Scanning $IMAGE with Trivy ..."
    REPORT="$TRIVY_REPORT_DIR/trivy-$PKG"
    # The sarif report is uploaded to the Github Security tab by the workflow, one category per image
    { trivy_scan_image "$IMAGE" "$REPORT.json" \
        && trivy_report "$REPORT.json" "$REPORT.html" "" \
        && trivy_sarif_report "$REPORT.json" "$REPORT.sarif" "trivy-image-${PKG#"$PACKAGE_PREFIX"}"; } \
        || echo "-> Trivy could not scan $IMAGE (see above), the build goes on"
    end_group "Scanning $IMAGE with Trivy ..."
done

## Publish the images that were actually built
##

[ "$PUBLISH" = true ] || exit 0

decrypt_stdout "$WORKSPACE_DIR/development/common/KALISIO_DOCKERHUB_PASSWORD.enc.value" | docker login --username "$KALISIO_DOCKERHUB_USERNAME" --password-stdin "$KALISIO_DOCKERHUB_URL"

# On a release tag (@<scope>/<package>@<version>), the highest stable release of
# the package is also published as 'latest' (on the default node/debian combo).
LATEST=false
GIT_TAG=$(get_git_tag "$ROOT_DIR")
if [ -n "$GIT_TAG" ] && is_latest_release "$ROOT_DIR" "${GIT_TAG##*@}" "${GIT_TAG%@*}@"; then
    LATEST=true
fi

publish_images \
    "$ROOT_DIR" "$PACKAGE_PREFIX" "$KALISIO_DOCKERHUB_URL" "$DOCKER_NAMESPACE" \
    "$IMAGE_TAG" "$SHORT_TAG" \
    "$NODE_VER" "$DEBIAN_VER" "$DEFAULT_NODE_VER" "$DEFAULT_DEBIAN_VER" \
    "" "$LATEST"

docker logout "$KALISIO_DOCKERHUB_URL"
