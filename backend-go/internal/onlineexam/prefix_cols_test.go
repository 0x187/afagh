package onlineexam

import (
	"strings"
	"testing"
)

func TestPrefixColsCoalesce(t *testing.T) {
	got := prefixCols("e")
	if !strings.Contains(got, `coalesce(e."webcamIntervalSeconds",90)`) {
		t.Fatalf("coalesce not preserved: %s", got)
	}
	if strings.Contains(got, "e.90") {
		t.Fatalf("default fragment prefixed: %s", got)
	}
}
