package payment

import "testing"

func TestSplitWage(t *testing.T) {
	cases := []struct {
		amount  int64
		percent float64
		wage    int64
		net     int64
	}{
		{1_000_000, 0, 0, 1_000_000},
		{1_000_000, 2.5, 25_000, 975_000},
		{999, 10, 100, 899},
		{1000, 150, 1000, 0},
		{1000, -5, 0, 1000},
		{0, 10, 0, 0},
	}
	for _, c := range cases {
		got := SplitWage(c.amount, c.percent)
		if got.Wage != c.wage || got.Net != c.net {
			t.Fatalf("SplitWage(%d,%v)=%+v want wage=%d net=%d", c.amount, c.percent, got, c.wage, c.net)
		}
	}
}

func TestParseGatewayConfigMerchantKey(t *testing.T) {
	cfg := parseGatewayConfig([]byte(`{"merchantId":"m1","merchantKey":"k1"}`))
	if cfg.MerchantID != "m1" || cfg.MerchantKey != "k1" {
		t.Fatalf("cfg=%+v", cfg)
	}
}
