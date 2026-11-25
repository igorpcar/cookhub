package youtube

import "testing"

func TestExtractPlaylistID(t *testing.T) {
	tests := []struct {
		name      string
		input     string
		wantID    string
		wantErr   bool
	}{
		{
			name:   "standard playlist url",
			input:  "https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf",
			wantID: "PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf",
		},
		{
			name:   "watch url with list parameter",
			input:  "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLcooktubedemo01&index=2",
			wantID: "PLcooktubedemo01",
		},
		{
			name:   "mobile youtube url without scheme",
			input:  "m.youtube.com/playlist?list=PLcooktubedemo01",
			wantID: "PLcooktubedemo01",
		},
		{
			name:   "youtu.be url with list parameter",
			input:  "https://youtu.be/dQw4w9WgXcQ?list=PLcooktubedemo01",
			wantID: "PLcooktubedemo01",
		},
		{
			name:   "raw playlist id",
			input:  "PLcooktubedemo01",
			wantID: "PLcooktubedemo01",
		},
		{
			name:    "empty string",
			input:   "   ",
			wantErr: true,
		},
		{
			name:    "non-youtube host",
			input:   "https://vimeo.com/playlist?list=PLcooktubedemo01",
			wantErr: true,
		},
		{
			name:    "youtube url without list parameter",
			input:   "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
			wantErr: true,
		},
		{
			name:    "invalid raw id too short",
			input:   "abc",
			wantErr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			id, canonical, err := ExtractPlaylistID(tc.input)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error for input %q, got id=%q", tc.input, id)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if id != tc.wantID {
				t.Errorf("got id %q, want %q", id, tc.wantID)
			}
			wantURL := CanonicalPlaylistURL(tc.wantID)
			if canonical != wantURL {
				t.Errorf("got canonical URL %q, want %q", canonical, wantURL)
			}
		})
	}
}
