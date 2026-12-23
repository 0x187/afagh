// ═══ Teaching time slots — port of lib/time-slots.ts + lib/schedule-config.ts ═══
//
// Single source for the schedule matrix: the SCHEDULE_* settings
// (SCHEDULE_DAY_START/END, SCHEDULE_SLOT_MINUTES, SCHEDULE_GAP_MINUTES,
// SCHEDULE_BREAK_START/END/LABEL) generate the slots every matrix shows
// (professor availability, admin/group-manager scheduling), instead of the
// hardcoded 08:00–19:30 six-slot grid.
package timeslots

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// Slot is one teaching slot (or the midday break row).
type Slot struct {
	ID        int    `json:"id"`
	Label     string `json:"label"`
	StartTime string `json:"startTime"`
	EndTime   string `json:"endTime"`
	IsBreak   bool   `json:"isBreak"`
}

// Config is the slot configuration (SlotConfig).
type Config struct {
	DayStart    string
	DayEnd      string
	SlotMinutes int
	GapMinutes  int
	BreakStart  string // "" = no break
	BreakEnd    string
	BreakLabel  string
}

// DefaultConfig is DEFAULT_SLOT_CONFIG (the historical 6×2h grid).
var DefaultConfig = Config{
	DayStart: "08:00", DayEnd: "19:30", SlotMinutes: 120, GapMinutes: 0,
	BreakStart: "12:00", BreakEnd: "13:30", BreakLabel: "نماز و ناهار",
}

// SettingKeys are SLOT_SETTING_KEYS.
var SettingKeys = []string{
	"SCHEDULE_DAY_START", "SCHEDULE_DAY_END", "SCHEDULE_SLOT_MINUTES",
	"SCHEDULE_GAP_MINUTES", "SCHEDULE_BREAK_START", "SCHEDULE_BREAK_END",
	"SCHEDULE_BREAK_LABEL",
}

// Getter reads one setting (settings.Store satisfies it).
type Getter interface {
	Get(ctx context.Context, key string) (string, error)
}

// FromSettings ports slotConfigFromSettings: blank/invalid → default,
// except break start/end where blank means "no break".
func FromSettings(s map[string]string) Config {
	pick := func(k, fallback string) string {
		if v := strings.TrimSpace(s[k]); v != "" {
			return v
		}
		return fallback
	}
	cfg := Config{
		DayStart:   pick("SCHEDULE_DAY_START", DefaultConfig.DayStart),
		DayEnd:     pick("SCHEDULE_DAY_END", DefaultConfig.DayEnd),
		BreakStart: strings.TrimSpace(s["SCHEDULE_BREAK_START"]),
		BreakEnd:   strings.TrimSpace(s["SCHEDULE_BREAK_END"]),
		BreakLabel: pick("SCHEDULE_BREAK_LABEL", DefaultConfig.BreakLabel),
	}
	cfg.SlotMinutes = DefaultConfig.SlotMinutes
	if n, err := strconv.ParseFloat(strings.TrimSpace(s["SCHEDULE_SLOT_MINUTES"]), 64); err == nil && n >= 30 && n <= 300 {
		cfg.SlotMinutes = int(n)
	}
	cfg.GapMinutes = DefaultConfig.GapMinutes
	if g, err := strconv.ParseFloat(strings.TrimSpace(s["SCHEDULE_GAP_MINUTES"]), 64); err == nil && g >= 0 && g <= 60 {
		cfg.GapMinutes = int(g)
	}
	return cfg
}

// LoadConfig ports getSlotConfig: read the SCHEDULE_* settings, with a safe
// default on any read failure.
func LoadConfig(ctx context.Context, g Getter) Config {
	if g == nil {
		return FromSettings(nil)
	}
	vals := map[string]string{}
	for _, k := range SettingKeys {
		if v, err := g.Get(ctx, k); err == nil {
			vals[k] = v
		}
	}
	return FromSettings(vals)
}

// Load ports getTimeSlots.
func Load(ctx context.Context, g Getter) []Slot {
	return Build(LoadConfig(ctx, g))
}

var timeRe = regexp.MustCompile(`^(\d{1,2}):(\d{2})$`)

// ParseTimeToMinutes ports parseTimeToMinutes ("08:30" → 510; invalid → -1).
func ParseTimeToMinutes(t string) int {
	m := timeRe.FindStringSubmatch(strings.TrimSpace(t))
	if m == nil {
		return -1
	}
	h, _ := strconv.Atoi(m[1])
	mi, _ := strconv.Atoi(m[2])
	if h > 23 || mi > 59 {
		return -1
	}
	return h*60 + mi
}

// MinutesToTime ports minutesToTime (510 → "08:30").
func MinutesToTime(mins int) string {
	return fmt.Sprintf("%02d:%02d", mins/60, mins%60)
}

var faDigits = []rune("۰۱۲۳۴۵۶۷۸۹")

func fa(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return faDigits[r-'0']
		}
		return r
	}, s)
}

// Label ports slotLabel ("۰۸:۰۰ الی ۱۰:۰۰").
func Label(startTime, endTime string) string {
	return fa(startTime) + " الی " + fa(endTime)
}

// Build ports buildTimeSlots. Rules: slots run back-to-back from dayStart
// to dayEnd; gapMinutes of rest between consecutive slots (not after the
// midday break); a break inside the day emits an isBreak row and slots
// resume after it; a slot hitting the break is truncated at break start;
// a tail under 30 minutes is ignored; invalid config → default grid.
func Build(cfg Config) []Slot {
	c := cfg
	if c.DayStart == "" {
		c.DayStart = DefaultConfig.DayStart
	}
	if c.DayEnd == "" {
		c.DayEnd = DefaultConfig.DayEnd
	}
	if c.BreakLabel == "" {
		c.BreakLabel = DefaultConfig.BreakLabel
	}
	start := ParseTimeToMinutes(c.DayStart)
	end := ParseTimeToMinutes(c.DayEnd)
	dur := c.SlotMinutes
	if dur < 30 || dur > 300 {
		dur = DefaultConfig.SlotMinutes
	}
	gap := c.GapMinutes
	if gap < 0 {
		gap = 0
	}
	if start < 0 || end < 0 || end-start < 30 {
		if cfg == DefaultConfig {
			return []Slot{}
		}
		return Build(DefaultConfig)
	}

	bStart := ParseTimeToMinutes(c.BreakStart)
	bEnd := ParseTimeToMinutes(c.BreakEnd)
	if bStart < 0 || bEnd < 0 || bEnd <= bStart || bStart < start || bEnd > end {
		bStart, bEnd = -1, -1
	}

	slots := []Slot{}
	cursor := start
	breakEmitted := false
	emitBreak := func() {
		label := c.BreakLabel
		if label == "" {
			label = "نماز و ناهار"
		}
		slots = append(slots, Slot{
			ID:        len(slots) + 1,
			Label:     Label(MinutesToTime(bStart), MinutesToTime(bEnd)) + " (" + label + ")",
			StartTime: MinutesToTime(bStart),
			EndTime:   MinutesToTime(bEnd),
			IsBreak:   true,
		})
		breakEmitted = true
	}
	for guard := 0; cursor+30 <= end && guard < 40; guard++ {
		if bStart >= 0 && cursor >= bStart && cursor < bEnd {
			if !breakEmitted {
				emitBreak()
			}
			cursor = bEnd
			continue
		}
		slotEnd := cursor + dur
		if slotEnd > end {
			slotEnd = end
		}
		if bStart >= 0 && cursor < bStart && slotEnd > bStart {
			slotEnd = bStart
		}
		if slotEnd-cursor < 30 {
			break
		}
		slots = append(slots, Slot{
			ID:        len(slots) + 1,
			Label:     Label(MinutesToTime(cursor), MinutesToTime(slotEnd)),
			StartTime: MinutesToTime(cursor),
			EndTime:   MinutesToTime(slotEnd),
		})
		if slotEnd+gap < end {
			cursor = slotEnd + gap
		} else {
			cursor = slotEnd
		}
		if bStart >= 0 && !breakEmitted && cursor >= bStart {
			emitBreak()
			cursor = bEnd
		}
	}
	if len(slots) == 0 {
		if cfg == DefaultConfig {
			return slots
		}
		return Build(DefaultConfig)
	}
	return slots
}

// Teaching ports teachingSlotsOf (slots without the break row).
func Teaching(slots []Slot) []Slot {
	out := []Slot{}
	for _, s := range slots {
		if !s.IsBreak {
			out = append(out, s)
		}
	}
	return out
}

// Validate ports validateSlotConfig (Persian errors; empty = valid).
func Validate(cfg Config) []string {
	c := cfg
	if c.DayStart == "" {
		c.DayStart = DefaultConfig.DayStart
	}
	if c.DayEnd == "" {
		c.DayEnd = DefaultConfig.DayEnd
	}
	errors := []string{}
	start := ParseTimeToMinutes(c.DayStart)
	end := ParseTimeToMinutes(c.DayEnd)
	if start < 0 {
		errors = append(errors, "ساعت شروع روز آموزشی نامعتبر است (قالب درست: 08:00).")
	}
	if end < 0 {
		errors = append(errors, "ساعت پایان روز آموزشی نامعتبر است (قالب درست: 19:30).")
	}
	if start >= 0 && end >= 0 && end-start < 30 {
		errors = append(errors, "پایان روز آموزشی باید دست‌کم ۳۰ دقیقه بعد از شروع آن باشد.")
	}
	if c.SlotMinutes < 30 || c.SlotMinutes > 300 {
		errors = append(errors, "طول هر زنگ باید بین ۳۰ تا ۳۰۰ دقیقه باشد.")
	}
	if c.GapMinutes < 0 || c.GapMinutes > 60 {
		errors = append(errors, "استراحت بین دو زنگ باید بین ۰ تا ۶۰ دقیقه باشد.")
	}
	if strings.TrimSpace(c.BreakStart) != "" || strings.TrimSpace(c.BreakEnd) != "" {
		bs := ParseTimeToMinutes(c.BreakStart)
		be := ParseTimeToMinutes(c.BreakEnd)
		if bs < 0 {
			errors = append(errors, "ساعت شروع استراحت نامعتبر است.")
		}
		if be < 0 {
			errors = append(errors, "ساعت پایان استراحت نامعتبر است.")
		}
		if bs >= 0 && be >= 0 {
			if be <= bs {
				errors = append(errors, "پایان استراحت باید بعد از شروع آن باشد.")
			}
			if start >= 0 && end >= 0 && (bs < start || be > end) {
				errors = append(errors, "بازهٔ استراحت باید داخل روز آموزشی باشد.")
			}
		}
	}
	return errors
}
