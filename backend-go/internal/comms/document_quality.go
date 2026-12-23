package comms

// Document quality gate (0167) — port of document-quality.ts.

import (
	"encoding/binary"
	"fmt"
	"math"
	"strings"
)

type ClientQuality struct {
	Width      *float64 `json:"width"`
	Height     *float64 `json:"height"`
	Sharpness  *float64 `json:"sharpness"`
	Brightness *float64 `json:"brightness"`
	Contrast   *float64 `json:"contrast"`
}

type QualityResult struct {
	Status  string   `json:"status"` // PASS | WARN | FAIL
	Score   int      `json:"score"`
	Issues  []string `json:"issues"`
	Metrics struct {
		SizeKB     int      `json:"sizeKB"`
		Mime       string   `json:"mime"`
		Width      *int     `json:"width"`
		Height     *int     `json:"height"`
		Sharpness  *float64 `json:"sharpness"`
		Brightness *float64 `json:"brightness"`
	} `json:"metrics"`
}

// ReadImageDimensions parses PNG/JPEG/WebP headers (no external libs).
func ReadImageDimensions(buf []byte, mime string) (int, int, bool) {
	switch {
	case mime == "image/png" && len(buf) >= 24 && string(buf[1:4]) == "PNG":
		w := int(binary.BigEndian.Uint32(buf[16:20]))
		h := int(binary.BigEndian.Uint32(buf[20:24]))
		return w, h, w > 0 && h > 0
	case mime == "image/jpeg":
		i := 2
		for i+9 < len(buf) {
			if buf[i] != 0xff {
				i++
				continue
			}
			marker := buf[i+1]
			if marker == 0xd8 || marker == 0xd9 || (marker >= 0xd0 && marker <= 0xd7) {
				i += 2
				continue
			}
			length := int(binary.BigEndian.Uint16(buf[i+2 : i+4]))
			if marker >= 0xc0 && marker <= 0xcf && marker != 0xc4 && marker != 0xc8 && marker != 0xcc {
				h := int(binary.BigEndian.Uint16(buf[i+5 : i+7]))
				w := int(binary.BigEndian.Uint16(buf[i+7 : i+9]))
				return w, h, w > 0 && h > 0
			}
			if length < 2 {
				return 0, 0, false
			}
			i += 2 + length
		}
	case mime == "image/webp" && len(buf) >= 30 && string(buf[0:4]) == "RIFF":
		switch string(buf[12:16]) {
		case "VP8X":
			w := 1 + (int(buf[24]) | int(buf[25])<<8 | int(buf[26])<<16)
			h := 1 + (int(buf[27]) | int(buf[28])<<8 | int(buf[29])<<16)
			return w, h, true
		case "VP8 ":
			w := int(binary.LittleEndian.Uint16(buf[26:28]) & 0x3fff)
			h := int(binary.LittleEndian.Uint16(buf[28:30]) & 0x3fff)
			return w, h, w > 0 && h > 0
		case "VP8L":
			b0, b1, b2, b3 := buf[21], buf[22], buf[23], buf[24]
			w := 1 + ((int(b1&0x3f) << 8) | int(b0))
			h := 1 + ((int(b3&0x0f) << 10) | (int(b2) << 2) | (int(b1&0xc0) >> 6))
			return w, h, true
		}
	}
	return 0, 0, false
}

// AnalyzeDocumentQuality mirrors analyzeDocumentQuality.
func AnalyzeDocumentQuality(buf []byte, mime string, client *ClientQuality) QualityResult {
	var res QualityResult
	res.Issues = []string{}
	res.Metrics.SizeKB = int(math.Round(float64(len(buf)) / 1024))
	res.Metrics.Mime = mime
	score := 100
	fail := false
	warn := func(msg string, penalty int) { res.Issues = append(res.Issues, msg); score -= penalty }
	bad := func(msg string, penalty int) { res.Issues = append(res.Issues, msg); score -= penalty; fail = true }

	isImage := strings.HasPrefix(mime, "image/")
	var width, height *int
	if isImage {
		if w, h, ok := ReadImageDimensions(buf, mime); ok {
			width, height = &w, &h
		}
	}
	if width == nil && client != nil && client.Width != nil && *client.Width > 0 {
		w := int(math.Round(*client.Width))
		width = &w
	}
	if height == nil && client != nil && client.Height != nil && *client.Height > 0 {
		h := int(math.Round(*client.Height))
		height = &h
	}
	var sharpness, brightness *float64
	if client != nil {
		sharpness, brightness = client.Sharpness, client.Brightness
	}
	res.Metrics.Width, res.Metrics.Height = width, height
	res.Metrics.Sharpness, res.Metrics.Brightness = sharpness, brightness

	if len(buf) < 12*1024 {
		bad("حجم فایل بسیار کم است؛ احتمالاً تصویر/سند ریز یا ناخواناست.", 40)
	} else if len(buf) < 60*1024 {
		warn("حجم فایل کم است؛ ممکن است جزئیات سند واضح نباشد.", 15)
	}

	if isImage {
		if width != nil && height != nil {
			minSide := *width
			if *height < minSide {
				minSide = *height
			}
			maxSide := *width
			if *height > maxSide {
				maxSide = *height
			}
			if minSide < 400 {
				bad(fmt.Sprintf("ابعاد تصویر خیلی کوچک است (%d×%d)؛ حداقل بعد باید ۴۰۰ پیکسل باشد.", *width, *height), 35)
			} else if minSide < 800 {
				warn(fmt.Sprintf("ابعاد تصویر کوچک است (%d×%d)؛ برای خوانایی بهتر حداقل ۸۰۰ پیکسل توصیه می‌شود.", *width, *height), 12)
			}
			if float64(maxSide)/float64(maxInt(minSide, 1)) > 6 {
				warn("نسبت ابعاد تصویر نامتعارف است (بسیار کشیده/باریک).", 8)
			}
		} else {
			warn("ابعاد تصویر قابل تشخیص نبود؛ از مرورگر مدرن و فایل JPG/PNG استفاده کنید.", 10)
		}
		if sharpness != nil {
			if *sharpness < 40 {
				bad("تصویر تار به نظر می‌رسد؛ لطفاً با نور کافی و فوکوس دقیق دوباره عکس بگیرید.", 35)
			} else if *sharpness < 120 {
				warn("وضوح تصویر متوسط است؛ ممکن است متن‌ها در چاپ/بازبینی خوانا نباشد.", 12)
			}
		}
		if brightness != nil {
			switch {
			case *brightness < 35:
				bad("تصویر بسیار تاریک است؛ لطفاً در نور مناسب دوباره بارگذاری کنید.", 25)
			case *brightness > 240:
				bad("تصویر بیش از حد روشن/سوخته است؛ جزئیات قابل تشخیص نیست.", 25)
			case *brightness < 60:
				warn("تصویر کمی تاریک است.", 8)
			case *brightness > 225:
				warn("تصویر کمی پرنور است.", 8)
			}
		}
	} else if mime == "application/pdf" {
		if len(buf) < 25*1024 {
			warn("حجم PDF کم است؛ مطمئن شوید همهٔ صفحات اسکن شده‌اند.", 10)
		}
		head := buf
		if len(head) > 5 {
			head = head[:5]
		}
		if !strings.Contains(string(head), "%PDF-") {
			bad("فایل PDF معتبر نیست.", 40)
		}
	} else {
		bad("نوع فایل پشتیبانی‌نشده است.", 40)
	}

	if score < 0 {
		score = 0
	}
	if score > 100 {
		score = 100
	}
	res.Score = score
	switch {
	case fail:
		res.Status = "FAIL"
	case len(res.Issues) > 0:
		res.Status = "WARN"
	default:
		res.Status = "PASS"
	}
	return res
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
