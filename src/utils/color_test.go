package utils

import "testing"

func TestParseColorRGBWithSpaces(t *testing.T) {
	cases := map[string]string{
		"30,215,96":    "1ed760",
		"30, 215, 96":  "1ed760",
		" 30 , 215,96": "1ed760",
	}
	for raw, want := range cases {
		if got := ParseColor(raw).Hex(); got != want {
			t.Errorf("ParseColor(%q).Hex() = %q, want %q", raw, got, want)
		}
	}
}
