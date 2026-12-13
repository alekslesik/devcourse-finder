package catalog

import (
	"net/url"
	"testing"
	"time"
)

func TestTopicCatalog(t *testing.T) {
	for _, tc := range []struct {
		title         string
		ai, vibe, ops bool
	}{
		{"Вайбкодинг с нуля", true, true, false},
		{"Вайб-кодинг в Cursor", true, true, false},
		{"Vibe coding", true, true, false},
		{"LLM и нейросети на Python", true, false, false},
		{"DevOps: Docker, Kubernetes", false, false, true},
		{"CI/CD для Go", false, false, true},
		{"MLOps: развёртывание LLM в Docker", true, false, true},
		{"MAIL, доклады, vibeworking", false, false, false},
	} {
		c := Course{Title: tc.title, Summary: "AI, вайбкодинг, Docker"}
		if matchesTrack(c, "ai") != tc.ai || matchesTrack(c, "vibe-coding") != tc.vibe || matchesTrack(c, "devops") != tc.ops {
			t.Error(tc.title)
		}
	}
	if !matchesTrack(Course{Topics: []string{"Terraform"}}, "devops") {
		t.Fatal("missing curriculum")
	}
}

func TestTrackOfferFilters(t *testing.T) {
	for _, query := range []string{"track=bogus", "max_months=0", "max_months=121"} {
		q, _ := url.ParseQuery(query)
		if _, err := Parse(q); err == nil {
			t.Error(query)
		}
	}
	now := time.Now()
	c := fixture(now)
	c.Title = "Kubernetes для Go"
	c.Offers[1].DurationMonths = ptr(3)
	other := fixture(now)
	other.ID = "other"
	courses := []Course{c, other}
	q, _ := url.ParseQuery("track=devops&language=go&max_months=3&experience=switch")
	f, err := Parse(q)
	if err != nil {
		t.Fatal(err)
	}
	if got := Search(courses, f, now); len(got) != 1 || got[0].Offer.ID != "review" {
		t.Fatal(got)
	}
	f.Max = ptr(int64(3000000))
	if len(Search(courses, f, now)) != 0 {
		t.Fatal("duration and budget must match same offer")
	}
	f.Max = nil
	f.MaxMonths = 0
	if ProfileFacets(courses, f, now)["goal"].Eligible != 1 {
		t.Fatal("lost track in facets")
	}
	f.Language = "java"
	if len(Search(courses, f, now)) != 0 {
		t.Fatal("lost language")
	}
}
