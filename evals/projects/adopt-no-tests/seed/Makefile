.PHONY: build deploy

build:
	go build ./...

deploy:
	scp bin/wc tools.example.com:/usr/local/bin/wc
