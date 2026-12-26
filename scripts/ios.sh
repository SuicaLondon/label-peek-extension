#!/bin/bash
set -euo pipefail

# Only generate inside the ignored build directory. Never overwrite a signed project.
output="$(mktemp -d "$PWD/dist/ios.XXXXXX")"
bundle="${BUNDLE_ID:-com.suicalondon.labelpeek}"
# Xcode 16 ships the same tool under its original name.
tool=safari-web-extension-packager
if ! xcrun --find "$tool" >/dev/null 2>&1; then
  tool=safari-web-extension-converter
fi
xcrun "$tool" "$PWD/dist/safari" \
  --ios-only --project-location "$output" --app-name "Label Peek" \
  --bundle-identifier "$bundle" \
  --swift --copy-resources --no-prompt --no-open

project="$(find "$output" -name '*.xcodeproj' -print -quit)"
test -n "$project"
# Packagers can name the app after its title. Older ones do the same to the
# extension, newer ones use the identifier there. Xcode rejects an extension whose
# identifier does not extend the app's, so use the identifier for both.
find "$project" -maxdepth 1 -name 'project.*' -type f \
  -exec sed -E -i '' "s/\"${bundle%.*}\.Label-Peek(\.Extension)?\"/\"$bundle\1\"/g" {} +
xcodebuild -project "$project" -alltargets -configuration Debug -sdk iphonesimulator \
  ONLY_ACTIVE_ARCH=NO CODE_SIGNING_ALLOWED=NO SYMROOT="$output/build" -quiet build
app="$(find "$output/build" -name '*.app' -type d -print -quit)"
test -n "$app"
test -n "$(find "$app/PlugIns" -path '*.appex/manifest.json' -print -quit)"
printf 'Simulator app: %s\nXcode project: %s\n' "$app" "$project"
