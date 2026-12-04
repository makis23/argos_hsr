#!/bin/bash
# scripts/deploy-cloud-run-job.sh
#
# Deploys the test-alert Cloud Run Job.
# Run from the REPO ROOT.
#
# Usage:
#   First time (creates everything):  ./scripts/deploy-cloud-run-job.sh --setup
#   Subsequent deploys:               ./scripts/deploy-cloud-run-job.sh
#   Manual test run:                  ./scripts/deploy-cloud-run-job.sh --run

set -euo pipefail

PROJECT_ID="argos-31415"
REGION="us-west1"
REPO_NAME="argos-jobs"
IMAGE_NAME="test-alert"
JOB_NAME="test-alert-job"
CLOUD_SQL_INSTANCE="argos-31415:us-west2:argos-db"
IMAGE_URI="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO_NAME}/${IMAGE_NAME}:latest"

# ── Helpers ──────────────────────────────────────────────────────────────────

info()  { echo ""; echo "🔹 $1"; }
ok()    { echo "✅ $1"; }
fail()  { echo "❌ $1"; exit 1; }

# ── Detect service account ──────────────────────────────────────────────────

get_service_account() {
  # Use the default App Engine service account (same permissions as your current app)
  echo "${PROJECT_ID}@appspot.gserviceaccount.com"
}

# ── Setup (first time only) ─────────────────────────────────────────────────

setup() {
  info "Enabling required GCP APIs..."
  gcloud services enable \
    run.googleapis.com \
    cloudbuild.googleapis.com \
    artifactregistry.googleapis.com \
    cloudscheduler.googleapis.com \
    --project="${PROJECT_ID}"
  ok "APIs enabled"

  info "Creating Artifact Registry repository: ${REPO_NAME}..."
  gcloud artifacts repositories create "${REPO_NAME}" \
    --repository-format=docker \
    --location="${REGION}" \
    --project="${PROJECT_ID}" \
    2>/dev/null || echo "   (repository already exists, skipping)"
  ok "Artifact Registry ready"

  # Build + push first
  build_and_push

  local SA
  SA=$(get_service_account)
  info "Using service account: ${SA}"

  info "Creating Cloud Run Job: ${JOB_NAME}..."
  gcloud run jobs create "${JOB_NAME}" \
    --image="${IMAGE_URI}" \
    --region="${REGION}" \
    --project="${PROJECT_ID}" \
    --set-env-vars="NODE_ENV=production" \
    --add-cloudsql-instances="${CLOUD_SQL_INSTANCE}" \
    --memory=512Mi \
    --cpu=1 \
    --max-retries=1 \
    --task-timeout=120s \
    --service-account="${SA}"
  ok "Cloud Run Job created"

  info "Creating Cloud Scheduler trigger (daily 19:45 UTC)..."
  gcloud scheduler jobs create http "${JOB_NAME}-schedule" \
    --location="${REGION}" \
    --schedule="45 19 * * *" \
    --time-zone="UTC" \
    --uri="https://${REGION}-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/${PROJECT_ID}/jobs/${JOB_NAME}:run" \
    --http-method=POST \
    --oauth-service-account-email="${SA}" \
    --project="${PROJECT_ID}"
  ok "Cloud Scheduler trigger created"

  echo ""
  echo "============================================"
  echo "  Setup complete!"
  echo "  Test it:  ./scripts/deploy-cloud-run-job.sh --run"
  echo "============================================"
}

# ── Build & Push ─────────────────────────────────────────────────────────────

build_and_push() {
  info "Building and pushing image via Cloud Build..."
  info "Image: ${IMAGE_URI}"
  gcloud builds submit \
    --tag="${IMAGE_URI}" \
    --project="${PROJECT_ID}" \
    --dockerfile=Dockerfile.cloud-run-job
  ok "Image built and pushed"
}

# ── Deploy (update existing job with new image) ─────────────────────────────

deploy() {
  build_and_push

  info "Updating Cloud Run Job: ${JOB_NAME}..."
  gcloud run jobs update "${JOB_NAME}" \
    --image="${IMAGE_URI}" \
    --region="${REGION}" \
    --project="${PROJECT_ID}"
  ok "Job updated"
}

# ── Manual Run ───────────────────────────────────────────────────────────────

run_job() {
  info "Executing ${JOB_NAME}..."
  gcloud run jobs execute "${JOB_NAME}" \
    --region="${REGION}" \
    --project="${PROJECT_ID}" \
    --wait
  ok "Execution finished — check logs below"

  echo ""
  info "Recent logs:"
  gcloud logging read \
    "resource.type=cloud_run_job AND resource.labels.job_name=${JOB_NAME}" \
    --project="${PROJECT_ID}" \
    --limit=30 \
    --format="table(timestamp, textPayload)" \
    --freshness=5m
}

# ── Main ─────────────────────────────────────────────────────────────────────

case "${1:-}" in
  --setup)  setup ;;
  --run)    run_job ;;
  --build)  build_and_push ;;
  *)        deploy ;;
esac