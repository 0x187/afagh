// ═══ Gateway wage/commission split (PAY_WAGE_PERCENT) ═══
// Next only stored PAY_WAGE_PERCENT in the templates panel and never applied
// it. Consumer here: on a verified payment the split (percent, wage amount,
// net amount) is computed from settings and recorded in the PAYMENT_VERIFIED
// audit details. The student ledger is still credited the full amount —
// the wage is the gateway/operator commission share, not a student charge.
package payment

import (
	"context"
	"math"
)

// WageSplit is the commission split of one verified payment (rials).
type WageSplit struct {
	Percent float64
	Wage    int64
	Net     int64
}

// SplitWage computes wage = round(amount * percent/100), clamped to
// [0, amount]; percent outside [0,100] is clamped (invalid config = 0).
func SplitWage(amount int64, percent float64) WageSplit {
	if amount < 0 {
		amount = 0
	}
	if math.IsNaN(percent) || math.IsInf(percent, 0) || percent < 0 {
		percent = 0
	}
	if percent > 100 {
		percent = 100
	}
	wage := int64(math.Round(float64(amount) * percent / 100))
	if wage > amount {
		wage = amount
	}
	return WageSplit{Percent: percent, Wage: wage, Net: amount - wage}
}

// wageSplit reads PAY_WAGE_PERCENT from settings (default 0).
func (s *Service) wageSplit(ctx context.Context, amount int64) WageSplit {
	return SplitWage(amount, s.Settings.GetNumber(ctx, "PAY_WAGE_PERCENT", 0))
}
