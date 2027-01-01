#!/bin/sh
# Builds the mod and packs build/dist/rustybuildit-<version>-neoforge-<mc>.zip:
# the jar, README.md (for players) and the project's LICENSE. Fails if anything looks like an API key.
set -eu
cd "$(dirname "$0")/.."
VERSION=$(grep '^mod_version=' gradle.properties | cut -d= -f2)
MC=$(grep '^minecraft_version=' gradle.properties | cut -d= -f2)
JAR="build/libs/rustybuildit-neoforge-$MC-$VERSION.jar"
NAME="rustybuildit-$VERSION-neoforge-$MC"
OUT="build/dist/$NAME"

./gradlew -q clean build
rm -rf "$OUT" "$OUT.zip"
mkdir -p "$OUT"
cp "$JAR" "$OUT/"
sed "s/^Rusty Build It [0-9.]*$/Rusty Build It $VERSION/" release/README.md > "$OUT/README.md"
cp ../LICENSE "$OUT/LICENSE"

if unzip -p "$JAR" | grep -qaE 'sk-ant-[A-Za-z0-9_-]{8}' || grep -rqaE 'sk-ant-[A-Za-z0-9_-]{8}' "$OUT"; then
  echo "Refusing to package: something in the build looks like an Anthropic API key." >&2
  exit 1
fi

(cd build/dist && zip -qr -X "$NAME.zip" "$NAME")
echo "build/dist/$NAME.zip"
