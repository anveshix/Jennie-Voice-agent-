#!/bin/sh
# Plain-Java safety tests for phone control (no Android SDK needed).
set -e
here=$(cd "$(dirname "$0")" && pwd)
src="$here/../java/in/jenni/agent"
out=$(mktemp -d)
javac -encoding UTF-8 -d "$out" \
  "$src/PhonePolicy.java" "$src/PhoneCommand.java" "$src/PhoneGrammar.java" "$src/PhoneGate.java" "$src/VoicePrint.java" \
  "$here/in/jenni/agent/PhoneTests.java"
java -cp "$out" in.jenni.agent.PhoneTests
rm -rf "$out"
