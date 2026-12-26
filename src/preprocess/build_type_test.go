package preprocess

import "testing"

func TestDetectBuildType(t *testing.T) {
	const cef = "cef_158.0.7+g8900448+chromium-158.0.8127.108"

	tests := []struct {
		name   string
		binary string
		want   string
	}{
		{"next to CEF version", "\x00Release Build\x00" + cef + "\x00", "Release"},
		{"non-release next to CEF version", "\x00Master Build\x00" + cef + "\x00", "Master"},
		{"next to CEF version wins over standalone", "\x00Master Build " + cef + "\x00Release Build\x00", "Master"},
		{"standalone after CEF version", "PR BuildH9\n\x00" + cef + "\x00\n\x00Release Build\x00", "Release"},
		{"standalone non-release", "\x00" + cef + "\x00\n\x00Master Build\x00", "Master"},
		{"only inside machine code", "u\x03PR BuildH9\n\x00" + cef + "\x00", ""},
		{"ambiguous", "\x00Release Build\x00\n\x00PR Build\x00", ""},
		{"adjacent, release first", "\x00Release Build\x00Master Build\x00", ""},
		{"adjacent, release last", "\x00Master Build\x00Release Build\x00", ""},
		{"missing", "\x00" + cef + "\x00", ""},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := detectBuildType([]byte(tt.binary)); got != tt.want {
				t.Errorf("detectBuildType() = %q, want %q", got, tt.want)
			}
		})
	}
}
