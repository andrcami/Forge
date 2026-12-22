// Package count tallies lines, words, and the most frequent words in text.
package count

import (
	"bufio"
	"io"
	"sort"
	"strings"
)

// Totals is what a pass over some text found.
type Totals struct {
	Lines int
	Words int
	Freq  map[string]int
}

// Read counts every line and word from r. Words are lower-cased.
func Read(r io.Reader) (Totals, error) {
	t := Totals{Freq: map[string]int{}}
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		t.Lines++
		for _, w := range strings.Fields(sc.Text()) {
			t.Words++
			t.Freq[strings.ToLower(strings.Trim(w, ".,;:!?\"'()"))]++
		}
	}
	return t, sc.Err()
}

// Top returns the n most frequent words, most frequent first, ties broken alphabetically.
func (t Totals) Top(n int) []string {
	words := make([]string, 0, len(t.Freq))
	for w := range t.Freq {
		if w != "" {
			words = append(words, w)
		}
	}
	sort.Slice(words, func(i, j int) bool {
		if t.Freq[words[i]] != t.Freq[words[j]] {
			return t.Freq[words[i]] > t.Freq[words[j]]
		}
		return words[i] < words[j]
	})
	if n < len(words) {
		words = words[:n]
	}
	return words
}
