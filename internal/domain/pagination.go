package domain

const (
	DefaultPage     = 1
	DefaultPageSize = 20
	MaxPageSize     = 100
)

// PageRequest holds normalized pagination parameters.
type PageRequest struct {
	Page     int
	PageSize int
}

// Normalize clamps Page and PageSize to safe defaults and bounds.
func (p PageRequest) Normalize() PageRequest {
	if p.Page < 1 {
		p.Page = DefaultPage
	}
	if p.PageSize < 1 {
		p.PageSize = DefaultPageSize
	}
	if p.PageSize > MaxPageSize {
		p.PageSize = MaxPageSize
	}
	return p
}

// Offset returns the SQL OFFSET for the normalized page request.
func (p PageRequest) Offset() int {
	n := p.Normalize()
	return (n.Page - 1) * n.PageSize
}

// PageResult is a generic paginated collection returned by queries and endpoints.
type PageResult[T any] struct {
	Items      []T   `json:"items"`
	Page       int   `json:"page"`
	PageSize   int   `json:"page_size"`
	TotalItems int64 `json:"total_items"`
	TotalPages int   `json:"total_pages"`
	HasNext    bool  `json:"has_next"`
	HasPrev    bool  `json:"has_prev"`
}

// NewPageResult constructs a PageResult with computed total pages and navigation flags.
func NewPageResult[T any](items []T, req PageRequest, total int64) PageResult[T] {
	n := req.Normalize()
	if items == nil {
		items = make([]T, 0)
	}
	totalPages := 0
	if total > 0 {
		totalPages = int((total + int64(n.PageSize) - 1) / int64(n.PageSize))
	}
	return PageResult[T]{
		Items:      items,
		Page:       n.Page,
		PageSize:   n.PageSize,
		TotalItems: total,
		TotalPages: totalPages,
		HasNext:    n.Page < totalPages,
		HasPrev:    n.Page > 1 && totalPages > 0,
	}
}
