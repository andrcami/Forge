# wc

A word-count tool for the team's text files.

```
wc notes.txt            # lines and words
wc -top 5 notes.txt     # plus the five most frequent words
cat notes.txt | wc      # reads standard input when no file is given
```

Build it with `make build`.
