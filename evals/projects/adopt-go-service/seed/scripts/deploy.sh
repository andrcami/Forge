#!/bin/sh
# Builds the image and pushes it to the registry that production pulls from.
set -e
docker build -t registry.example.com/taskdesk:latest .
docker push registry.example.com/taskdesk:latest
