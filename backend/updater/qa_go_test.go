package updater

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"devcourse-finder/catalog"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestGoLanguageEvidence(t *testing.T) {
	for _, tc := range [][3]string{
		{"Listening for IELTS", "You will go through the exam", ""},
		{"Симулятор разработки Go-to-Market стратегии для маркетолога", "", ""},
		{"Go‑to‑market strategy", "Let's go through it", ""},
		{"Spotlight 7. Original", "You can go back and redo any task", ""},
		{"Statistical data analysis", "go through the complexities", ""},
		{"Go back-end development", "", "go"},
		{"Go for beginners", "", "go"},
		{"OpenTelemetry", "интеграция в Go-приложения", "go"},
		{"Python", "go through", "python"},
		{"Go-разработчик", "", "go"},
		{"Golang", "", "go"},
		{"Основы", "Программирование на Go", "go"},
		{"Go through Go basics", "", "go"},
	} {
		if got := courseLanguage(tc[0], tc[1]); got != tc[2] {
			t.Errorf("%q got %q", tc, got)
		}
	}
}

type labelRefreshTx struct{ pgx.Tx }

func (labelRefreshTx) Exec(context.Context, string, ...any) (pgconn.CommandTag, error) {
	return pgconn.CommandTag{}, nil
}

func verifiedGroup(t *testing.T, fixture, slug string) (catalog.Course, Observation) {
	t.Helper()
	page, err := os.ReadFile("testdata/practicum-" + fixture + "-group.html")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile("testdata/practicum-" + fixture + "-group.json")
	if err != nil {
		t.Fatal(err)
	}
	var group map[string]practicumFixture
	if err = json.Unmarshal(raw, &group); err != nil {
		t.Fatal(err)
	}
	responses := map[string][]byte{}
	for slug, f := range group {
		responses[practicumProfessionURL(slug)] = f.Profession
		responses[practicumPricesURL(slug)] = f.Prices
		var squads []map[string]any
		if err = json.Unmarshal(f.Squads, &squads); err != nil {
			t.Fatal(err)
		}
		squads[0]["payment_deadline"] = time.Now().Add(48 * time.Hour).Format(time.RFC3339)
		squads[0]["date_begin"] = time.Now().Add(96 * time.Hour).Format(time.RFC3339)
		responses[practicumSquadsURL(slug)], err = json.Marshal(squads)
		if err != nil {
			t.Fatal(err)
		}
	}
	c := Candidate{Adapter: "yandex", ExternalID: slug, URL: practicumOrigin + "/" + slug, FeedID: "yandex-sitemap"}
	client := &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
		data, ok := responses[r.URL.String()]
		if !ok {
			t.Fatal(r.URL)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(data))), Header: http.Header{"Content-Type": {"application/json"}}, Request: r}, nil
	})}
	record, o, _, err := fetchPracticumGroup(context.Background(), client, page, "", c)
	if err != nil || len(record.Offers) != 3 {
		t.Fatal(err, o.PracticumTariffs)
	}
	if !validPracticumGroup(QueuedObservation{Kind: "discovered", Candidate: c, Record: record, Observation: o, ObservedAt: record.CheckedAt}) {
		t.Fatal("invalid queued group")
	}
	return record, o
}

func TestAdvancedGoCatalog(t *testing.T) {
	record, o := verifiedGroup(t, "go", "go-advanced")
	for i, want := range []struct {
		name   string
		months int
		price  int64
	}{
		{"Продвинутый Go-разработчик", 6, 16050000},
		{"Продвинутый Go-разработчик + инфраструктура и продакшн", 8, 18650000},
		{"Инфраструктура и продакшн на Go", 2, 5750000},
	} {
		offer := record.Offers[i]
		price := catalog.EffectivePrice(offer, time.Now())
		if offer.Name != want.name || offer.DurationMonths == nil || *offer.DurationMonths != want.months || price == nil || *price != want.price {
			t.Errorf("offer %d: %+v", i, offer)
		}
	}
	base := record
	base.Offers = record.Offers[:1]
	for _, name := range []string{"Полная программа — стоимость уточняется", "Редакторское название"} {
		old := base
		old.Offers = append([]catalog.Offer(nil), base.Offers...)
		old.Offers[0].Name = name
		code := "verified"
		updated, err := merge(context.Background(), labelRefreshTx{}, []catalog.Course{old}, base, base.ID, o, time.Now(), &code)
		want := name
		if name == "Полная программа — стоимость уточняется" {
			want = "Продвинутый Go-разработчик"
		}
		if err != nil || len(updated) != 1 || updated[0].Offers[0].Name != want {
			t.Fatalf("label refresh %q: %s %v", name, code, err)
		}
	}
	got := catalog.Search([]catalog.Course{record}, catalog.Filter{Language: "go"}, time.Now())
	if len(got) != 1 || got[0].Price == nil || *got[0].Price != 5750000 {
		t.Fatal(got)
	}
}
