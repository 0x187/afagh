// ═══ Client telemetry endpoints — ports of app/api/client-error + app/api/perf ═══
//
// Both are unauthenticated by design (a client error / field metric can fire
// before login), accept no personal data, write nothing to the database, clip
// field lengths so the log cannot be spammed, and answer 204 to every body —
// valid or not — so the client's reporting loop never breaks.
package httpapi

import (
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"backend-go/internal/logger"
)

var (
	clientErrorLog = logger.For("client-error")
	perfLog        = logger.For("perf")
)

// TelemetryAPI serves POST /client-error and POST /perf (GET /perf → 405).
type TelemetryAPI struct{}

// Register route registration.
func (a *TelemetryAPI) Register(r gin.IRouter) {
	r.POST("/client-error", a.clientError)
	r.POST("/perf", a.perf)
	r.GET("/perf", func(c *gin.Context) { c.Status(http.StatusMethodNotAllowed) })
}

// readJSONObject reads a plain JSON object body with the shared 1 MiB cap
// (parseJsonBody + jsonObjectSchema upstream). ok=false on any invalid body.
func readJSONObject(c *gin.Context) (map[string]any, bool) {
	raw, err := io.ReadAll(io.LimitReader(c.Request.Body, (1<<20)+1))
	if err != nil || len(raw) > 1<<20 {
		return nil, false
	}
	var body map[string]any
	if err := json.Unmarshal(raw, &body); err != nil || body == nil {
		return nil, false
	}
	return body, true
}

// clipField mirrors clip() upstream: String(v) truncated to max chars + "…".
func clipField(v any, max int) string {
	var s string
	switch t := v.(type) {
	case nil:
		s = ""
	case string:
		s = t
	case float64:
		s = strconv.FormatFloat(t, 'g', -1, 64)
	case bool:
		s = strconv.FormatBool(t)
	default:
		s = fmt.Sprint(t)
	}
	r := []rune(s)
	if len(r) > max {
		return string(r[:max]) + "…"
	}
	return s
}

// clientError logs the client render error (message + stack) — nothing else.
func (a *TelemetryAPI) clientError(c *gin.Context) {
	if body, ok := readJSONObject(c); ok {
		clientErrorLog.Error("client_error", logger.Fields{
			"where":   clipField(body["where"], 4000),
			"url":     clipField(body["url"], 4000),
			"message": clipField(body["message"], 4000),
			"stack":   clipField(body["stack"], 4000),
		})
	}
	c.Status(http.StatusNoContent)
}

// rumSample is the validated perf body — only these keys, exactly like the
// strict zod schema upstream: an extra key, a wrong type, or a negative
// number invalidates the whole sample (silently dropped with 204).
type rumSample struct {
	Route  string
	LCP    *float64
	CLS    *float64
	INP    *float64
	Mobile bool
}

func parseRumSample(body map[string]any) (rumSample, bool) {
	var out rumSample
	for k := range body {
		switch k {
		case "route", "lcp", "cls", "inp", "mobile", "ts":
		default:
			return out, false
		}
	}
	route, ok := body["route"].(string)
	if !ok || len([]rune(route)) < 1 || len([]rune(route)) > 200 {
		return out, false
	}
	out.Route = route
	mobile, ok := body["mobile"].(bool)
	if !ok {
		return out, false
	}
	out.Mobile = mobile
	ts, ok := body["ts"].(float64)
	if !ok || ts < 0 || math.IsNaN(ts) || math.IsInf(ts, 0) {
		return out, false
	}
	for key, dst := range map[string]**float64{"lcp": &out.LCP, "cls": &out.CLS, "inp": &out.INP} {
		v, present := body[key]
		if !present {
			continue
		}
		n, ok := v.(float64)
		if !ok || n < 0 || math.IsNaN(n) || math.IsInf(n, 0) {
			return out, false
		}
		*dst = &n
	}
	return out, true
}

// perf logs one field RUM sample (LCP / INP / CLS) as a JSON log line.
func (a *TelemetryAPI) perf(c *gin.Context) {
	if body, ok := readJSONObject(c); ok {
		if sample, valid := parseRumSample(body); valid {
			perfLog.Info("rum", logger.Fields{
				"route":  clipField(sample.Route, 200),
				"lcp":    sample.LCP,
				"cls":    sample.CLS,
				"inp":    sample.INP,
				"mobile": sample.Mobile,
			})
		}
	}
	c.Status(http.StatusNoContent)
}
