package domain

import "testing"

func TestPageRequestNormalize(t *testing.T) {
	got := (PageRequest{Page: -1, PageSize: 0}).Normalize()
	if got.Page != DefaultPage || got.PageSize != DefaultPageSize {
		t.Fatalf("expected defaults (%d,%d), got (%d,%d)", DefaultPage, DefaultPageSize, got.Page, got.PageSize)
	}

	clamped := (PageRequest{Page: 3, PageSize: 999}).Normalize()
	if clamped.Page != 3 || clamped.PageSize != MaxPageSize {
		t.Fatalf("expected page=3, pageSize=%d, got (%d,%d)", MaxPageSize, clamped.Page, clamped.PageSize)
	}
	if clamped.Offset() != 200 {
		t.Fatalf("expected offset 200, got %d", clamped.Offset())
	}
}

func TestNewPageResult(t *testing.T) {
	res := NewPageResult([]string{"a", "b"}, PageRequest{Page: 1, PageSize: 2}, 5)
	if res.TotalPages != 3 || !res.HasNext || res.HasPrev {
		t.Fatalf("unexpected page result: %+v", res)
	}

	last := NewPageResult([]string{"e"}, PageRequest{Page: 3, PageSize: 2}, 5)
	if last.HasNext || !last.HasPrev {
		t.Fatalf("unexpected last page result: %+v", last)
	}

	empty := NewPageResult[string](nil, PageRequest{Page: 1, PageSize: 10}, 0)
	if empty.Items == nil || len(empty.Items) != 0 || empty.TotalPages != 0 || empty.HasNext || empty.HasPrev {
		t.Fatalf("unexpected empty page result: %+v", empty)
	}
}
