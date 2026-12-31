package updater

import (
	"context"
	"net/http"

	"golang.org/x/net/html"
)

const textbookURL = "https://learn.javascript.ru/"

// The open textbook and the paid classes share a site. Verify the curated
// textbook against its table of contents and anonymous chapter responses.
func verifyTextbook(ctx context.Context, client *http.Client, index []byte, digest string) (Observation, string, error) {
	doc := learningDocument(index)
	heading := learningOne(doc, func(n *html.Node) bool { return n.Data == "h1" })
	links := map[string]bool{}
	visitNodes(doc, func(n *html.Node) {
		if n.Data == "a" {
			links[nodeAttr(n, "href")] = true
		}
	})
	if heading == nil || nodeText(heading) != "Современный учебник JavaScript" || !links["/intro"] || !links["/async-await"] || !links["/shadow-dom"] {
		return Observation{}, digest, ErrSource
	}
	for _, chapter := range []struct{ path, title string }{{"array", "Массивы"}, {"event-delegation", "Делегирование событий"}} {
		if !links["/"+chapter.path] {
			return Observation{}, digest, ErrSource
		}
		body, hash, err := fetch(ctx, client, textbookURL+chapter.path)
		if err != nil {
			return Observation{}, digest, err
		}
		digest = fingerprint([]byte(digest + hash))
		page := learningDocument(body)
		title := learningOne(page, func(n *html.Node) bool { return n.Data == "h1" })
		article := learningOne(page, func(n *html.Node) bool {
			return n.Data == "article" && nodeAttr(n, "itemtype") == "http://schema.org/TechArticle"
		})
		if title == nil || nodeText(title) != chapter.title || article == nil || len([]rune(nodeText(article))) < 2000 {
			return Observation{}, digest, ErrSource
		}
	}
	zero := int64(0)
	return Observation{Price: &zero, Enrollment: "continuous", Schedule: "flexible"}, digest, nil
}
