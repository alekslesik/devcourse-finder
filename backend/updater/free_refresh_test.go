package updater

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"devcourse-finder/catalog"
)

func freeResults(t *testing.T, c catalog.Course, query string, at time.Time) []catalog.Result {
	t.Helper()
	q, err := url.ParseQuery("budget=free" + query)
	if err != nil {
		t.Fatal(err)
	}
	f, err := catalog.Parse(q)
	if err != nil {
		t.Fatal(err)
	}
	return catalog.Search([]catalog.Course{c}, f, at)
}

func TestFreeFilterWithOptionalTokenPackages(t *testing.T) {
	b, c := purpleFixture(t, "ai-learn")
	now := time.Now().UTC()
	r, o, err := collectPurpleSchool(b, c, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Offers) != 1 || !validPurpleRecord(QueuedObservation{Candidate: c, Record: r, Observation: o, ObservedAt: now}) {
		t.Fatal("expected just the full free course")
	}
	got := freeResults(t, r, "", now)
	if len(got) != 1 || got[0].Offer.ID != "purpleschool-ai-learn-t190" || got[0].Price == nil || *got[0].Price != 0 {
		t.Fatal(got)
	}
	if len(freeResults(t, r, "", now.Add(26*time.Hour))) != 0 {
		t.Fatal("expired price still matches")
	}
	partial := purpleMutate(t, b, func(p map[string]any) {
		lessons := p["sections"].([]any)[0].(map[string]any)["lessons"].([]any)
		lessons[0].(map[string]any)["lessonOnTariff"] = nil
	})
	for _, bad := range [][]byte{partial, []byte(strings.ReplaceAll(string(b), "Курс + 4.8M токенов", "Самостоятельный")), []byte(strings.ReplaceAll(string(b), "Бесплатный курс", "Бесплатные модули"))} {
		if _, _, err := collectPurpleSchool(bad, c, now); err == nil {
			t.Fatal("accepted unverified free access")
		}
	}
}

func TestRefreshTextbookFreeFilter(t *testing.T) {
	db := postgresFixture(t)
	cfg, err := productionConfig(t).ForWorker("pages")
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	original := cfg.Template("javascript-info")
	original.Offers[0].PriceCheckedAt = time.Now().Add(-31 * 24 * time.Hour)
	if err = db.Import(ctx, catalog.Dataset{Domains: cfg.Templates.Domains, Courses: []catalog.Course{original}}, "test", false); err != nil {
		t.Fatal(err)
	}
	if len(freeResults(t, original, "&language=javascript", time.Now())) != 0 {
		t.Fatal("stale price matched")
	}
	client := &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
		body := `<h1>Современный учебник JavaScript</h1><a href="/intro"></a><a href="/async-await"></a><a href="/shadow-dom"></a><a href="/array"></a><a href="/event-delegation"></a>`
		if r.URL.Path != "/" {
			title := map[string]string{"/array": "Массивы", "/event-delegation": "Делегирование событий"}[r.URL.Path]
			body = "<h1>" + title + `</h1><article itemtype="http://schema.org/TechArticle">` + strings.Repeat("Пример кода. ", 200) + "</article>"
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	worker := Service{Config: cfg, Client: client, DB: db, Worker: "pages"}
	if result, err := worker.Run(ctx); err != nil || result.Queued != 1 || result.Failed != 0 {
		t.Fatal(result, err)
	}
	worker.Worker = "publisher"
	if result, err := worker.Publish(ctx); err != nil || result.Published != 1 {
		t.Fatal(result, err)
	}
	records, err := db.Load(ctx)
	if err != nil || len(records) != 1 {
		t.Fatal(err)
	}
	got := freeResults(t, records[0], "&language=javascript", time.Now())
	if len(got) != 1 || got[0].Offer.ID != "javascript-info-course" || got[0].Price == nil || *got[0].Price != 0 {
		t.Fatal(got)
	}
}

func TestTextbookRejectsPreviewOrLogin(t *testing.T) {
	index := []byte(`<h1>Современный учебник JavaScript</h1><a href="/intro"></a><a href="/async-await"></a><a href="/shadow-dom"></a><a href="/array"></a><a href="/event-delegation"></a>`)
	for _, body := range []string{`<h1>Войти</h1>`, `<h1>Массивы</h1><article itemtype="http://schema.org/TechArticle">Только первый урок</article>`} {
		if o, _, err := verifyTextbook(t.Context(), clientResponse(200, body), index, fingerprint(index)); err == nil || o.Price != nil {
			t.Fatal("accepted limited access")
		}
	}
}
