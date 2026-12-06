#!/usr/bin/env bash
#
# vercel-ignore-build.sh — Vercel's Ignored Build Step for every project that
# builds from this repo (vercel.json "ignoreCommand").
#
# Two Vercel projects build from the same repo and share vercel.json:
#   - the staging project deploys main to its Production target and serves PR
#     previews from its Preview target;
#   - the production project deploys only the release branch.
# vercel.json's ignoreCommand overrides each project's dashboard Ignored Build
# Step, so the only way to tell the two apart is a project env var. That is
# DEPLOY_ONLY_BRANCH below.
#
# EXIT CODES ARE VERCEL'S, NOT INTUITION'S (same as non-deploying-change.sh):
#   0     = SKIP the build (Vercel records it as a CANCELED deployment)
#   non-0 = BUILD
#
# ── DEPLOY_ONLY_BRANCH ─────────────────────────────────────────────────────
# Set ONLY on the production project, non-Sensitive, on all three targets
# (Production, Preview, Development), to the release branch name. It must
# NEVER be set on the staging project: there it would skip every main build
# and every PR preview.
#
# When it is set, this project builds only that branch on its Production
# target; every other ref, every Preview and an empty ref are skipped. A build
# that passes that check still goes through the docs-only rule below.
#
# UNPROVEN: that a project env var is visible to the Ignored Build Step at all.
# Vercel documents its system variables (VERCEL_ENV, VERCEL_GIT_*) there; a
# project variable is assumed, not shown. The live check P-9 settles it once
# the production project exists. If it is NOT visible, the production project
# falls through to the staging rules below - so it would also build every
# other branch push and PR preview that is not docs-only. That is the failure
# P-9 exists to catch.
#
# ── WITHOUT DEPLOY_ONLY_BRANCH (the staging project) ──────────────────────
# A Preview build of the release branch is skipped: the release branch is
# built only by the production project. Everything else is delegated to
# non-deploying-change.sh, the docs-only rule, with this script's arguments
# passed through unchanged (it reads its range from them, or from
# VERCEL_GIT_PREVIOUS_SHA).
#
# FAIL-OPEN: there is no other early exit. Anything unexpected falls through to
# the delegate, which itself fails open to BUILD.
#
# This file lives in .github/ and not in scripts/ on purpose: a change to it
# must never be skippable by the docs-only rule it delegates to.
#
# ── USAGE ─────────────────────────────────────────────────────────────────
#   bash .github/ci/vercel-ignore-build.sh [BASE] [HEAD]
# Run from the repo root (the delegate path is relative, as the ignoreCommand
# before this one already was). BASE and HEAD are passed straight to
# non-deploying-change.sh; see its header for the defaults.

set -uo pipefail

ONLY_BRANCH="${DEPLOY_ONLY_BRANCH:-}"
REF="${VERCEL_GIT_COMMIT_REF:-}"
ENV_NAME="${VERCEL_ENV:-}"

if [ -n "$ONLY_BRANCH" ]; then
  if [ "$REF" != "$ONLY_BRANCH" ] || [ "$ENV_NAME" != "production" ]; then
    echo "SKIP: this project deploys only $ONLY_BRANCH to production (ref '$REF', env '$ENV_NAME')"
    exit 0
  fi
elif [ "$ENV_NAME" = "preview" ] && [ "$REF" = "production" ]; then
  echo "SKIP: the release branch is built only by the production project"
  exit 0
fi

exec bash .github/ci/non-deploying-change.sh "$@"
