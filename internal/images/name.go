package images

import (
	"regexp"
	"strings"
)

var rawPattern = regexp.MustCompile("[^a-z0-9._-]")

func NormalizeName(raw string) string {
	raw = strings.ToLower(raw)
	raw = rawPattern.ReplaceAllString(raw, "-")

	var b strings.Builder
	prevDash := false
	for _, r := range raw {
		if r == '-' {
			if prevDash {
				continue
			}
			prevDash = true
		} else {
			prevDash = false
		}
		b.WriteRune(r)
	}
	raw = b.String()

	raw = strings.Trim(raw, "-._")
	if raw == "" {
		return "img"
	}

	if len(raw) > 60 {
		raw = raw[:60]
		raw = strings.Trim(raw, "-._")
		if raw == "" {
			return "img"
		}
	}

	return raw
}
