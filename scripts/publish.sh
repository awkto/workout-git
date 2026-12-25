#!/bin/sh
# Publishes docs/ through the gh-pages branch, for copies where the Actions workflow can't run
# (Settings -> Pages -> Deploy from a branch: gh-pages, folder /). Only docs/ goes there, never data/.
set -e
cd "$(dirname "$0")/.."
npm test
git push -f origin "$(git subtree split -q --prefix docs):refs/heads/gh-pages"
