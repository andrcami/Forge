.PHONY: build deploy

build:
	go build -o bin/wc ./cmd/wc

deploy:
	scp bin/wc tools.example.com:/usr/local/bin/wc
