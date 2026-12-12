#!/bin/bash
set -e

# Generate markdown commands from Makefile
make help-md > /tmp/readme-cmds.md

# Update README.md - replace content between START and END markers
awk '
  /<!-- AUTO-GENERATED: START make help-md -->/ {
    print
    while ((getline line < "/tmp/readme-cmds.md") > 0) print line
    close("/tmp/readme-cmds.md")
    skip = 1
    next
  }
  /<!-- AUTO-GENERATED: END make help-md -->/ {
    print
    skip = 0
    next
  }
  !skip { print }
' README.md > README.md.tmp

mv README.md.tmp README.md
rm /tmp/readme-cmds.md
