// Command wc prints line and word counts for a file, or for standard input.
package main

import (
	"flag"
	"fmt"
	"io"
	"os"

	"example.com/wc/internal/count"
)

func main() {
	top := flag.Int("top", 0, "also print the N most frequent words")
	flag.Parse()

	var in io.Reader = os.Stdin
	if flag.NArg() > 0 {
		f, err := os.Open(flag.Arg(0))
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		defer f.Close()
		in = f
	}

	totals, err := count.Read(in)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Printf("%d lines, %d words\n", totals.Lines, totals.Words)
	for _, w := range totals.Top(*top) {
		fmt.Printf("%6d  %s\n", totals.Freq[w], w)
	}
}
