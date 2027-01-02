package updater

import (
	"devcourse-finder/catalog"
	"testing"
	"time"
)

func TestMiddleJavaCatalog(t *testing.T) {
	c, _ := verifiedGroup(t, "java", "middle-java")
	if practicumChildTier("middle-java", "middle-java-plus") != "" || practicumChildTier("other", "middle-java-max") != "" {
		t.Fatal("unexpected child")
	}
	for i, name := range []string{"Мидл Java-разработчик", "Мидл Java-разработчик: расширенная версия", "Мидл Java-разработчик: максимальная версия"} {
		o := c.Offers[i]
		price := []int64{16050000, 18450000, 21050000}[i]
		if o.ID != c.ID+"-"+[]string{"course", "middle-java-pro", "middle-java-max"}[i] || o.Name != name || o.DurationMonths == nil || *o.DurationMonths != 5+i {
			t.Errorf("%+v", o)
		}
		f := catalog.Filter{Language: "java", Min: &price, Max: &price}
		got := catalog.Search([]catalog.Course{c}, f, time.Now())
		if len(got) != 1 || got[0].Offer.ID != o.ID || got[0].Price == nil || *got[0].Price != price {
			t.Fatalf("%d: %+v", i, got)
		}
	}
}

func TestMiddleJavaUnpublishedConflict(t *testing.T) {
	const provider = "Яндекс Практикум"
	const slug = "middle-java-pro"
	const name = "Мидл Java-разработчик: расширенная версия"
	for _, course := range []catalog.Course{
		{Status: "archived", ID: "yandex-" + slug},
		{Status: "draft", Slug: "yandex-" + slug},
		{Status: "draft", Source: practicumOrigin + "/" + slug + "/"},
		{Status: "draft", Provider: provider, Title: name},
		{Status: "draft", Provider: provider, Offers: []catalog.Offer{{Name: name}}},
	} {
		if !middleJavaConflict(course, provider, slug, name) {
			t.Errorf("missed %+v", course)
		}
	}
	if middleJavaConflict(catalog.Course{Provider: provider, Title: "Java-разработчик"}, provider, slug, name) {
		t.Fatal("unrelated course blocked")
	}
}
