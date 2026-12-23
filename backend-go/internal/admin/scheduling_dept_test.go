package admin

import "testing"

func TestScopeDemandsToDepts(t *testing.T) {
	one, two := int64(1), int64(2)
	demands := []SchedDemand{
		{OfferingID: 10, CourseDeptID: &one},
		{OfferingID: 11, CourseDeptID: &two},
		{OfferingID: 12, CourseDeptID: nil},
	}
	got := ScopeDemandsToDepts(demands, []int64{1})
	if len(got) != 1 || got[0].OfferingID != 10 {
		t.Fatalf("got %+v", got)
	}
	if got := ScopeDemandsToDepts(demands, nil); len(got) != 0 {
		t.Fatalf("empty dept scope must fail closed, got %+v", got)
	}
}
