package docs

import _ "embed"

// OpenAPISpec holds the embedded OpenAPI 3.0 YAML specification.
//
//go:embed openapi.yaml
var OpenAPISpec []byte
