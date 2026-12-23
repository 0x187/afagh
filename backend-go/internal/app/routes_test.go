package app

import (
	"testing"

	"github.com/gin-gonic/gin"

	"backend-go/internal/config"
	"backend-go/internal/db"
	"backend-go/internal/httpapi"
)

// TestBuildHTTPRegistersAllRoutes guards against duplicate/conflicting gin
// route registrations when independently developed modules are merged
// (gin panics on duplicates at startup, which unit tests otherwise miss).
func TestBuildHTTPRegistersAllRoutes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	a := &App{
		Cfg:      &config.Config{},
		DB:       &db.DB{},
		gin:      gin.New(),
		adminAPI: &httpapi.AdminAPI{},
	}
	a.buildHTTP()
	routes := a.gin.Routes()
	if len(routes) < 500 {
		t.Fatalf("expected 500+ registered routes, got %d", len(routes))
	}
	seen := map[string]bool{}
	for _, r := range routes {
		key := r.Method + " " + r.Path
		if seen[key] {
			t.Fatalf("duplicate route registered: %s", key)
		}
		seen[key] = true
	}
	t.Logf("registered %d routes", len(routes))
}
